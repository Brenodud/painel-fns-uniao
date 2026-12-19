#!/usr/bin/env python3
"""Gera ``dados.js`` a partir de ``data/repasses.csv``.

O CSV de origem é imutável: este script apenas lê. Todo valor é serializado em
centavos inteiros para evitar erro de ponto flutuante nas somas do navegador.

Uso:
    python3 scripts/gerar_dados.py           # grava dados.js
    python3 scripts/gerar_dados.py --check   # compara com o arquivo existente

A data da extração fica em ``data/extracao.txt`` (uma linha, ISO ``YYYY-MM-DD``)
e é copiada para ``dados.js`` no campo ``extracao``. Os CSVs continuam sendo a
única origem de valores.

Códigos de saída:
    0  dados.js atualizado (ou idêntico, no --check)
    1  --check encontrou divergência
    2  falha de validação dos dados de origem
"""

from __future__ import annotations

import argparse
import csv
import datetime
import json
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
ARQUIVO_ORIGEM = RAIZ / "data" / "repasses.csv"
ARQUIVO_APS = RAIZ / "data" / "pagamentos-aps.csv"
ARQUIVO_EXTRACAO = RAIZ / "data" / "extracao.txt"
SAIDA = RAIZ / "dados.js"

# Recorte obrigatório: 2026 / AL / União dos Palmares / Fundo a Fundo / Municipal.
RECORTA = {
    "ano": 2026,
    "uf": "AL",
    "municipio": "União dos Palmares",
    "tipo": "Fundo a Fundo",
    "repasse": "Municipal",
}

# Totais divulgados no plano da tarefa, usados como trava de validação.
ESPERADO = {
    "acoes": 21,
    "bruto_centavos": 7_005_615_393,
    "desconto_centavos": 6_281_242,
    "liquido_centavos": 6_999_334_151,
}

# Motivo exibido na aba APS quando não há coleta comprovada em
# data/pagamentos-aps.csv. Nunca deve conter números.
MOTIVO_APS_PADRAO = (
    "Não foi possível obter dados comprovados de pagamentos da APS para este "
    "município na consulta ao relatório federal. Nenhum número é exibido nesta "
    "aba e nenhum valor é somado ao total do FNS."
)

CABECALHO_CSV = [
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
]

# Colunas exigidas em data/pagamentos-aps.csv (extraído do relatório de
# pagamento do e-Gestor APS, tabela "Resultado da consulta").
CABECALHO_APS = [
    "Ano",
    "UF",
    "Município",
    "Competência CNES",
    "Parcela",
    "Incentivo (R$)",
]


class ErroDeDados(ValueError):
    """Erro de validação do arquivo de origem."""


def para_centavos(texto: str, campo: str) -> int:
    """Converte valor monetário pt-BR (``2.908.000,00``) em centavos inteiros."""
    bruto = (texto or "").replace("\u00a0", "").replace("R$", "").strip()
    if not bruto:
        raise ErroDeDados(f"campo monetário vazio: {campo}")

    negativo = bruto.startswith("-")
    if negativo:
        bruto = bruto[1:].strip()

    if "," in bruto:
        inteiro, fracionario = bruto.split(",", 1)
    else:
        inteiro, fracionario = bruto, "00"

    if len(fracionario) == 1:
        fracionario += "0"
    inteiro = inteiro.replace(".", "")

    if not inteiro.isdigit() or not fracionario.isdigit() or len(fracionario) != 2:
        raise ErroDeDados(f"valor monetário inválido em {campo}: {texto!r}")

    centavos = int(inteiro) * 100 + int(fracionario)
    return -centavos if negativo else centavos


def formatar_centavos(centavos: int) -> str:
    """Formata centavos inteiros como ``67.490.341,51``."""
    sinal = "-" if centavos < 0 else ""
    valor = abs(centavos)
    inteiro, fracionario = divmod(valor, 100)
    grupos = f"{inteiro:,}".replace(",", ".")
    return f"{sinal}{grupos},{fracionario:02d}"


