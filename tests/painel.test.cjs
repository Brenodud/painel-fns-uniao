"use strict";

/**
 * Testes do painel FNS — União dos Palmares/AL.
 *
 * Execução: node --test tests/painel.test.cjs
 * Carrega dados.js e app.js como scripts comuns (sem navegador) e valida os
 * totais exigidos, os filtros, os subtotais, o CSV e a aba APS.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RAIZ = path.join(__dirname, "..");

require(path.join(RAIZ, "dados.js"));
require(path.join(RAIZ, "app.js"));

const DADOS = globalThis.PAINEL_DADOS;
const H = globalThis.PAINEL_HELPERS;

const ESPERADO = {
  acoes: 21,
  bruto: 7_010_650_515,
  desconto: 6_852_264,
  liquido: 7_003_798_251,
};

/** Converte "67.490.341,51" de volta para centavos inteiros. */
function paraCentavos(texto) {
  const limpo = String(texto)
    .replace(/^R\$\s*/, "")
    .trim();
  const [inteiro, fracionario = "00"] = limpo.split(",");
  return (
    Number(inteiro.replace(/\./g, "")) * 100 +
    Number(fracionario.padEnd(2, "0"))
  );
}

test("dados.js expõe o recorte 2026/AL/União dos Palmares/Fundo a Fundo/Municipal", () => {
  assert.equal(DADOS.schema, 1);
  assert.equal(DADOS.fonte, "data/repasses.csv");
  assert.deepEqual(DADOS.recorte, {
    ano: 2026,
    uf: "AL",
    municipio: "União dos Palmares",
    tipo: "Fundo a Fundo",
    repasse: "Municipal",
  });
});

test("totais do FNS batem com os valores exigidos", () => {
  assert.equal(DADOS.totais.acoes, ESPERADO.acoes);
  assert.equal(DADOS.totais.bruto_centavos, ESPERADO.bruto);
  assert.equal(DADOS.totais.desconto_centavos, ESPERADO.desconto);
  assert.equal(DADOS.totais.liquido_centavos, ESPERADO.liquido);
  assert.equal(
    DADOS.totais.bruto_centavos - DADOS.totais.desconto_centavos,
    DADOS.totais.liquido_centavos,
  );
});

test("todos os registros pertencem ao recorte e usam centavos inteiros", () => {
  assert.equal(DADOS.registros.length, ESPERADO.acoes);

  for (const registro of DADOS.registros) {
    assert.equal(registro.ano, 2026);
    assert.equal(registro.uf, "AL");
    assert.equal(registro.municipio, "União dos Palmares");
    assert.equal(registro.tipo, "Fundo a Fundo");
    assert.equal(registro.repasse, "Municipal");
    assert.ok(
      registro.bloco &&
        registro.grupo &&
        registro.acao &&
        registro.acao_detalhada,
    );

    for (const campo of [
      "bruto_centavos",
      "desconto_centavos",
      "liquido_centavos",
    ]) {
      assert.ok(Number.isInteger(registro[campo]), `${campo} deve ser inteiro`);
      assert.ok(registro[campo] >= 0, `${campo} não pode ser negativo`);
    }
    assert.equal(
      registro.bruto_centavos - registro.desconto_centavos,
      registro.liquido_centavos,
    );
  }

  const soma = H.somar(DADOS.registros);
  assert.deepEqual(soma, {
    acoes: ESPERADO.acoes,
    bruto_centavos: ESPERADO.bruto,
    desconto_centavos: ESPERADO.desconto,
    liquido_centavos: ESPERADO.liquido,
  });
});

test("formatarCentavos usa o padrão pt-BR", () => {
  assert.equal(H.formatarCentavos(1_234_567), "R$ 12.345,67");
  assert.equal(H.formatarCentavos(42), "R$ 0,42");
  assert.equal(H.formatarCentavos(0), "R$ 0,00");
  assert.equal(H.formatarCentavos(5), "R$ 0,05");
  assert.equal(H.formatarCentavos(1_234_567, false), "12.345,67");
  assert.equal(H.normalizar("ATENÇÃO PRIMÁRIA"), "atencao primaria");
});

