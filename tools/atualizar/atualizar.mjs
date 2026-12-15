#!/usr/bin/env node
/**
 * Atualiza os dados do painel a partir das fontes oficiais.
 *
 * Uso:
 *   node tools/atualizar/atualizar.mjs             # extrai, valida e grava
 *   node tools/atualizar/atualizar.mjs --dry-run   # mostra o que mudaria
 *   node tools/atualizar/atualizar.mjs --forcar    # ignora o limite de 60%
 *
 * Nada é gravado antes de todas as validações passarem. Em caso de erro, os
 * arquivos já escritos são restaurados e o processo termina com código 1.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  acrescentarLinha,
  aplicarArquivos,
  atualizarEsperadoPython,
  atualizarEsperadoTestes,
  csvsIguais,
  linhaProgresso,
  registrosDeCsvAps,
  registrosDeCsvFns,
  renderizarCsvAps,
  renderizarCsvFns,
} from "./lib/arquivos.mjs";
import {
  ErroDeDados,
  dataBrt,
  formatarCentavos,
  totaisAps,
  totaisFns,
  validarRegistrosAps,
  validarRegistrosFns,
  variacaoExcede,
  variacaoRelativa,
} from "./lib/parsing.mjs";
import { abrirNavegador, extrairAps, extrairFns } from "./lib/fontes.mjs";

const RAIZ = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

const CAMINHOS = {
  repasses: path.join(RAIZ, "data", "repasses.csv"),
  aps: path.join(RAIZ, "data", "pagamentos-aps.csv"),
  extracao: path.join(RAIZ, "data", "extracao.txt"),
  dados: path.join(RAIZ, "dados.js"),
  gerador: path.join(RAIZ, "scripts", "gerar_dados.py"),
  testes: path.join(RAIZ, "tests", "painel.test.cjs"),
  progresso: path.join(RAIZ, "progress.md"),
};

function lerArquivo(caminho) {
  try {
    return fs.readFileSync(caminho, "utf8");
  } catch (erro) {
    if (erro.code === "ENOENT") {
      return null;
    }
    throw erro;
  }
}

function analisarArgumentos(argv) {
  const opcoes = { dryRun: false, forcar: false, ajuda: false };
  for (const argumento of argv) {
    if (argumento === "--dry-run") {
      opcoes.dryRun = true;
    } else if (argumento === "--forcar") {
      opcoes.forcar = true;
    } else if (argumento === "--help" || argumento === "-h") {
      opcoes.ajuda = true;
    } else {
      throw new ErroDeDados(`argumento desconhecido: ${argumento}`);
    }
  }
  return opcoes;
}

function imprimirAjuda() {
  console.log(
    [
      "Uso: node tools/atualizar/atualizar.mjs [--dry-run] [--forcar]",
      "",
      "  --dry-run  extrai e valida, mas não grava nenhum arquivo",
      "  --forcar   permite variação maior que 60% nos totais",
    ].join("\n"),
  );
}

function conferirVariacao(nome, novo, atual, forcar) {
  if (atual === null) {
    return;
  }
  if (!variacaoExcede(novo, atual)) {
    return;
  }
  const percentual = (variacaoRelativa(novo, atual) * 100).toFixed(1);
  const detalhe =
    `${nome} mudou ${percentual}% (de ${formatarCentavos(atual)} para ` +
    `${formatarCentavos(novo)}); o limite de proteção é 60%`;
  if (!forcar) {
    throw new ErroDeDados(
      `${detalhe}. Se a mudança é legítima, rode com --forcar.`,
    );
  }
  console.error(`aviso: ${detalhe}; seguindo por causa de --forcar`);
}

function descreverAlteracoes(csvFnsNovo, csvApsNovo, atualRepasses, atualAps) {
  const linhas = [];
  if (atualRepasses === null || !csvsIguais(csvFnsNovo, atualRepasses)) {
    linhas.push("  data/repasses.csv");
  }
  if (atualAps === null || !csvsIguais(csvApsNovo, atualAps)) {
    linhas.push("  data/pagamentos-aps.csv");
  }
  return linhas;
}

function gerarDadosEmTemporario({ gerador, csvFns, csvAps, data }) {
  const temporario = fs.mkdtempSync(
    path.join(os.tmpdir(), "painel-fns-atualizar-"),
  );
  try {
    fs.mkdirSync(path.join(temporario, "scripts"));
    fs.mkdirSync(path.join(temporario, "data"));
    fs.writeFileSync(
      path.join(temporario, "scripts", "gerar_dados.py"),
      gerador,
    );
    fs.writeFileSync(path.join(temporario, "data", "repasses.csv"), csvFns);
    fs.writeFileSync(
      path.join(temporario, "data", "pagamentos-aps.csv"),
      csvAps,
    );
    fs.writeFileSync(
      path.join(temporario, "data", "extracao.txt"),
      `${data}\n`,
    );

    const resultado = spawnSync("python3", ["scripts/gerar_dados.py"], {
      cwd: temporario,
      encoding: "utf8",
    });
    if (resultado.error) {
      throw new ErroDeDados(
        `não foi possível executar python3: ${resultado.error.message}`,
      );
    }
    if (resultado.status !== 0) {
      const detalhe = (resultado.stderr || "").trim();
      throw new ErroDeDados(
        `scripts/gerar_dados.py falhou (exit ${resultado.status})` +
          (detalhe ? `: ${detalhe}` : ""),
      );
    }
    return fs.readFileSync(path.join(temporario, "dados.js"), "utf8");
  } finally {
    fs.rmSync(temporario, { recursive: true, force: true });
  }
}

function aplicar({
  csvFns,
  csvAps,
  data,
  totais,
  resumoAps,
  geradorAtual,
  testesAtual,
  progressoAtual,
}) {
  const geradorNovo = atualizarEsperadoPython(geradorAtual, totais);
  const testesNovo = atualizarEsperadoTestes(testesAtual, totais);
  const dadosNovo = gerarDadosEmTemporario({
    gerador: geradorNovo,
    csvFns,
    csvAps,
    data,
  });

  const entradas = [];
  const incluir = (caminho, conteudo) => {
    const atual = lerArquivo(caminho);
    if (atual !== conteudo) {
      entradas.push({ caminho, conteudo });
    }
  };

  incluir(CAMINHOS.repasses, csvFns);
  incluir(CAMINHOS.aps, csvAps);
  incluir(CAMINHOS.extracao, `${data}\n`);
  incluir(CAMINHOS.gerador, geradorNovo);
  incluir(CAMINHOS.testes, testesNovo);
  incluir(CAMINHOS.dados, dadosNovo);
  if (progressoAtual !== null) {
    incluir(
      CAMINHOS.progresso,
      acrescentarLinha(progressoAtual, linhaProgresso(data, totais, resumoAps)),
    );
  }

  aplicarArquivos(entradas);
  return entradas.map((entrada) =>
    path.relative(RAIZ, entrada.caminho).split(path.sep).join("/"),
  );
}

async function principal(argv) {
  const opcoes = analisarArgumentos(argv);
  if (opcoes.ajuda) {
    imprimirAjuda();
    return 0;
  }

  const atualRepasses = lerArquivo(CAMINHOS.repasses);
  if (atualRepasses === null) {
    throw new ErroDeDados("data/repasses.csv não existe");
  }
  const atualAps = lerArquivo(CAMINHOS.aps);
  const geradorAtual = lerArquivo(CAMINHOS.gerador);
  const testesAtual = lerArquivo(CAMINHOS.testes);
  if (geradorAtual === null || testesAtual === null) {
    throw new ErroDeDados(
      "scripts/gerar_dados.py e tests/painel.test.cjs são necessários",
    );
  }

  const totaisAtuaisFns = totaisFns(
    registrosDeCsvFns(atualRepasses, "data/repasses.csv"),
  );
  const totaisAtuaisAps = atualAps
    ? totaisAps(registrosDeCsvAps(atualAps, "data/pagamentos-aps.csv"))
    : null;

  console.error("extraindo FNS...");
  const navegador = await abrirNavegador({ headless: true });
  let registrosFns;
  let registrosAps;
  try {
    const paginaFns = await navegador.newPage();
    registrosFns = await extrairFns(paginaFns);
    await paginaFns.close();

    console.error("extraindo APS...");
    const paginaAps = await navegador.newPage();
    registrosAps = await extrairAps(paginaAps);
    await paginaAps.close();
  } finally {
    await navegador.close();
  }

  validarRegistrosFns(registrosFns);
  validarRegistrosAps(registrosAps);

  const totais = totaisFns(registrosFns);
  const resumoAps = totaisAps(registrosAps);
  if (totais.brutoCentavos <= 0 || totais.liquidoCentavos <= 0) {
    throw new ErroDeDados("totais do FNS não são positivos");
  }

  conferirVariacao(
    "líquido do FNS",
    totais.liquidoCentavos,
    totaisAtuaisFns.liquidoCentavos,
    opcoes.forcar,
  );
  conferirVariacao(
    "total da APS",
    resumoAps.totalCentavos,
    totaisAtuaisAps ? totaisAtuaisAps.totalCentavos : null,
    opcoes.forcar,
  );

  const csvFns = renderizarCsvFns(registrosFns);
  const csvAps = renderizarCsvAps(registrosAps);
  const alteradosFns =
    atualRepasses === null || !csvsIguais(csvFns, atualRepasses);
  const alteradosAps = atualAps === null || !csvsIguais(csvAps, atualAps);

  if (!alteradosFns && !alteradosAps) {
    console.log("sem alterações");
    return 0;
  }

  const data = dataBrt();
  const resumo =
    `FNS ${totais.acoes} ações, líquido R$ ` +
    `${formatarCentavos(totais.liquidoCentavos)}; APS ` +
    `${resumoAps.parcelas} parcelas, R$ ` +
    `${formatarCentavos(resumoAps.totalCentavos)}`;

  if (opcoes.dryRun) {
    console.log("dry-run: alterações detectadas (nada foi gravado)");
    console.log(`  ${resumo}`);
    console.log(`  data da extração que seria gravada: ${data}`);
    for (const linha of descreverAlteracoes(
      csvFns,
      csvAps,
      atualRepasses,
      atualAps,
    )) {
      console.log(linha);
    }
    return 0;
  }

  const gravados = aplicar({
    csvFns,
    csvAps,
    data,
    totais,
    resumoAps,
    geradorAtual,
    testesAtual,
    progressoAtual: lerArquivo(CAMINHOS.progresso),
  });

  console.log(`atualizado: ${resumo}`);
  console.log(`data da extração: ${data}`);
  if (gravados.length) {
    console.log(`arquivos gravados: ${gravados.join(", ")}`);
  }
  return 0;
}

principal(process.argv.slice(2))
  .then((codigo) => {
    process.exitCode = codigo;
  })
  .catch((erro) => {
    console.error(`erro: ${erro.message}`);
    process.exitCode = 1;
  });