def ler_linhas(
    caminho: Path, colunas: list[str] = CABECALHO_CSV
) -> list[dict[str, str]]:
    with caminho.open("r", encoding="utf-8-sig", newline="") as arquivo:
        leitor = csv.DictReader(arquivo, delimiter=";")
        if leitor.fieldnames is None:
            raise ErroDeDados(f"CSV sem cabeçalho: {caminho}")
        faltantes = [c for c in colunas if c not in leitor.fieldnames]
        if faltantes:
            raise ErroDeDados(f"colunas ausentes em {caminho.name}: {faltantes}")
        linhas = [
            {
                (chave or "").strip(): (valor or "").strip()
                for chave, valor in linha.items()
            }
            for linha in leitor
        ]
    return [linha for linha in linhas if any(linha.values())]


def validar_recorte(linha: dict[str, str], indice: int) -> None:
    problemas = []
    if int(linha["Ano"]) != RECORTA["ano"]:
        problemas.append(f"Ano={linha['Ano']}")
    if linha["UF"] != RECORTA["uf"]:
        problemas.append(f"UF={linha['UF']}")
    if linha["Município"] != RECORTA["municipio"]:
        problemas.append(f"Município={linha['Município']}")
    if linha["Tipo"] != RECORTA["tipo"]:
        problemas.append(f"Tipo={linha['Tipo']}")
    if linha["Repasse"] != RECORTA["repasse"]:
        problemas.append(f"Repasse={linha['Repasse']}")
    if problemas:
        raise ErroDeDados(f"linha {indice + 2} fora do recorte: {', '.join(problemas)}")


def montar_registro(linha: dict[str, str], indice: int) -> dict[str, object]:
    validar_recorte(linha, indice)
    bruto = para_centavos(linha["Valor bruto (R$)"], f"bruto linha {indice + 2}")
    desconto = para_centavos(linha["Desconto (R$)"], f"desconto linha {indice + 2}")
    liquido = para_centavos(linha["Valor líquido (R$)"], f"líquido linha {indice + 2}")
    if bruto - desconto != liquido:
        raise ErroDeDados(
            f"linha {indice + 2}: bruto {formatar_centavos(bruto)} - desconto "
            f"{formatar_centavos(desconto)} != líquido {formatar_centavos(liquido)}"
        )
    for campo in ("Bloco", "Grupo", "Ação", "Ação detalhada", "CNPJ"):
        if not linha[campo]:
            raise ErroDeDados(f"linha {indice + 2}: campo vazio {campo}")
    return {
        "ano": int(linha["Ano"]),
        "uf": linha["UF"],
        "municipio": linha["Município"],
        "cnpj": linha["CNPJ"],
        "tipo": linha["Tipo"],
        "repasse": linha["Repasse"],
        "bloco": linha["Bloco"],
        "grupo": linha["Grupo"],
        "acao": linha["Ação"],
        "acao_detalhada": linha["Ação detalhada"],
        "bruto_centavos": bruto,
        "desconto_centavos": desconto,
        "liquido_centavos": liquido,
    }


def montar_repasses() -> tuple[list[dict[str, object]], dict[str, int]]:
    linhas = ler_linhas(ARQUIVO_ORIGEM)
    if not linhas:
        raise ErroDeDados("data/repasses.csv sem linhas de dados")

    registros = [montar_registro(linha, indice) for indice, linha in enumerate(linhas)]

    totais = {
        "acoes": len(registros),
        "bruto_centavos": sum(int(r["bruto_centavos"]) for r in registros),
        "desconto_centavos": sum(int(r["desconto_centavos"]) for r in registros),
        "liquido_centavos": sum(int(r["liquido_centavos"]) for r in registros),
    }

    if totais != ESPERADO:
        raise ErroDeDados(
            f"totais fora do esperado; esperado {ESPERADO} mas obtido {totais}"
        )

    return registros, totais


