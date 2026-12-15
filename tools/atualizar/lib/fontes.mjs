/**
 * Extração das duas fontes oficiais com Playwright (Chromium headless).
 *
 * Cada função recebe uma `page` já criada. Todo carregamento assíncrono é
 * tratado com polling e prazo (~60 s), nunca com sleep fixo como dependência.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { chromium } from "playwright";

import {
  ErroDeDados,
  RECORTA,
  limparValor,
  normalizarLinhaFns,
  paraCentavos,
} from "./parsing.mjs";

export const URL_FNS = "https://consultafns.saude.gov.br/#/detalhada/acao";
export const URL_APS =
  "https://relatorioaps.saude.gov.br/gerenciaaps/pagamento";

const PRAZO_PADRAO = 60_000;

/** Minúsculas, sem acentos e sem espaços repetidos. */
export function normalizarTexto(texto) {
  return limparValor(texto)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
}

/** Espera uma condição assíncrona com prazo; sem `setTimeout` frágil. */
export async function esperar(
  page,
  descricao,
  condicao,
  { prazo = PRAZO_PADRAO, intervalo = 500 } = {},
) {
  const limite = Date.now() + prazo;
  for (;;) {
    if (await condicao()) {
      return;
    }
    if (Date.now() >= limite) {
      throw new ErroDeDados(`tempo esgotado aguardando ${descricao}`);
    }
    await page.waitForTimeout(intervalo);
  }
}

/** Procura um Chromium local quando o navegador do Playwright não está instalado. */
export function encontrarChromiumLocal(
  ambiente = process.env,
  home = os.homedir(),
) {
  const doAmbiente = ambiente.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  if (doAmbiente && fs.existsSync(doAmbiente)) {
    return doAmbiente;
  }

  const base = path.join(home, ".cache", "ms-playwright");
  if (!fs.existsSync(base)) {
    return null;
  }

  const versao = (nome) => Number((/-(\d+)$/.exec(nome) || [])[1] || 0);
  const candidatos = [];
  for (const nome of fs.readdirSync(base)) {
    if (/^chromium_headless_shell-\d+$/.test(nome)) {
      candidatos.push({
        versao: versao(nome),
        caminho: path.join(
          base,
          nome,
          "chrome-headless-shell-linux64",
          "chrome-headless-shell",
        ),
      });
    } else if (/^chromium-\d+$/.test(nome)) {
      candidatos.push({
        versao: versao(nome),
        caminho: path.join(base, nome, "chrome-linux64", "chrome"),
      });
    }
  }
  candidatos.sort((a, b) => b.versao - a.versao);
  const encontrado = candidatos.find((item) => fs.existsSync(item.caminho));
  return encontrado ? encontrado.caminho : null;
}

/**
 * Abre o Chromium. Primeiro tenta o navegador gerenciado pelo Playwright; se
 * ele não existir, usa `PLAYWRIGHT_CHROMIUM_EXECUTABLE` ou o cache local.
 */
export async function abrirNavegador({ headless = true } = {}) {
  try {
    return await chromium.launch({ headless });
  } catch (erro) {
    const executavel = encontrarChromiumLocal();
    if (!executavel) {
      throw new Error(
        "Chromium do Playwright indisponível. Rode " +
          '"npx playwright install --with-deps chromium" ou defina ' +
          `PLAYWRIGHT_CHROMIUM_EXECUTABLE. Detalhe: ${erro.message}`,
      );
    }
    return chromium.launch({ headless, executablePath: executavel });
  }
}

/* ------------------------------------------------------------------ *
 * FNS — Consulta Detalhada por ação
 * ------------------------------------------------------------------ */

