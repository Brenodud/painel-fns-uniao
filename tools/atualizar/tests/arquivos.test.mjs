import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  acrescentarLinha,
  analisarCsv,
  aplicarArquivos,
  atualizarEsperadoPython,
  atualizarEsperadoTestes,
  csvsIguais,
  escreverAtomico,
  linhaProgresso,
  normalizarCsv,
  registrosDeCsvAps,
  registrosDeCsvFns,
  renderizarCsvAps,
  renderizarCsvFns,
} from "../lib/arquivos.mjs";
import { totaisAps, totaisFns } from "../lib/parsing.mjs";

const RAIZ = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "..",
  "..",
);

function registroFns(extra = {}) {
  return {
    ano: 2026,
    uf: "AL",
    municipio: "União dos Palmares",
    cnpj: "11.120.612/0001-34",
    tipo: "Fundo a Fundo",
    repasse: "Municipal",
    bloco: "Bloco A",
    grupo: "Grupo A",
    acao: "Ação A",
    acaoDetalhada: "Detalhe A",
    brutoCentavos: 123_456_700,
    descontoCentavos: 0,
    liquidoCentavos: 123_456_700,
    ...extra,
  };
}

function registroAps(extra = {}) {
  return {
    ano: 2026,
    uf: "AL",
    municipio: "União dos Palmares",
    competencia: "JAN/2026",
    parcela: "1/12",
    incentivoCentavos: 1_265_094,
    ...extra,
  };
}

test("renderizarCsvFns usa BOM, ';' e CRLF com valores pt-BR", () => {
  const csv = renderizarCsvFns([
    registroFns(),
    registroFns({
      acao: 'Ação; com "aspas"',
      acaoDetalhada: "Linha\nquebrada",
    }),
  ]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.endsWith("\r\n"));
  assert.ok(csv.includes("Ano;UF;Município;CNPJ;Tipo;Repasse;Bloco;Grupo"));
  assert.ok(csv.includes("1.234.567,00"));
  assert.ok(csv.includes('"Ação; com ""aspas"""'));
  assert.ok(csv.includes('"Linha\nquebrada"'));
  assert.equal(csv.replace(/\r\n/g, "").includes("\n"), true); // só a quebra interna citada
  assert.equal(csv.split("\r\n").length, 4);
});

test("renderizarCsvAps usa BOM, ';' e LF", () => {
  const csv = renderizarCsvAps([registroAps()]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.endsWith("\n"));
  assert.ok(!csv.includes("\r"));
  assert.ok(csv.includes("2026;AL;União dos Palmares;JAN/2026;1/12;12.650,94"));
});

test("analisarCsv respeita aspas, delimitador e quebras internas", () => {
  const texto = '\uFEFFA;B\r\n1;"x;y"\r\n2;"linha\r\ncom quebra"\r\n';
  const { cabecalho, linhas } = analisarCsv(texto);
  assert.deepEqual(cabecalho, ["A", "B"]);
  assert.deepEqual(linhas, [
    ["1", "x;y"],
    ["2", "linha\r\ncom quebra"],
  ]);
});

test("csvsIguais ignora BOM e CRLF vs LF, mas detecta conteúdo diferente", () => {
  assert.equal(csvsIguais("\uFEFFa;b\r\n1;2\r\n", "a;b\n1;2\n"), true);
  assert.equal(csvsIguais("a;b\n1;2\n", "a;b\n1;3\n"), false);
  assert.equal(normalizarCsv("\uFEFFa\r\nb\r\n\r\n"), "a\nb\n");
});

test("CSVs atuais são reproduzidos byte a byte", () => {
  const repasses = fs.readFileSync(
    path.join(RAIZ, "data", "repasses.csv"),
    "utf8",
  );
  const aps = fs.readFileSync(
    path.join(RAIZ, "data", "pagamentos-aps.csv"),
    "utf8",
  );
  const registrosFns = registrosDeCsvFns(repasses);
  const registrosAps = registrosDeCsvAps(aps);

  assert.equal(renderizarCsvFns(registrosFns), repasses);
  assert.equal(renderizarCsvAps(registrosAps), aps);

  const totais = totaisFns(registrosFns);
  assert.equal(
    totais.brutoCentavos - totais.descontoCentavos,
    totais.liquidoCentavos,
  );
  assert.ok(totais.acoes > 0);
  assert.ok(totaisAps(registrosAps).totalCentavos > 0);
});

