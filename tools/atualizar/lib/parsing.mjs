/**
 * Funções puras do atualizador: dinheiro pt-BR, recorte, validações e datas.
 *
 * Nenhuma função aqui importa Playwright ou toca no disco, para poderem ser
 * testadas com `node --test` sem navegador.
 */

/** Recorte obrigatório: 2026 / AL / União dos Palmares / Fundo a Fundo / Municipal. */
export const RECORTA = {
  ano: 2026,
  uf: "AL",
  municipio: "União dos Palmares",
  tipo: "Fundo a Fundo",
  repasse: "Municipal",
  cnpj: "11.120.612/0001-34",
};

export const CABECALHO_FNS = [
  "Ano",
  "UF",
  "Município",
  "CNPJ",
  "Tipo",
  "Repasse",
  "Bloco",
  "Grupo",
  "Ação",
  "Ação detalhada",
  "Valor bruto (R$)",
  "Desconto (R$)",
  "Valor líquido (R$)",
];

export const CABECALHO_APS = [
  "Ano",
  "UF",
  "Município",
  "Competência CNES",
  "Parcela",
  "Incentivo (R$)",
];

export const CAMPOS_FNS = ["bloco", "grupo", "acao", "acaoDetalhada", "cnpj"];

export const LIMITE_VARIACAO = 0.6;

export class ErroDeDados extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = "ErroDeDados";
  }
}

