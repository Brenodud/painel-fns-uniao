import test from "node:test";
import assert from "node:assert/strict";

import {
  RECORTA,
  dataBrt,
  formatarCentavos,
  formatarInteiro,
  normalizarLinhaFns,
  paraCentavos,
  totaisAps,
  totaisFns,
  validarRegistrosAps,
  validarRegistrosFns,
  variacaoExcede,
  variacaoRelativa,
} from "../lib/parsing.mjs";

function registroFns(extra = {}) {
  return {
    ...RECORTA,
    bloco: "Bloco A",
    grupo: "Grupo A",
    acao: "Ação A",
    acaoDetalhada: "Detalhe A",
    brutoCentavos: 1_000,
    descontoCentavos: 100,
    liquidoCentavos: 900,
    ...extra,
  };
}

function registroAps(parcela, extra = {}) {
  return {
    ano: 2026,
    uf: "AL",
    municipio: "União dos Palmares",
    competencia: "JAN/2026",
    parcela,
    incentivoCentavos: 100_000,
    ...extra,
  };
}

test("paraCentavos interpreta o padrão pt-BR e rejeita lixo", () => {
  assert.equal(paraCentavos("2.908.000,00"), 290_800_000);
  assert.equal(paraCentavos("R$ 1.147.995,63"), 114_799_563);
  assert.equal(paraCentavos("R$\u00a01.265.094,00"), 126_509_400);
  assert.equal(paraCentavos("0,00"), 0);
  assert.equal(paraCentavos("12"), 1_200);
  assert.equal(paraCentavos("1,5"), 150);
  assert.equal(paraCentavos("-3,25"), -325);
  assert.throws(() => paraCentavos("", "bruto"), /vazio/);
  assert.throws(() => paraCentavos("abc", "bruto"), /inválido/);
  assert.throws(() => paraCentavos("1,234", "bruto"), /inválido/);
});

test("formatarCentavos e formatarInteiro seguem os formatos esperados", () => {
  assert.equal(formatarCentavos(6_749_034_151), "67.490.341,51");
  assert.equal(formatarCentavos(0), "0,00");
  assert.equal(formatarCentavos(-325), "-3,25");
  assert.equal(formatarInteiro(6_755_315_393), "6_755_315_393");
  assert.equal(formatarInteiro(999), "999");
  assert.equal(formatarInteiro(0), "0");
});

test("normalizarLinhaFns valida a linha do FNS", () => {
  const registro = normalizarLinhaFns(
    [
      "Bloco A",
      "Grupo A",
      "Ação A",
      "Detalhe A",
      "2.908.000,00",
      "0,00",
      "2.908.000,00",
      "",
    ],
    1,
  );
  assert.equal(registro.bloco, "Bloco A");
  assert.equal(registro.brutoCentavos, 290_800_000);
  assert.equal(registro.liquidoCentavos, 290_800_000);
  assert.equal(registro.municipio, "União dos Palmares");
  assert.equal(registro.cnpj, "11.120.612/0001-34");

  assert.throws(
    () =>
      normalizarLinhaFns(
        ["Bloco A", "Grupo A", "", "Detalhe", "10,00", "0,00", "10,00"],
        2,
      ),
    /campo vazio Ação/,
  );
  assert.throws(
    () =>
      normalizarLinhaFns(
        ["Bloco A", "Grupo A", "Ação", "Detalhe", "10,00", "1,00", "10,00"],
        3,
      ),
    /!= líquido/,
  );
  assert.throws(() => normalizarLinhaFns(["a", "b"], 4), /células/);
});

test("validarRegistrosFns exige recorte exato e bruto - desconto = líquido", () => {
  assert.doesNotThrow(() => validarRegistrosFns([registroFns()]));
  assert.throws(() => validarRegistrosFns([]), /sem linhas/);
  assert.throws(
    () => validarRegistrosFns([registroFns({ uf: "PE" })]),
    /fora do recorte/,
  );
  assert.throws(
    () => validarRegistrosFns([registroFns({ liquidoCentavos: 901 })]),
    /bruto - desconto/,
  );
  assert.throws(
    () => validarRegistrosFns([registroFns({ cnpj: "" })]),
    /campo vazio cnpj/,
  );
});

test("validarRegistrosAps exige parcelas 1..N, competência e incentivo positivo", () => {
  const registros = [registroAps("1/12"), registroAps("2/12")];
  assert.equal(validarRegistrosAps(registros), 2);

  assert.throws(() => validarRegistrosAps([]), /sem linhas/);
  assert.throws(
    () => validarRegistrosAps([registroAps("1/12"), registroAps("3/12")]),
    /fora de sequência/,
  );
  assert.throws(
    () =>
      validarRegistrosAps([registroAps("1/12", { competencia: "01/2026" })]),
    /competência inválida/,
  );
  assert.throws(
    () => validarRegistrosAps([registroAps("1/12", { incentivoCentavos: 0 })]),
    /não positivo/,
  );
  assert.throws(
    () => validarRegistrosAps([registroAps("1/12", { municipio: "Outro" })]),
    /fora do recorte/,
  );
});

test("totaisFns e totaisAps somam centavos inteiros", () => {
  const totais = totaisFns([
    registroFns(),
    registroFns({
      brutoCentavos: 2_000,
      descontoCentavos: 500,
      liquidoCentavos: 1_500,
    }),
  ]);
  assert.deepEqual(totais, {
    acoes: 2,
    brutoCentavos: 3_000,
    descontoCentavos: 600,
    liquidoCentavos: 2_400,
  });
  assert.deepEqual(totaisAps([registroAps("1/12"), registroAps("2/12")]), {
    parcelas: 2,
    totalCentavos: 200_000,
  });
});

test("dataBrt usa o fuso America/Sao_Paulo", () => {
  assert.equal(dataBrt(new Date("2026-12-15T14:00:00Z")), "2026-12-15");
  assert.equal(dataBrt(new Date("2026-12-16T02:59:59Z")), "2026-12-15");
  assert.equal(dataBrt(new Date("2026-12-16T03:00:00Z")), "2026-12-16");
});

test("regra de variação de 60% protege contra extração quebrada", () => {
  assert.equal(variacaoRelativa(150, 100), 0.5);
  assert.equal(variacaoRelativa(10, 0), Number.POSITIVE_INFINITY);
  assert.equal(variacaoRelativa(0, 0), 0);
  assert.equal(variacaoExcede(160, 100), false);
  assert.equal(variacaoExcede(161, 100), true);
  assert.equal(variacaoExcede(39, 100), true);
  assert.equal(variacaoExcede(10, 0), true);
  assert.equal(variacaoExcede(200, 100, 0.5), true);
});