test("extração e datas derivam dos dados, sem data fixa na interface", () => {
  const extracaoArquivo = fs
    .readFileSync(path.join(RAIZ, "data", "extracao.txt"), "utf8")
    .trim();
  assert.match(extracaoArquivo, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(DADOS.extracao, extracaoArquivo);

  const [ano, mes, dia] = DADOS.extracao.split("-");
  assert.equal(H.formatarDataISO(DADOS.extracao), `${dia}/${mes}/${ano}`);
  assert.equal(H.formatarDataISO("2026-02-30"), "—");
  assert.equal(H.formatarDataISO("15/12/2026"), "—");
  assert.equal(H.formatarDataISO(""), "—");
  assert.equal(H.formatarDataISO(undefined), "—");

  const numero = H.maiorNumeroParcela(DADOS.aps.registros);
  if (DADOS.aps.status === "disponivel") {
    assert.ok(numero >= 1);
    for (const registro of DADOS.aps.registros) {
      assert.ok(Number(registro.parcela.split("/")[0]) <= numero);
    }
  } else {
    assert.equal(numero, 0);
  }
  assert.equal(
    H.maiorNumeroParcela([
      { parcela: "1/12" },
      { parcela: "11/12" },
      { parcela: "9/12" },
    ]),
    11,
  );

  const app = fs.readFileSync(path.join(RAIZ, "app.js"), "utf8");
  assert.ok(app.includes("formatarDataISO(DADOS.extracao)"));
  assert.ok(app.includes("maiorNumeroParcela(aps.registros)"));
  assert.ok(!app.includes("15/12/2026"), "data fixa não deve voltar ao app.js");
});

test("bloco, grupo e busca filtram sem perder a coerência dos subtotais", () => {
  const blocos = H.opcoesUnicas(DADOS.registros, "bloco");
  assert.equal(blocos.length, 2);

  const especializacao = H.filtrar(DADOS.registros, {
    grupo: "ATENÇÃO ESPECIALIZADA",
  });
  assert.equal(especializacao.length, 1);
  assert.deepEqual(H.somar(especializacao), {
    acoes: 1,
    bruto_centavos: 290_800_000,
    desconto_centavos: 0,
    liquido_centavos: 290_800_000,
  });

  const porBloco = H.filtrar(DADOS.registros, { bloco: blocos[1] });
  assert.ok(porBloco.length > 0);
  assert.ok(porBloco.every((registro) => registro.bloco === blocos[1]));

  // Busca tolerante a acentos e caixa.
  const busca = H.filtrar(DADOS.registros, { busca: "atencao primaria" });
  assert.ok(busca.length > 0);
  assert.ok(
    busca.every((registro) =>
      H.normalizar(
        [
          registro.acao,
          registro.acao_detalhada,
          registro.grupo,
          registro.bloco,
        ].join(" "),
      ).includes("atencao primaria"),
    ),
  );

  const caps = H.filtrar(DADOS.registros, { busca: "caps" });
  assert.equal(caps.length, 1);

  assert.equal(
    H.filtrar(DADOS.registros, { busca: "termo-inexistente" }).length,
    0,
  );

  const combinado = H.filtrar(DADOS.registros, {
    bloco: blocos[1],
    busca: "atencao primaria",
  });
  assert.deepEqual(
    H.somar(combinado),
    H.somar(
      H.filtrar(H.filtrar(DADOS.registros, { bloco: blocos[1] }), {
        busca: "atencao primaria",
      }),
    ),
  );
});

test("agrupamento por bloco/grupo cobre todos os registros e soma o total", () => {
  const agrupados = H.agrupar(H.ordenar(DADOS.registros));
  assert.equal(agrupados.length, 2);

  let vistos = 0;
  const total = {
    acoes: 0,
    bruto_centavos: 0,
    desconto_centavos: 0,
    liquido_centavos: 0,
  };

  for (const bloco of agrupados) {
    assert.ok(bloco.grupos.length > 0);
    for (const grupo of bloco.grupos) {
      assert.ok(grupo.registros.length > 0);
      const sub = H.somar(grupo.registros);
      vistos += sub.acoes;
      total.acoes += sub.acoes;
      total.bruto_centavos += sub.bruto_centavos;
      total.desconto_centavos += sub.desconto_centavos;
      total.liquido_centavos += sub.liquido_centavos;
    }
  }

  assert.equal(vistos, ESPERADO.acoes);
  assert.deepEqual(total, DADOS.totais);
});

test("gerarCsv devolve cabeçalho, 21 linhas e os mesmos totais", () => {
  const csv = H.gerarCsv(H.ordenar(DADOS.registros));
  assert.ok(csv.startsWith("\uFEFF"));

  const linhas = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split("\r\n");
  assert.equal(linhas.length, ESPERADO.acoes + 1);
  assert.equal(linhas[0], H.CABECALHO_CSV.join(";"));

  let liquido = 0;
  let desconto = 0;
  let bruto = 0;
  for (const linha of linhas.slice(1)) {
    const campos = linha.split(";");
    assert.equal(campos.length, 13);
    assert.equal(campos[0], "2026");
    assert.equal(campos[1], "AL");
    bruto += paraCentavos(campos[10]);
    desconto += paraCentavos(campos[11]);
    liquido += paraCentavos(campos[12]);
  }

  assert.equal(bruto, ESPERADO.bruto);
  assert.equal(desconto, ESPERADO.desconto);
  assert.equal(liquido, ESPERADO.liquido);
});

test("aba APS é independente e não contamina os totais do FNS", () => {
  assert.ok(DADOS.aps, "bloco aps deve existir");
  assert.ok(["disponivel", "indisponivel"].includes(DADOS.aps.status));
  assert.ok(DADOS.aps.motivo !== undefined);
  assert.ok(DADOS.aps.natureza.length > 0);

  // Os totais declarados são exatamente os do FNS: nada da APS foi somado.
  assert.equal(DADOS.totais.liquido_centavos, ESPERADO.liquido);

  if (DADOS.aps.status === "disponivel") {
    assert.ok(DADOS.aps.registros.length > 0);
    assert.ok(DADOS.aps.competencias.length > 0);
    assert.equal(DADOS.aps.motivo, "");
  } else {
    assert.deepEqual(DADOS.aps.registros, []);
    assert.deepEqual(DADOS.aps.competencias, []);
    assert.ok(DADOS.aps.motivo.trim().length > 0);
    // Sem dados comprovados: nenhum número pode aparecer no bloco.
    const texto = JSON.stringify({
      motivo: DADOS.aps.motivo,
      competencias: DADOS.aps.competencias,
      natureza: DADOS.aps.natureza,
    });
    assert.ok(!/\d/.test(texto), "a aba indisponível não pode conter números");
  }
});

test("interface renderiza por textContent e não declara dependências externas", () => {
  const app = fs.readFileSync(path.join(RAIZ, "app.js"), "utf8");
  assert.ok(!app.includes("innerHTML"), "app.js não deve usar innerHTML");
  assert.ok(app.includes("textContent"));

  const html = fs.readFileSync(path.join(RAIZ, "index.html"), "utf8");
  assert.ok(
    !/https?:\/\//.test(html),
    "index.html não pode referenciar URLs externas",
  );
  assert.ok(!/(<link[^>]+href|<script[^>]+src)="https?:/.test(html));

  const dadosAntes = html.indexOf('src="dados.js"');
  const appDepois = html.indexOf('src="app.js"');
  assert.ok(
    dadosAntes !== -1 && appDepois !== -1 && dadosAntes < appDepois,
    "dados.js deve ser carregado antes de app.js",
  );

  const css = fs.readFileSync(path.join(RAIZ, "styles.css"), "utf8");
  assert.ok(
    !/url\(\s*["']?https?:/i.test(css),
    "styles.css não pode carregar assets remotos",
  );
});