async function selecionarOpcao(
  page,
  seletor,
  alvo,
  { parcial = false, prazo = PRAZO_PADRAO } = {},
) {
  const limite = Date.now() + prazo;
  let ultimoErro = null;
  while (Date.now() < limite) {
    const opcao = await page.evaluate(
      ({ seletor, alvo, parcial }) => {
        const elemento = document.querySelector(seletor);
        if (!elemento) {
          return null;
        }
        const normalizar = (texto) =>
          String(texto || "")
            .replace(/\u00a0/g, " ")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .toUpperCase();
        const alvoNormalizado = normalizar(alvo);
        const encontrada = [...elemento.options].find((opcao) => {
          const texto = normalizar(opcao.textContent);
          return parcial
            ? texto.includes(alvoNormalizado)
            : texto === alvoNormalizado;
        });
        return encontrada
          ? { valor: encontrada.value, texto: encontrada.textContent.trim() }
          : null;
      },
      { seletor, alvo, parcial },
    );

    if (opcao) {
      try {
        await page.selectOption(seletor, opcao.valor);
        await page.waitForTimeout(500);
        const aplicado = await page.$eval(
          seletor,
          (elemento) => (elemento.selectedOptions[0] || {}).textContent || "",
        );
        if (normalizarTexto(aplicado) === normalizarTexto(opcao.texto)) {
          return aplicado;
        }
      } catch (erro) {
        ultimoErro = erro;
      }
    }
    await page.waitForTimeout(500);
  }
  throw new ErroDeDados(
    `opção "${alvo}" não disponível em ${seletor}` +
      (ultimoErro ? ` (${ultimoErro.message})` : ""),
  );
}

async function clicarBotaoVisivel(page, texto) {
  await esperar(
    page,
    `botão "${texto}"`,
    async () =>
      (await page
        .locator("button:visible")
        .filter({ hasText: new RegExp(`^\\s*${texto}\\s*$`) })
        .count()) > 0,
  );
  await page
    .locator("button:visible")
    .filter({ hasText: new RegExp(`^\\s*${texto}\\s*$`) })
    .first()
    .click();
}

/** Extrai as ações do FNS para o recorte fixo. */
export async function extrairFns(page) {
  await page.goto(URL_FNS, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await esperar(
    page,
    "carregamento inicial do FNS",
    async () =>
      (await page.$("#ano")) !== null &&
      (await page.$$eval("#ano option", (opcoes) => opcoes.length)) > 1,
  );

  await selecionarOpcao(page, "#ano", String(RECORTA.ano));
  await selecionarOpcao(page, "#tipoConsulta", RECORTA.tipo);
  await selecionarOpcao(page, "#estado", "ALAGOAS");
  await selecionarOpcao(page, "#municipio", "PALMARES", { parcial: true });
  await selecionarOpcao(page, "#repasse", "Municipal");

  await clicarBotaoVisivel(page, "Consultar");
  await esperar(
    page,
    "linha do CNPJ do município",
    async () =>
      (await page
        .locator("table tbody tr")
        .filter({ hasText: RECORTA.cnpj })
        .count()) > 0,
  );

  const linha = page
    .locator("table tbody tr")
    .filter({ hasText: RECORTA.cnpj })
    .first();
  const acaoDetalhar = linha.locator("button, a").first();
  if ((await acaoDetalhar.count()) === 0) {
    throw new ErroDeDados("linha do CNPJ sem botão de detalhamento no FNS");
  }
  await acaoDetalhar.click();

  await esperar(
    page,
    "tabela de detalhamento do FNS",
    async () =>
      (await page.$$eval("table tbody tr", (linhas) => linhas.length)) >= 10,
    { prazo: 90_000 },
  );

  const botao100 = page.locator("button").filter({ hasText: /^\s*100\s*$/ });
  if ((await botao100.count()) > 0) {
    const classe = (await botao100.first().getAttribute("class")) || "";
    if (!classe.includes("active")) {
      const antes = await page.$$eval(
        "table tbody tr",
        (elementos) => elementos.length,
      );
      await botao100.first().click();
      await esperar(
        page,
        "paginação de 100 linhas do FNS",
        async () =>
          (await page.$$eval(
            "table tbody tr",
            (elementos) => elementos.length,
          )) !== antes,
      );
      await page.waitForTimeout(400);
    }
  }

  const linhas = await page.$$eval("table tbody tr", (elementos) =>
    elementos.map((linha) =>
      [...linha.cells].map((celula) => celula.textContent),
    ),
  );

  const registros = [];
  for (const [indice, celulas] of linhas.entries()) {
    // Linhas informativas ("SEM REPASSE EM 2026...") não têm valor na coluna 5.
    if (
      celulas.length < 7 ||
      !/^[-\d.]+,\d{2}$/.test(limparValor(celulas[4]))
    ) {
      continue;
    }
    registros.push(normalizarLinhaFns(celulas, indice + 1));
  }
  return registros;
}

/* ------------------------------------------------------------------ *
 * e-Gestor APS — Relatório de Pagamento
 * ------------------------------------------------------------------ */

async function lerOpcoesPainel(page) {
  return page.evaluate(() => {
    const visiveis = [...document.querySelectorAll(".p-dropdown-panel")].filter(
      (painel) =>
        painel.offsetParent !== null &&
        painel.querySelectorAll("[role=option]").length > 0,
    );
    if (!visiveis.length) {
      return null;
    }
    const painel = visiveis[visiveis.length - 1];
    return [...painel.querySelectorAll("[role=option]")].map((opcao) =>
      opcao.textContent.trim(),
    );
  });
}

async function abrirCombo(page, id) {
  const combo = page.locator(`[role=combobox]#${id}`);
  const alvo = combo.locator(
    "xpath=ancestor::div[contains(@class,'p-dropdown')][1]",
  );
  for (let tentativa = 0; tentativa < 6; tentativa += 1) {
    if (tentativa > 0) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(700);
    }
    try {
      await alvo.click({ timeout: 5_000 });
    } catch {
      try {
        await combo.click({ timeout: 5_000 });
      } catch {
        // tenta de novo no próximo ciclo
      }
    }
    try {
      await esperar(
        page,
        `opções do combo ${id}`,
        async () => (await lerOpcoesPainel(page)) !== null,
        { prazo: 3_000 },
      );
      const opcoes = await lerOpcoesPainel(page);
      if (opcoes) {
        return opcoes;
      }
    } catch {
      // painel não abriu; tenta novamente
    }
  }
  throw new ErroDeDados(`não foi possível abrir o combo ${id}`);
}