/** Remove espaços inseparáveis e espaços nas pontas. */
export function limparValor(texto) {
  return String(texto == null ? "" : texto)
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Converte valor monetário pt-BR ("2.908.000,00", "R$ 1.147.995,63") em centavos.
 * Aceita sinal negativo e ausência de casas decimais.
 */
export function paraCentavos(texto, campo = "valor") {
  let bruto = limparValor(texto).replace(/R\$/g, "").replace(/\s+/g, "");
  if (!bruto) {
    throw new ErroDeDados(`campo monetário vazio: ${campo}`);
  }

  let negativo = false;
  if (bruto.startsWith("-")) {
    negativo = true;
    bruto = bruto.slice(1);
  }

  const partes = bruto.split(",");
  if (partes.length > 2) {
    throw new ErroDeDados(`valor monetário inválido em ${campo}: ${texto}`);
  }
  let inteiro = partes[0].replace(/\./g, "");
  let fracionario = partes.length === 2 ? partes[1] : "00";
  if (fracionario.length === 1) {
    fracionario += "0";
  }
  if (!/^\d+$/.test(inteiro) || !/^\d{2}$/.test(fracionario)) {
    throw new ErroDeDados(`valor monetário inválido em ${campo}: ${texto}`);
  }

  const centavos = Number(inteiro) * 100 + Number(fracionario);
  return negativo ? -centavos : centavos;
}

/** Formata centavos como "67.490.341,51" (sem "R$"). */
export function formatarCentavos(centavos) {
  const valor = Math.trunc(Number(centavos));
  if (!Number.isFinite(valor)) {
    throw new ErroDeDados(`centavos inválidos: ${centavos}`);
  }
  const sinal = valor < 0 ? "-" : "";
  const absoluto = Math.abs(valor);
  const inteiro = Math.floor(absoluto / 100);
  const fracionario = absoluto % 100;
  const grupos = String(inteiro).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sinal}${grupos},${String(fracionario).padStart(2, "0")}`;
}

/** Formata inteiro no estilo Python: 6755315393 -> "6_755_315_393". */
export function formatarInteiro(centavos) {
  return String(Math.trunc(Number(centavos))).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    "_",
  );
}

/** Converte uma linha da tabela de detalhamento do FNS (8 células) em registro. */
export function normalizarLinhaFns(celulas, indice = 0) {
  if (!Array.isArray(celulas) || celulas.length < 7) {
    throw new ErroDeDados(
      `linha FNS ${indice} com ${Array.isArray(celulas) ? celulas.length : 0} células`,
    );
  }
  const campos = celulas.map((valor) => limparValor(valor));
  const [
    bloco,
    grupo,
    acao,
    acaoDetalhada,
    brutoTexto,
    descontoTexto,
    liquidoTexto,
  ] = campos;

  for (const [campo, valor] of [
    ["Bloco", bloco],
    ["Grupo", grupo],
    ["Ação", acao],
    ["Ação detalhada", acaoDetalhada],
  ]) {
    if (!valor) {
      throw new ErroDeDados(`linha FNS ${indice}: campo vazio ${campo}`);
    }
  }

  const brutoCentavos = paraCentavos(brutoTexto, `bruto linha ${indice}`);
  const descontoCentavos = paraCentavos(
    descontoTexto,
    `desconto linha ${indice}`,
  );
  const liquidoCentavos = paraCentavos(liquidoTexto, `líquido linha ${indice}`);
  if (brutoCentavos - descontoCentavos !== liquidoCentavos) {
    throw new ErroDeDados(
      `linha FNS ${indice}: bruto ${formatarCentavos(brutoCentavos)} - desconto ` +
        `${formatarCentavos(descontoCentavos)} != líquido ${formatarCentavos(liquidoCentavos)}`,
    );
  }

  return {
    ano: RECORTA.ano,
    uf: RECORTA.uf,
    municipio: RECORTA.municipio,
    cnpj: RECORTA.cnpj,
    tipo: RECORTA.tipo,
    repasse: RECORTA.repasse,
    bloco,
    grupo,
    acao,
    acaoDetalhada,
    brutoCentavos,
    descontoCentavos,
    liquidoCentavos,
  };
}

/** Valida o conjunto final de registros do FNS antes de qualquer gravação. */
export function validarRegistrosFns(registros) {
  if (!Array.isArray(registros) || registros.length < 1) {
    throw new ErroDeDados("FNS sem linhas de dados");
  }

  registros.forEach((registro, indice) => {
    const posicao = indice + 1;
    for (const campo of CAMPOS_FNS) {
      if (!limparValor(registro[campo])) {
        throw new ErroDeDados(`linha FNS ${posicao}: campo vazio ${campo}`);
      }
    }
    for (const [campo, esperado] of [
      ["ano", RECORTA.ano],
      ["uf", RECORTA.uf],
      ["municipio", RECORTA.municipio],
      ["tipo", RECORTA.tipo],
      ["repasse", RECORTA.repasse],
    ]) {
      if (registro[campo] !== esperado) {
        throw new ErroDeDados(
          `linha FNS ${posicao} fora do recorte: ${campo}=${registro[campo]}`,
        );
      }
    }
    for (const campo of [
      "brutoCentavos",
      "descontoCentavos",
      "liquidoCentavos",
    ]) {
      if (!Number.isInteger(registro[campo])) {
        throw new ErroDeDados(`linha FNS ${posicao}: ${campo} não inteiro`);
      }
    }
    if (
      registro.brutoCentavos - registro.descontoCentavos !==
      registro.liquidoCentavos
    ) {
      throw new ErroDeDados(
        `linha FNS ${posicao}: bruto - desconto != líquido`,
      );
    }
  });
}

export function competenciaValida(texto) {
  return /^[A-Z]{3}\/\d{4}$/.test(limparValor(texto));
}

/** Extrai o número da parcela ("7/12" -> 7); inválido vira NaN. */
export function numeroParcela(texto) {
  const partes = /^(\d+)\s*\/\s*(\d+)$/.exec(limparValor(texto));
  return partes ? Number(partes[1]) : Number.NaN;
}

/**
 * Valida o conjunto final de registros da APS: recorte, parcelas 1..N sem
 * buracos, competência MMM/AAAA, incentivo positivo e total positivo.
 */
export function validarRegistrosAps(registros) {
  if (!Array.isArray(registros) || registros.length < 1) {
    throw new ErroDeDados("APS sem linhas de dados");
  }

  const numeros = [];
  registros.forEach((registro, indice) => {
    const posicao = indice + 1;
    for (const [campo, esperado] of [
      ["ano", RECORTA.ano],
      ["uf", RECORTA.uf],
      ["municipio", RECORTA.municipio],
    ]) {
      if (registro[campo] !== esperado) {
        throw new ErroDeDados(
          `linha APS ${posicao} fora do recorte: ${campo}=${registro[campo]}`,
        );
      }
    }
    if (!competenciaValida(registro.competencia)) {
      throw new ErroDeDados(
        `linha APS ${posicao}: competência inválida ${registro.competencia}`,
      );
    }
    const numero = numeroParcela(registro.parcela);
    if (!Number.isInteger(numero)) {
      throw new ErroDeDados(
        `linha APS ${posicao}: parcela inválida ${registro.parcela}`,
      );
    }
    numeros.push(numero);
    if (!Number.isInteger(registro.incentivoCentavos)) {
      throw new ErroDeDados(`linha APS ${posicao}: incentivo não inteiro`);
    }
    if (registro.incentivoCentavos <= 0) {
      throw new ErroDeDados(
        `linha APS ${posicao}: incentivo não positivo (${registro.incentivoCentavos})`,
      );
    }
  });

  const total = totaisAps(registros).totalCentavos;
  if (total <= 0) {
    throw new ErroDeDados("APS com total não positivo");
  }

  // Parcelas 1..N sem buracos (ordem indiferente).
  const ordenadas = numeros.slice().sort((a, b) => a - b);
  ordenadas.forEach((numero, indice) => {
    if (numero !== indice + 1) {
      throw new ErroDeDados(
        `APS com parcelas fora de sequência 1..${ordenadas.length}: ` +
          ordenadas.join(", "),
      );
    }
  });
  return ordenadas.length;
}

/** Soma os registros do FNS em centavos inteiros. */
export function totaisFns(registros) {
  const totais = {
    acoes: registros.length,
    brutoCentavos: 0,
    descontoCentavos: 0,
    liquidoCentavos: 0,
  };
  for (const registro of registros) {
    totais.brutoCentavos += registro.brutoCentavos;
    totais.descontoCentavos += registro.descontoCentavos;
    totais.liquidoCentavos += registro.liquidoCentavos;
  }
  return totais;
}

/** Soma os registros da APS em centavos inteiros. */
export function totaisAps(registros) {
  return {
    parcelas: registros.length,
    totalCentavos: registros.reduce(
      (soma, registro) => soma + registro.incentivoCentavos,
      0,
    ),
  };
}

/** Data corrente no fuso America/Sao_Paulo, no formato YYYY-MM-DD. */
export function dataBrt(instante = new Date()) {
  const formato = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const partes = {};
  for (const parte of formato.formatToParts(instante)) {
    if (parte.type !== "literal") {
      partes[parte.type] = parte.value;
    }
  }
  return `${partes.year}-${partes.month}-${partes.day}`;
}

/** Variação relativa entre novo e atual; Infinity se a base é zero. */
export function variacaoRelativa(novo, atual) {
  if (!Number.isFinite(atual) || atual <= 0) {
    return novo === atual ? 0 : Number.POSITIVE_INFINITY;
  }
  return Math.abs(novo - atual) / atual;
}

/** True quando a variação relativa passa do limite (0.6 = 60%). */
export function variacaoExcede(novo, atual, limite = LIMITE_VARIACAO) {
  return variacaoRelativa(novo, atual) > limite;
}
