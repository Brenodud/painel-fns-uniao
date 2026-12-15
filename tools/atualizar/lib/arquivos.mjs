/**
 * Leitura/gravação dos arquivos do projeto: CSV, ESPERADO e progresso.
 *
 * O comparador de CSV ignora BOM e a diferença CRLF/LF, mas não ignora
 * conteúdo: qualquer mudança real de célula conta como alteração.
 */

import fs from "node:fs";
import path from "node:path";

import {
  CABECALHO_APS,
  CABECALHO_FNS,
  ErroDeDados,
  formatarCentavos,
  formatarInteiro,
  limparValor,
  normalizarLinhaFns,
  paraCentavos,
  totaisAps,
  totaisFns,
} from "./parsing.mjs";

/** Divide um CSV simples em cabeçalho e linhas, respeitando aspas. */
export function analisarCsv(texto) {
  const conteudo = String(texto).replace(/^\uFEFF/, "");
  const linhas = [];
  let campos = [];
  let campo = "";
  let dentroDeAspas = false;

  for (let indice = 0; indice < conteudo.length; indice += 1) {
    const caractere = conteudo[indice];
    if (dentroDeAspas) {
      if (caractere === '"') {
        if (conteudo[indice + 1] === '"') {
          campo += '"';
          indice += 1;
        } else {
          dentroDeAspas = false;
        }
      } else {
        campo += caractere;
      }
      continue;
    }
    if (caractere === '"') {
      dentroDeAspas = true;
    } else if (caractere === ";") {
      campos.push(campo);
      campo = "";
    } else if (caractere === "\r" || caractere === "\n") {
      if (caractere === "\r" && conteudo[indice + 1] === "\n") {
        indice += 1;
      }
      campos.push(campo);
      linhas.push(campos);
      campos = [];
      campo = "";
    } else {
      campo += caractere;
    }
  }
  if (campo !== "" || campos.length > 0) {
    campos.push(campo);
    linhas.push(campos);
  }

  const [cabecalho = [], ...dados] = linhas;
  return {
    cabecalho: cabecalho.map((valor) => limparValor(valor)),
    linhas: dados.filter((linha) => linha.some((valor) => valor !== "")),
  };
}

function validarCabecalho(cabecalho, esperado, origem) {
  if (
    cabecalho.length !== esperado.length ||
    cabecalho.some((valor, indice) => valor !== esperado[indice])
  ) {
    throw new ErroDeDados(
      `cabeçalho inesperado em ${origem}: ${cabecalho.join(";")}`,
    );
  }
}

/** Converte o CSV atual do FNS em registros (para comparar/somar). */
export function registrosDeCsvFns(texto, origem = "data/repasses.csv") {
  const { cabecalho, linhas } = analisarCsv(texto);
  validarCabecalho(cabecalho, CABECALHO_FNS, origem);
  return linhas.map((campos, indice) => {
    if (campos.length !== CABECALHO_FNS.length) {
      throw new ErroDeDados(
        `${origem}: linha ${indice + 2} com ${campos.length} colunas`,
      );
    }
    const linha = campos.map((valor) => limparValor(valor));
    const registro = normalizarLinhaFns(
      [linha[6], linha[7], linha[8], linha[9], linha[10], linha[11], linha[12]],
      indice + 2,
    );
    const recorte = {
      ano: Number(linha[0]),
      uf: linha[1],
      municipio: linha[2],
      cnpj: linha[3],
      tipo: linha[4],
      repasse: linha[5],
    };
    return { ...registro, ...recorte };
  });
}

/** Converte o CSV atual da APS em registros (para comparar/somar). */
export function registrosDeCsvAps(texto, origem = "data/pagamentos-aps.csv") {
  const { cabecalho, linhas } = analisarCsv(texto);
  validarCabecalho(cabecalho, CABECALHO_APS, origem);
  return linhas.map((campos, indice) => {
    if (campos.length !== CABECALHO_APS.length) {
      throw new ErroDeDados(
        `${origem}: linha ${indice + 2} com ${campos.length} colunas`,
      );
    }
    const linha = campos.map((valor) => limparValor(valor));
    return {
      ano: Number(linha[0]),
      uf: linha[1],
      municipio: linha[2],
      competencia: linha[3],
      parcela: linha[4],
      incentivoCentavos: paraCentavos(
        linha[5],
        `incentivo ${origem} linha ${indice + 2}`,
      ),
    };
  });
}