async function escolherCombo(
  page,
  id,
  alvo,
  { parcial = false, escolherIndice = null } = {},
) {
  for (let tentativa = 0; tentativa < 4; tentativa += 1) {
    const opcoes = await abrirCombo(page, id);
    let indice = escolherIndice ? escolherIndice(opcoes) : -1;
    if (indice === null || indice === undefined || indice < 0) {
      const alvoNormalizado = normalizarTexto(alvo);
      indice = opcoes.findIndex((opcao) => {
        const texto = normalizarTexto(opcao);
        return parcial
          ? texto.includes(alvoNormalizado)
          : texto === alvoNormalizado;
      });
    }
    if (!Number.isInteger(indice) || indice < 0) {
      await page.keyboard.press("Escape");
      throw new ErroDeDados(
        `opção "${alvo}" não encontrada no combo ${id}: ${opcoes.join(", ")}`,
      );
    }

    await page.evaluate((posicao) => {
      const visiveis = [
        ...document.querySelectorAll(".p-dropdown-panel"),
      ].filter((painel) => painel.offsetParent !== null);
      const painel = visiveis[visiveis.length - 1];
      painel
        .querySelectorAll("[role=option]")
        [posicao].setAttribute("data-escolhido-atualizar", "1");
    }, indice);
    await page.locator('[data-escolhido-atualizar="1"]').click();
    await page.evaluate(() =>
      document
        .querySelectorAll("[data-escolhido-atualizar]")
        .forEach((elemento) =>
          elemento.removeAttribute("data-escolhido-atualizar"),
        ),
    );
    await page.waitForTimeout(700);

    const textoAtual = await page
      .locator(`[role=combobox]#${id}`)
      .textContent();
    if (normalizarTexto(textoAtual) === normalizarTexto(opcoes[indice] || "")) {
      return opcoes[indice];
    }
  }
  throw new ErroDeDados(`seleção do combo ${id} não permaneceu aplicada`);
}