test("ESPERADO do gerador e dos testes é reescrito no mesmo formato", () => {
  const repasses = fs.readFileSync(
    path.join(RAIZ, "data", "repasses.csv"),
    "utf8",
  );
  const totais = totaisFns(registrosDeCsvFns(repasses));

  const gerador = fs.readFileSync(
    path.join(RAIZ, "scripts", "gerar_dados.py"),
    "utf8",
  );
  assert.equal(atualizarEsperadoPython(gerador, totais), gerador);

  const testes = fs.readFileSync(
    path.join(RAIZ, "tests", "painel.test.cjs"),
    "utf8",
  );
  assert.equal(atualizarEsperadoTestes(testes, totais), testes);
});

test("atualizarEsperadoPython troca números e preserva o restante", () => {
  const texto = [
    "# comentário",
    "ESPERADO = {",
    '    "acoes": 1,',
    '    "bruto_centavos": 10,',
    '    "desconto_centavos": 2,',
    '    "liquido_centavos": 8,',
    "}",
    "",
    "def depois():",
    "    return 1",
  ].join("\n");
  const novo = atualizarEsperadoPython(texto, {
    acoes: 21,
    brutoCentavos: 6_755_315_393,
    descontoCentavos: 6_281_242,
    liquidoCentavos: 6_749_034_151,
  });
  assert.ok(novo.startsWith("# comentário\nESPERADO = {"));
  assert.ok(novo.includes('"acoes": 21,'));
  assert.ok(novo.includes('"bruto_centavos": 6_755_315_393,'));
  assert.ok(novo.includes('"liquido_centavos": 6_749_034_151,'));
  assert.ok(novo.endsWith("def depois():\n    return 1"));
  assert.throws(
    () => atualizarEsperadoPython("sem bloco", {}),
    /ESPERADO não encontrado/,
  );
});

test("atualizarEsperadoTestes troca o bloco JS", () => {
  const texto = [
    "const ESPERADO = {",
    "  acoes: 1,",
    "  bruto: 10,",
    "  desconto: 2,",
    "  liquido: 8,",
    "};",
    "",
    "test('x', () => {});",
  ].join("\n");
  const novo = atualizarEsperadoTestes(texto, {
    acoes: 21,
    brutoCentavos: 6_755_315_393,
    descontoCentavos: 6_281_242,
    liquidoCentavos: 6_749_034_151,
  });
  assert.ok(novo.includes("  acoes: 21,"));
  assert.ok(novo.includes("  bruto: 6_755_315_393,"));
  assert.ok(novo.includes("  desconto: 6_281_242,"));
  assert.ok(novo.includes("  liquido: 6_749_034_151,"));
  assert.ok(novo.endsWith("test('x', () => {});"));
});

test("linha de progresso e acréscimo de linha", () => {
  const linha = linhaProgresso(
    "2026-12-16",
    { liquidoCentavos: 6_749_034_151 },
    {
      parcelas: 11,
      totalCentavos: 1_305_482_627,
    },
  );
  assert.equal(
    linha,
    "- Atualização automática (2026-12-16): FNS líquido R$ 67.490.341,51; " +
      "APS 11 parcelas, R$ 13.054.826,27.",
  );

  assert.equal(acrescentarLinha("a\n", "b"), "a\nb\n");
  assert.equal(acrescentarLinha("a", "b"), "a\nb\n");
  assert.equal(acrescentarLinha("", "b"), "b\n");
  assert.equal(acrescentarLinha("a\r\n", "b"), "a\nb\n");
});

test("escreverAtomico troca o conteúdo e aplicarArquivos restaura em falha", () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "painel-arquivos-"));
  try {
    const arquivo = path.join(pasta, "a.txt");
    escreverAtomico(arquivo, "primeiro");
    assert.equal(fs.readFileSync(arquivo, "utf8"), "primeiro");
    escreverAtomico(arquivo, "segundo");
    assert.equal(fs.readFileSync(arquivo, "utf8"), "segundo");

    const diretorio = path.join(pasta, "nao-e-arquivo");
    fs.mkdirSync(diretorio);
    assert.throws(() =>
      aplicarArquivos([
        { caminho: arquivo, conteudo: "terceiro" },
        { caminho: diretorio, conteudo: "x" },
      ]),
    );
    assert.equal(fs.readFileSync(arquivo, "utf8"), "segundo");
    assert.deepEqual(fs.readdirSync(pasta).sort(), ["a.txt", "nao-e-arquivo"]);
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});
