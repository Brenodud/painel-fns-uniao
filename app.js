/**
 * Painel FNS — União dos Palmares/AL.
 *
 * Script único, sem dependências externas, executado diretamente pelo navegador
 * (file://). Toda saída de dados usa textContent; nenhum HTML bruto com dados.
 *
 * As funções puras ficam em globalThis.PAINEL_HELPERS para permitir testes em
 * Node (tests/painel.test.cjs) sem ambiente de navegador.
 */
(function () {
  "use strict";

  var CABECALHO_CSV = [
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

  /* ------------------------------------------------------------------ *
   * Funções puras (testáveis fora do navegador)
   * ------------------------------------------------------------------ */

  /** Formata centavos inteiros no padrão pt-BR: 6749034151 -> "R$ 67.490.341,51". */
  function formatarCentavos(centavos, comSimbolo) {
    var valor = Math.trunc(Number(centavos));
    if (!isFinite(valor)) {
      return "—";
    }
    var negativo = valor < 0;
    var absoluto = Math.abs(valor);
    var inteiro = Math.floor(absoluto / 100);
    var fracionario = absoluto % 100;
    var grupos = String(inteiro).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    var texto =
      (negativo ? "-" : "") +
      grupos +
      "," +
      String(fracionario).padStart(2, "0");
    return comSimbolo === false ? texto : "R$ " + texto;
  }

  /** Minúsculas sem acentos para busca tolerante ("atencao" encontra "atenção"). */
  function normalizar(texto) {
    return String(texto == null ? "" : texto)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  /** Converte data ISO real ("AAAA-MM-DD") para "DD/MM/AAAA"; inválida vira "—". */
  function formatarDataISO(iso) {
    var texto = String(iso == null ? "" : iso).trim();
    var partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
    if (!partes) {
      return "—";
    }
    var ano = Number(partes[1]);
    var mes = Number(partes[2]);
    var dia = Number(partes[3]);
    var data = new Date(Date.UTC(ano, mes - 1, dia));
    if (
      data.getUTCFullYear() !== ano ||
      data.getUTCMonth() !== mes - 1 ||
      data.getUTCDate() !== dia
    ) {
      return "—";
    }
    return partes[3] + "/" + partes[2] + "/" + partes[1];
  }

  /** Maior número inicial das parcelas ("11/12" -> 11); 0 se não houver. */
  function maiorNumeroParcela(registros) {
    var maior = 0;
    (registros || []).forEach(function (registro) {
      var partes = /^(\d+)\s*\/\s*(\d+)$/.exec(
        String((registro && registro.parcela) || ""),
      );
      if (partes) {
        maior = Math.max(maior, Number(partes[1]));
      }
    });
    return maior;
  }

  /** Lista ordenada e única de valores de um campo dos registros. */
  function opcoesUnicas(registros, campo) {
    var vistas = Object.create(null);
    var saida = [];
    registros.forEach(function (registro) {
      var valor = registro[campo];
      if (valor && !vistas[valor]) {
        vistas[valor] = true;
        saida.push(valor);
      }
    });
    return saida.sort(function (a, b) {
      return String(a).localeCompare(String(b), "pt-BR");
    });
  }

  /** Aplica bloco, grupo e busca livre sobre o conjunto de registros. */
  function filtrar(registros, filtros) {
    var criterios = filtros || {};
    var bloco = criterios.bloco || "";
    var grupo = criterios.grupo || "";
    var busca = normalizar(criterios.busca || "");

    return registros.filter(function (registro) {
      if (bloco && registro.bloco !== bloco) {
        return false;
      }
      if (grupo && registro.grupo !== grupo) {
        return false;
      }
      if (!busca) {
        return true;
      }
      var alvo = normalizar(
        [
          registro.acao,
          registro.acao_detalhada,
          registro.grupo,
          registro.bloco,
        ].join(" "),
      );
      return alvo.indexOf(busca) !== -1;
    });
  }

  /** Soma centavos inteiros de um conjunto de registros. */
  function somar(registros) {
    return registros.reduce(
      function (acumulado, registro) {
        acumulado.acoes += 1;
        acumulado.bruto_centavos += registro.bruto_centavos;
        acumulado.desconto_centavos += registro.desconto_centavos;
        acumulado.liquido_centavos += registro.liquido_centavos;
        return acumulado;
      },
      {
        acoes: 0,
        bruto_centavos: 0,
        desconto_centavos: 0,
        liquido_centavos: 0,
      },
    );
  }

  /** Comparação textual estável em português. */
  function compararTexto(a, b) {
    return String(a == null ? "" : a).localeCompare(
      String(b == null ? "" : b),
      "pt-BR",
    );
  }

  /** Ordena por bloco, grupo, ação e detalhamento. */
  function ordenar(registros) {
    return registros.slice().sort(function (a, b) {
      return (
        compararTexto(a.bloco, b.bloco) ||
        compararTexto(a.grupo, b.grupo) ||
        compararTexto(a.acao, b.acao) ||
        compararTexto(a.acao_detalhada, b.acao_detalhada)
      );
    });
  }

  /** Agrupa registros já ordenados em bloco -> grupo -> registros. */
  function agrupar(registros) {
    var blocos = [];
    var indiceBloco = Object.create(null);

    registros.forEach(function (registro) {
      var blocoAtual = indiceBloco[registro.bloco];
      if (blocoAtual === undefined) {
        blocoAtual = blocos.length;
        indiceBloco[registro.bloco] = blocoAtual;
        blocos.push({
          bloco: registro.bloco,
          grupos: [],
          indiceGrupo: Object.create(null),
        });
      }
      var bloco = blocos[blocoAtual];
      var posicaoGrupo = bloco.indiceGrupo[registro.grupo];
      if (posicaoGrupo === undefined) {
        posicaoGrupo = bloco.grupos.length;
        bloco.indiceGrupo[registro.grupo] = posicaoGrupo;
        bloco.grupos.push({ grupo: registro.grupo, registros: [] });
      }
      bloco.grupos[posicaoGrupo].registros.push(registro);
    });

    return blocos;
  }

  /** Monta o CSV (delimitador ";", valores pt-BR) com cabeçalho e linhas. */
  function gerarCsv(registros) {
    var linhas = [CABECALHO_CSV.join(";")];
    registros.forEach(function (registro) {
      var campos = [
        registro.ano,
        registro.uf,
        registro.municipio,
        registro.cnpj,
        registro.tipo,
        registro.repasse,
        registro.bloco,
        registro.grupo,
        registro.acao,
        registro.acao_detalhada,
        formatarCentavos(registro.bruto_centavos, false),
        formatarCentavos(registro.desconto_centavos, false),
        formatarCentavos(registro.liquido_centavos, false),
      ].map(function (campo) {
        var texto = String(campo == null ? "" : campo);
        if (/[;"\r\n]/.test(texto)) {
          return '"' + texto.replace(/"/g, '""') + '"';
        }
        return texto;
      });
      linhas.push(campos.join(";"));
    });
    return "\uFEFF" + linhas.join("\r\n") + "\r\n";
  }

  var PAINEL_HELPERS = {
    CABECALHO_CSV: CABECALHO_CSV,
    formatarCentavos: formatarCentavos,
    formatarDataISO: formatarDataISO,
    maiorNumeroParcela: maiorNumeroParcela,
    normalizar: normalizar,
    opcoesUnicas: opcoesUnicas,
    filtrar: filtrar,
    somar: somar,
    ordenar: ordenar,
    agrupar: agrupar,
    gerarCsv: gerarCsv,
  };

  globalThis.PAINEL_HELPERS = PAINEL_HELPERS;

  /* ------------------------------------------------------------------ *
   * Camada de apresentação (somente com documento HTML)
   * ------------------------------------------------------------------ */

  if (typeof document === "undefined") {
    return;
  }

  var DADOS = globalThis.PAINEL_DADOS || null;

  function elemento(id) {
    return document.getElementById(id);
  }

  function criar(tag, texto, classe) {
    var no = document.createElement(tag);
    if (texto != null) {
      no.textContent = texto;
    }
    if (classe) {
      no.className = classe;
    }
    return no;
  }

  function linhaSubtotal(rotulo, total, classe) {
    var tr = criar("tr", null, classe);
    var th = criar("th", rotulo);
    th.setAttribute("colspan", "2");
    th.setAttribute("scope", "rowgroup");
    tr.appendChild(th);
    [
      formatarCentavos(total.bruto_centavos),
      formatarCentavos(total.desconto_centavos),
      formatarCentavos(total.liquido_centavos),
    ].forEach(function (valor, indice) {
      var td = criar("td", valor, "num");
      if (indice === 2) {
        td.className = "num forte";
      }
      tr.appendChild(td);
    });
    return tr;
  }

  function montarCabecalho() {
    var recorte = DADOS.recorte;
    elemento("subtitulo-recorte").textContent =
      recorte.municipio +
      "/" +
      recorte.uf +
      " · exercício " +
      recorte.ano +
      " · " +
      recorte.tipo +
      " · repasse " +
      recorte.repasse;
    elemento("carimbo-fonte").textContent = DADOS.fonte;
    elemento("carimbo-unidade").textContent = DADOS.unidade;

    var aviso = elemento("aviso-fns");
    aviso.textContent =
      "Valores exclusivamente do FNS (arquivo " +
      DADOS.fonte +
      ", recorte " +
      recorte.ano +
      "/" +
      recorte.uf +
      "/" +
      recorte.municipio +
      "/" +
      recorte.tipo +
      "/" +
      recorte.repasse +
      "). Extração: " +
      formatarDataISO(DADOS.extracao) +
      ". A aba APS é uma fonte " +
      "independente e nunca é somada a estes totais.";
  }

  function montarRodape() {
    var lista = elemento("rodape-lista");
    var recorte = DADOS.recorte;
    var itens = [
      "FNS: " +
        DADOS.fonte +
        " — recorte " +
        recorte.ano +
        "/" +
        recorte.uf +
        "/" +
        recorte.municipio +
        "/" +
        recorte.tipo +
        "/" +
        recorte.repasse +
        ".",
      "APS: " +
        (DADOS.aps.status === "disponivel"
          ? "dados do e-Gestor APS em data/pagamentos-aps.csv, separados do FNS."
          : "consulta ao relatório federal sem dados comprovados; nenhum valor é exibido nem somado."),
      "dados.js gerado por scripts/gerar_dados.py a partir do CSV imutável; valores em centavos inteiros.",
      "Interface sem dependências externas, compatível com abertura local (file://) e sem rede.",
    ];
    var fragmento = document.createDocumentFragment();
    itens.forEach(function (texto) {
      fragmento.appendChild(criar("li", texto));
    });
    lista.replaceChildren(fragmento);
  }

  function montarSeletorBlocos() {
    var seletor = elemento("filtro-bloco");
    var fragmento = document.createDocumentFragment();
    fragmento.appendChild(new Option("Todos os blocos", ""));
    opcoesUnicas(DADOS.registros, "bloco").forEach(function (bloco) {
      fragmento.appendChild(new Option(bloco, bloco));
    });
    seletor.replaceChildren(fragmento);
  }

  function montarSeletorGrupos(blocoSelecionado, manterSelecao) {
    var seletor = elemento("filtro-grupo");
    var anterior = manterSelecao ? seletor.value : "";
    var base = blocoSelecionado
      ? DADOS.registros.filter(function (registro) {
          return registro.bloco === blocoSelecionado;
        })
      : DADOS.registros;
    var opcoes = opcoesUnicas(base, "grupo");

    var fragmento = document.createDocumentFragment();
    fragmento.appendChild(new Option("Todos os grupos", ""));
    opcoes.forEach(function (grupo) {
      fragmento.appendChild(new Option(grupo, grupo));
    });
    seletor.replaceChildren(fragmento);
    seletor.disabled = opcoes.length === 0;
    seletor.value = anterior && opcoes.indexOf(anterior) !== -1 ? anterior : "";
  }

  function estadoFiltros() {
    return {
      bloco: elemento("filtro-bloco").value,
      grupo: elemento("filtro-grupo").value,
      busca: elemento("busca").value,
    };
  }

  function atualizarKpis(total) {
    var recorteTotal = DADOS.totais;
    elemento("kpi-liquido").textContent = formatarCentavos(
      total.liquido_centavos,
    );
    elemento("kpi-bruto").textContent = formatarCentavos(total.bruto_centavos);
    elemento("kpi-desconto").textContent = formatarCentavos(
      total.desconto_centavos,
    );
    elemento("kpi-acoes").textContent = String(total.acoes);

    var filtrando = total.acoes !== recorteTotal.acoes;
    var nota = filtrando
      ? total.acoes + " de " + recorteTotal.acoes + " ações no filtro atual"
      : recorteTotal.acoes + " ações · bruto − desconto = líquido";
    elemento("kpi-acoes-nota").textContent = nota;
    elemento("kpi-liquido-nota").textContent = filtrando
      ? "subtotal do filtro"
      : "total do recorte";
    elemento("kpi-bruto-nota").textContent = filtrando
      ? "subtotal do filtro"
      : "antes das deduções";
    elemento("kpi-desconto-nota").textContent = filtrando
      ? "subtotal do filtro"
      : "deduções informadas na fonte";
  }

  function montarCorpo(registros) {
    var corpo = elemento("corpo-tabela");
    var fragmento = document.createDocumentFragment();

    if (registros.length === 0) {
      var vazia = criar("tr", null, "linha-vazia");
      var tdVazio = criar(
        "td",
        "Nenhuma ação corresponde aos filtros informados.",
      );
      tdVazio.setAttribute("colspan", "5");
      vazia.appendChild(tdVazio);
      fragmento.appendChild(vazia);
      corpo.replaceChildren(fragmento);
      return;
    }

    agrupar(registros).forEach(function (bloco) {
      var totalBloco = somar(
        bloco.grupos.reduce(function (acc, grupo) {
          return acc.concat(grupo.registros);
        }, []),
      );

      var linhaBloco = criar("tr", null, "linha-bloco");
      var thBloco = criar("th", "Bloco · " + bloco.bloco);
      thBloco.setAttribute("colspan", "5");
      thBloco.setAttribute("scope", "rowgroup");
      linhaBloco.appendChild(thBloco);
      fragmento.appendChild(linhaBloco);

      bloco.grupos.forEach(function (grupo) {
        var totalGrupo = somar(grupo.registros);

        var linhaGrupo = criar("tr", null, "linha-grupo");
        var thGrupo = criar("th", "Grupo · " + grupo.grupo);
        thGrupo.setAttribute("colspan", "5");
        thGrupo.setAttribute("scope", "rowgroup");
        linhaGrupo.appendChild(thGrupo);
        fragmento.appendChild(linhaGrupo);

        grupo.registros.forEach(function (registro) {
          var tr = criar("tr");
          tr.appendChild(criar("td", registro.acao));
          tr.appendChild(criar("td", registro.acao_detalhada, "detalhe"));
          tr.appendChild(
            criar("td", formatarCentavos(registro.bruto_centavos), "num"),
          );
          tr.appendChild(
            criar("td", formatarCentavos(registro.desconto_centavos), "num"),
          );
          tr.appendChild(
            criar(
              "td",
              formatarCentavos(registro.liquido_centavos),
              "num forte",
            ),
          );
          fragmento.appendChild(tr);
        });

        fragmento.appendChild(
          linhaSubtotal(
            "Subtotal do grupo · " +
              totalGrupo.acoes +
              (totalGrupo.acoes === 1 ? " ação" : " ações"),
            totalGrupo,
            "subtotal subtotal-grupo",
          ),
        );
      });

      fragmento.appendChild(
        linhaSubtotal(
          "Subtotal do bloco · " +
            totalBloco.acoes +
            (totalBloco.acoes === 1 ? " ação" : " ações"),
          totalBloco,
          "subtotal subtotal-bloco",
        ),
      );
    });

    corpo.replaceChildren(fragmento);
  }

  function montarRodapeTabela(total) {
    var rodape = elemento("rodape-tabela");
    var tr = linhaSubtotal(
      "Total do filtro · " +
        total.acoes +
        (total.acoes === 1 ? " ação" : " ações"),
      total,
      "total-geral",
    );
    rodape.replaceChildren(tr);
  }

  function atualizarResumo(total) {
    var resumo = elemento("resumo");
    if (total.acoes === 0) {
      resumo.textContent =
        "Subtotal do filtro: nenhum registro correspondente.";
      return;
    }
    resumo.textContent =
      "Subtotal do filtro · " +
      total.acoes +
      (total.acoes === 1 ? " ação" : " ações") +
      " · líquido " +
      formatarCentavos(total.liquido_centavos) +
      " · bruto " +
      formatarCentavos(total.bruto_centavos) +
      " · desconto " +
      formatarCentavos(total.desconto_centavos) +
      " · " +
      DADOS.recorte.tipo +
      "/" +
      DADOS.recorte.repasse +
      ".";
  }

  function renderizarTabela() {
    var filtros = estadoFiltros();
    var visiveis = filtrar(DADOS.registros, filtros);
    var ordenados = ordenar(visiveis);
    var total = somar(ordenados);

    atualizarKpis(total);
    atualizarResumo(total);
    montarCorpo(ordenados);
    montarRodapeTabela(total);
    elemento("baixar").disabled = ordenados.length === 0;
    elemento("baixar").textContent =
      ordenados.length === 0
        ? "Baixar CSV"
        : "Baixar CSV (" + ordenados.length + ")";
  }

  function baixarCsv() {
    var filtros = estadoFiltros();
    var ordenados = ordenar(filtrar(DADOS.registros, filtros));
    if (ordenados.length === 0) {
      return;
    }
    var conteudo = gerarCsv(ordenados);
    var blob = new Blob([conteudo], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    var recorte = DADOS.recorte;
    link.href = url;
    link.download =
      "repasses-fns-" +
      recorte.ano +
      "-" +
      normalizar(recorte.uf) +
      "-" +
      normalizar(recorte.municipio).replace(/\s+/g, "-") +
      ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function limparFiltros() {
    elemento("filtro-bloco").value = "";
    montarSeletorGrupos("", false);
    elemento("busca").value = "";
    renderizarTabela();
  }

  function caixaAviso(titulo, paragrafos, classe) {
    var caixa = criar("section", null, "caixa-aviso " + (classe || ""));
    caixa.appendChild(criar("h3", titulo));
    paragrafos.forEach(function (texto) {
      caixa.appendChild(criar("p", texto));
    });
    return caixa;
  }

  function renderizarAps() {
    var alvo = elemento("conteudo-aps");
    var aps = DADOS.aps;
    var fragmento = document.createDocumentFragment();

    if (aps.status !== "disponivel") {
      fragmento.appendChild(
        caixaAviso(
          "Dados de pagamentos da APS não obtidos",
          [
            aps.motivo,
            "Situação: consulta ao sistema federal sem extração comprovada.",
            "Consequência: esta aba permanece sem números e sem subtotais.",
          ],
          "aviso-erro",
        ),
      );
      fragmento.appendChild(
        caixaAviso(
          "Natureza do dado (quando disponível)",
          [aps.natureza],
          "aviso-neutro",
        ),
      );
      var referencia = criar("section", null, "caixa-aviso aviso-neutro");
      referencia.appendChild(criar("h3", "Fonte prevista"));
      referencia.appendChild(criar("p", aps.fonte));
      referencia.appendChild(
        criar(
          "p",
          "Nenhum valor desta aba é somado aos totais do FNS desta página.",
        ),
      );
      fragmento.appendChild(referencia);
      alvo.replaceChildren(fragmento);
      return;
    }

    fragmento.appendChild(
      caixaAviso("Natureza do dado", [aps.natureza], "aviso-neutro"),
    );
    fragmento.appendChild(
      criar(
        "p",
        "Exercício financeiro " +
          DADOS.recorte.ano +
          " · parcelas 1 a " +
          maiorNumeroParcela(aps.registros) +
          " · extração em " +
          formatarDataISO(DADOS.extracao) +
          ". A competência CNES não é a data do pagamento.",
      ),
    );
    var controles = criar("div", null, "acoes-botao");
    var campo = criar("label", "Competência CNES", "campo");
    var seletor = criar("select");
    seletor.appendChild(new Option("Todas as competências", ""));
    aps.competencias.forEach(function (v) {
      seletor.appendChild(new Option(v, v));
    });
    campo.appendChild(seletor);
    controles.appendChild(campo);
    var baixar = criar("a", "Baixar CSV da APS", "botao");
    baixar.href = "data/pagamentos-aps.csv";
    baixar.download = "pagamentos-aps.csv";
    controles.appendChild(baixar);
    fragmento.appendChild(controles);

    var envoltorio = criar("div", null, "envoltorio-tabela");
    var tabela = criar("table", null, "tabela tabela-aps");
    var thead = document.createElement("thead");
    var trHead = document.createElement("tr");
    ["Competência CNES", "Parcela", "Incentivo (R$)"].forEach(
      function (rotulo, indice) {
        var th = criar("th", rotulo, indice >= 2 ? "num" : "");
        th.setAttribute("scope", "col");
        trHead.appendChild(th);
      },
    );
    thead.appendChild(trHead);
    tabela.appendChild(thead);

    var tbody = document.createElement("tbody");
    tabela.appendChild(tbody);
    var tfoot = document.createElement("tfoot");
    function atualizarAps() {
      var linhas = aps.registros.filter(function (r) {
        return !seletor.value || r.competencia === seletor.value;
      });
      var corpo = document.createDocumentFragment();
      var total = 0;
      linhas.forEach(function (registro) {
        var tr = criar("tr");
        tr.appendChild(criar("td", registro.competencia));
        tr.appendChild(criar("td", registro.parcela));
        tr.appendChild(
          criar(
            "td",
            formatarCentavos(registro.incentivo_centavos),
            "num forte",
          ),
        );
        total += registro.incentivo_centavos;
        corpo.appendChild(tr);
      });
      tbody.replaceChildren(corpo);
      var rodape = criar("tr", null, "total-geral");
      var titulo = criar(
        "th",
        "Subtotal APS · " +
          linhas.length +
          (linhas.length === 1 ? " parcela" : " parcelas"),
      );
      titulo.colSpan = 2;
      titulo.scope = "row";
      rodape.appendChild(titulo);
      rodape.appendChild(criar("td", formatarCentavos(total), "num forte"));
      tfoot.replaceChildren(rodape);
    }
    seletor.addEventListener("change", atualizarAps);
    atualizarAps();
    tabela.appendChild(tfoot);
    envoltorio.appendChild(tabela);
    fragmento.appendChild(envoltorio);

    fragmento.appendChild(
      caixaAviso(
        "Registros separados do FNS",
        [
          "Estes valores não entram nos totais do FNS.",
          "Fonte: " + aps.fonte + ".",
        ],
        "aviso-neutro",
      ),
    );

    alvo.replaceChildren(fragmento);
  }

  function ativarAba(qual) {
    var ehFns = qual === "fns";
    var abaFns = elemento("aba-fns");
    var abaAps = elemento("aba-aps");

    abaFns.classList.toggle("ativa", ehFns);
    abaAps.classList.toggle("ativa", !ehFns);
    abaFns.setAttribute("aria-selected", String(ehFns));
    abaAps.setAttribute("aria-selected", String(!ehFns));
    abaFns.tabIndex = ehFns ? 0 : -1;
    abaAps.tabIndex = ehFns ? -1 : 0;

    elemento("painel-fns").hidden = !ehFns;
    elemento("painel-aps").hidden = ehFns;
  }

  function ligarEventos() {
    elemento("filtro-bloco").addEventListener("change", function (evento) {
      montarSeletorGrupos(evento.target.value, false);
      renderizarTabela();
    });
    elemento("filtro-grupo").addEventListener("change", renderizarTabela);
    elemento("busca").addEventListener("input", renderizarTabela);
    elemento("limpar").addEventListener("click", limparFiltros);
    elemento("baixar").addEventListener("click", baixarCsv);
    elemento("aba-fns").addEventListener("click", function () {
      ativarAba("fns");
    });
    elemento("aba-aps").addEventListener("click", function () {
      ativarAba("aps");
    });
  }

  function iniciar() {
    if (!DADOS) {
      elemento("subtitulo-recorte").textContent =
        "dados.js não carregado — rode python3 scripts/gerar_dados.py";
      return;
    }
    montarCabecalho();
    montarRodape();
    montarSeletorBlocos();
    montarSeletorGrupos("", false);
    ligarEventos();
    renderizarTabela();
    renderizarAps();
  }

  iniciar();
})();