function escaparCampo(valor) {
  const texto = String(valor == null ? "" : valor);
  if (/[;"\r\n]/.test(texto)) {
    return `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}

function renderizarCsv(cabecalho, linhas, quebra) {
  const corpo = [cabecalho, ...linhas]
    .map((campos) => campos.map(escaparCampo).join(";"))
    .join(quebra);
  return `\uFEFF${corpo}${quebra}`;
}

/** CSV do FNS: BOM UTF-8, delimitador ";", CRLF. */
export function renderizarCsvFns(registros) {
  return renderizarCsv(
    CABECALHO_FNS,
    registros.map((registro) => [
      registro.ano,
      registro.uf,
      registro.municipio,
      registro.cnpj,
      registro.tipo,
      registro.repasse,
      registro.bloco,
      registro.grupo,
      registro.acao,
      registro.acaoDetalhada,
      formatarCentavos(registro.brutoCentavos),
      formatarCentavos(registro.descontoCentavos),
      formatarCentavos(registro.liquidoCentavos),
    ]),
    "\r\n",
  );
}

/** CSV da APS: BOM UTF-8, delimitador ";", LF. */
export function renderizarCsvAps(registros) {
  return renderizarCsv(
    CABECALHO_APS,
    registros.map((registro) => [
      registro.ano,
      registro.uf,
      registro.municipio,
      registro.competencia,
      registro.parcela,
      formatarCentavos(registro.incentivoCentavos),
    ]),
    "\n",
  );
}

/** Normaliza BOM, CRLF e newlines finais para comparar conteúdo. */
export function normalizarCsv(texto) {
  return String(texto == null ? "" : texto)
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n+$/, "\n");
}

/** True quando os dois CSVs têm o mesmo conteúdo normalizado. */
export function csvsIguais(a, b) {
  return normalizarCsv(a) === normalizarCsv(b);
}

/** Escreve via arquivo temporário na mesma pasta + rename atômico. */
export function escreverAtomico(caminho, conteudo) {
  const pasta = path.dirname(caminho);
  fs.mkdirSync(pasta, { recursive: true });
  const temporario = path.join(
    pasta,
    `.${path.basename(caminho)}.tmp-${process.pid}-${Date.now()}`,
  );
  try {
    fs.writeFileSync(temporario, conteudo);
    fs.renameSync(temporario, caminho);
  } catch (erro) {
    try {
      fs.rmSync(temporario, { force: true });
    } catch {
      // melhor esforço: o erro original é o que importa
    }
    throw erro;
  }
}

/**
 * Grava várias entradas como transação: se uma falhar, restaura as anteriores.
 * Entradas: [{ caminho, conteudo }].
 */
export function aplicarArquivos(entradas) {
  const anteriores = entradas.map(({ caminho }) => ({
    caminho,
    conteudo: fs.existsSync(caminho) ? fs.readFileSync(caminho) : null,
  }));
  const escritos = [];

  try {
    for (const { caminho, conteudo } of entradas) {
      escreverAtomico(caminho, conteudo);
      escritos.push(caminho);
    }
  } catch (erro) {
    for (const caminho of escritos.reverse()) {
      const anterior = anteriores.find((item) => item.caminho === caminho);
      try {
        if (anterior && anterior.conteudo !== null) {
          escreverAtomico(caminho, anterior.conteudo);
        } else {
          fs.rmSync(caminho, { force: true });
        }
      } catch {
        // restauração é melhor esforço; o erro original prevalece
      }
    }
    throw erro;
  }
}

/** Reescreve o bloco ESPERADO de scripts/gerar_dados.py. */
export function atualizarEsperadoPython(texto, totais) {
  const bloco = [
    "ESPERADO = {",
    `    "acoes": ${totais.acoes},`,
    `    "bruto_centavos": ${formatarInteiro(totais.brutoCentavos)},`,
    `    "desconto_centavos": ${formatarInteiro(totais.descontoCentavos)},`,
    `    "liquido_centavos": ${formatarInteiro(totais.liquidoCentavos)},`,
    "}",
  ].join("\n");
  const regex = /ESPERADO = \{[^}]*\}/;
  if (!regex.test(texto)) {
    throw new ErroDeDados(
      "bloco ESPERADO não encontrado em scripts/gerar_dados.py",
    );
  }
  return texto.replace(regex, bloco);
}

/** Reescreve o bloco ESPERADO de tests/painel.test.cjs. */
export function atualizarEsperadoTestes(texto, totais) {
  const bloco = [
    "const ESPERADO = {",
    `  acoes: ${totais.acoes},`,
    `  bruto: ${formatarInteiro(totais.brutoCentavos)},`,
    `  desconto: ${formatarInteiro(totais.descontoCentavos)},`,
    `  liquido: ${formatarInteiro(totais.liquidoCentavos)},`,
    "};",
  ].join("\n");
  const regex = /const ESPERADO = \{[^}]*\};/;
  if (!regex.test(texto)) {
    throw new ErroDeDados(
      "bloco ESPERADO não encontrado em tests/painel.test.cjs",
    );
  }
  return texto.replace(regex, bloco);
}

/** Linha acrescentada ao fim de progress.md quando os dados mudam. */
export function linhaProgresso(dataIso, totais, resumoAps) {
  return (
    `- Atualização automática (${dataIso}): FNS líquido R$ ` +
    `${formatarCentavos(totais.liquidoCentavos)}; APS ` +
    `${resumoAps.parcelas} parcelas, R$ ${formatarCentavos(resumoAps.totalCentavos)}.`
  );
}

/** Acrescenta uma linha ao texto, garantindo exatamente uma quebra final. */
export function acrescentarLinha(texto, linha) {
  const base = String(texto == null ? "" : texto).replace(/\r\n/g, "\n");
  const prefixo = base === "" || base.endsWith("\n") ? base : `${base}\n`;
  return `${prefixo}${linha}\n`;
}

export { totaisAps, totaisFns };