const indicePrimeiraParcela = (opcoes) => {
  const numeros = opcoes.map((opcao, indice) => ({
    numero: Number((opcao.split("/")[0] || "").trim()),
    indice,
  }));
  numeros.sort((a, b) => a.numero - b.numero);
  return numeros.length ? numeros[0].indice : -1;
};

const indiceUltimaParcela = (opcoes) => {
  const numeros = opcoes.map((opcao, indice) => ({
    numero: Number((opcao.split("/")[0] || "").trim()),
    indice,
  }));
  numeros.sort((a, b) => b.numero - a.numero);
  return numeros.length ? numeros[0].indice : -1;
};

async function lerLinhasResultado(page) {
  return page.$$eval("table tbody tr", (linhas) =>
    linhas.map((linha) => [...linha.cells].map((celula) => celula.textContent)),
  );
}

/** Extrai as parcelas da APS para o recorte fixo. */
export async function extrairAps(page) {
  await page.goto(URL_APS, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await esperar(
    page,
    "formulário da APS",
    async () =>
      page.evaluate(() => {
        const combo = document.querySelector("[role=combobox]#tipo-unidade");
        return (
          combo !== null &&
          combo.offsetParent !== null &&
          combo.textContent.trim().length > 0
        );
      }),
    { prazo: 90_000 },
  );

  await escolherCombo(page, "tipo-unidade", "Município");
  await esperar(
    page,
    "combo de estado da APS",
    async () => (await page.locator("[role=combobox]#estado").count()) > 0,
  );
  await escolherCombo(page, "estado", "ALAGOAS");
  await esperar(
    page,
    "combo de município da APS",
    async () => (await page.locator("[role=combobox]#municipio").count()) > 0,
  );
  await escolherCombo(page, "municipio", "PALMARES", { parcial: true });
  await escolherCombo(page, "ano", String(RECORTA.ano));
  await escolherCombo(page, "parcela-inicio", "", {
    escolherIndice: indicePrimeiraParcela,
  });
  await escolherCombo(page, "parcela-fim", "", {
    escolherIndice: indiceUltimaParcela,
  });

  await page.locator('button[aria-label="Ver em tela"]').click();
  await esperar(
    page,
    "resultado da consulta da APS",
    async () =>
      (await page.evaluate(() =>
        document.body.innerText.includes("Resultado da consulta"),
      )) &&
      (await page.$$eval("table tbody tr", (linhas) => linhas.length)) > 0,
    { prazo: 90_000 },
  );

  const registros = [];
  for (let pagina = 0; pagina < 100; pagina += 1) {
    const linhas = await lerLinhasResultado(page);
    for (const celulas of linhas) {
      if (celulas.length < 6) {
        continue;
      }
      const [ano, uf, municipio, competencia, parcela, incentivo] = celulas.map(
        (valor) => limparValor(valor),
      );
      if (normalizarTexto(municipio) !== normalizarTexto(RECORTA.municipio)) {
        continue;
      }
      registros.push({
        ano: Number(ano || RECORTA.ano),
        uf,
        municipio: RECORTA.municipio,
        competencia,
        parcela,
        incentivoCentavos: paraCentavos(
          incentivo,
          `incentivo APS parcela ${parcela}`,
        ),
      });
    }

    const proximo = page.locator(".p-paginator-next");
    if ((await proximo.count()) === 0) {
      break;
    }
    const classe = (await proximo.getAttribute("class")) || "";
    if (classe.includes("p-disabled")) {
      break;
    }
    const anterior = await page
      .locator(".p-paginator-current")
      .textContent()
      .catch(() => "");
    await proximo.click();
    await esperar(
      page,
      "próxima página da APS",
      async () =>
        (await page
          .locator(".p-paginator-current")
          .textContent()
          .catch(() => "")) !== anterior,
    );
    await page.waitForTimeout(400);
  }

  return registros;
}