def montar_aps() -> dict[str, object]:
    """Bloco independente da aba APS; nunca é somado com o FNS."""
    base: dict[str, object] = {
        "status": "indisponivel",
        "fonte": "https://relatorioaps.saude.gov.br/gerenciaaps/pagamento",
        "motivo": MOTIVO_APS_PADRAO,
        "competencias": [],
        "registros": [],
        "totais": {
            "bruto_centavos": 0,
            "desconto_centavos": 0,
            "liquido_centavos": 0,
        },
        "natureza": (
            "Relatório federal de direito por competência: não representa crédito "
            "efetivo nem receita própria do município e não deve ser somado aos "
            "valores do FNS."
        ),
    }
    if not ARQUIVO_APS.exists():
        return base

    linhas = ler_linhas(ARQUIVO_APS, CABECALHO_APS)
    if not linhas:
        raise ErroDeDados("data/pagamentos-aps.csv existe mas está vazio")

    registros: list[dict[str, object]] = []
    for indice, linha in enumerate(linhas):
        esperado = (str(RECORTA["ano"]), RECORTA["uf"], RECORTA["municipio"])
        if (linha["Ano"], linha["UF"], linha["Município"]) != esperado:
            raise ErroDeDados(f"Recorte APS incorreto na linha {indice + 2}")
        if not linha["Competência CNES"] or not linha["Parcela"]:
            raise ErroDeDados(f"APS sem competência/parcela na linha {indice + 2}")
        incentivo = para_centavos(linha["Incentivo (R$)"], f"APS linha {indice + 2}")
        if incentivo <= 0:
            raise ErroDeDados(f"APS com incentivo não positivo na linha {indice + 2}")
        registros.append(
            {
                "competencia": linha["Competência CNES"],
                "parcela": linha["Parcela"],
                "incentivo_centavos": incentivo,
            }
        )

    base.update(
        {
            "status": "disponivel",
            "motivo": "",
            "competencias": list(
                dict.fromkeys(str(r["competencia"]) for r in registros)
            ),
            "registros": registros,
            "totais": {
                "incentivo_centavos": sum(
                    int(r["incentivo_centavos"]) for r in registros
                ),
            },
        }
    )
    return base


def ler_extracao(caminho: Path = ARQUIVO_EXTRACAO) -> str:
    """Lê e valida a data de extração (``YYYY-MM-DD``, data real)."""
    try:
        texto = caminho.read_text(encoding="utf-8").strip()
    except FileNotFoundError as erro:
        raise ErroDeDados(
            f"{caminho.name} ausente: informe a data da extração"
        ) from erro

    if len(texto) != 10 or texto[4] != "-" or texto[7] != "-":
        raise ErroDeDados(f"{caminho.name} inválido (use YYYY-MM-DD): {texto!r}")
    try:
        data = datetime.date.fromisoformat(texto)
    except ValueError as erro:
        raise ErroDeDados(
            f"{caminho.name} inválido (data inexistente): {texto!r}"
        ) from erro
    if data.isoformat() != texto:
        raise ErroDeDados(f"{caminho.name} inválido (use YYYY-MM-DD): {texto!r}")
    return texto


def montar_dados() -> dict[str, object]:
    registros, totais = montar_repasses()
    return {
        "schema": 1,
        "fonte": "data/repasses.csv",
        "moeda": "BRL",
        "unidade": "centavos inteiros",
        "extracao": ler_extracao(),
        "recorte": dict(RECORTA),
        "totais": totais,
        "registros": registros,
        "aps": montar_aps(),
    }


def renderizar(dados: dict[str, object]) -> str:
    corpo = json.dumps(dados, ensure_ascii=False, indent=2)
    return (
        "/* Gerado por scripts/gerar_dados.py — não edite manualmente.\n"
        "   Origem: data/repasses.csv (imutável). Valores em centavos inteiros.\n"
        "   Regenerar: python3 scripts/gerar_dados.py */\n"
        "globalThis.PAINEL_DADOS = " + corpo + ";\n"
    )


def principal(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="compara a saída gerada com dados.js existente sem gravar",
    )
    args = parser.parse_args(argv)

    try:
        conteudo = renderizar(montar_dados())
    except (ErroDeDados, OSError) as erro:
        print(f"erro: {erro}", file=sys.stderr)
        return 2

    if not args.check:
        SAIDA.write_text(conteudo, encoding="utf-8")
        print(
            f"{SAIDA.name}: {ESPERADO['acoes']} ações, "
            f"líquido R$ {formatar_centavos(ESPERADO['liquido_centavos'])}"
        )
        return 0

    if not SAIDA.exists():
        print(
            f"erro: {SAIDA.name} não existe; rode sem --check primeiro", file=sys.stderr
        )
        return 1

    existente = SAIDA.read_text(encoding="utf-8").replace("\r\n", "\n")
    esperado = conteudo.replace("\r\n", "\n")
    if existente != esperado:
        print(
            f"erro: {SAIDA.name} diverge do gerado a partir de {ARQUIVO_ORIGEM.name}",
            file=sys.stderr,
        )
        return 1

    print(f"ok: {SAIDA.name} corresponde a {ARQUIVO_ORIGEM.name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(principal(sys.argv[1:]))
