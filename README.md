# Painel da Saúde — União dos Palmares–AL

Painel estático e independente com os repasses do Fundo Nacional de Saúde (FNS)
e os pagamentos da Atenção Primária (e-Gestor APS) para União dos Palmares–AL.
Não é o portal oficial e não substitui os sistemas do Ministério da Saúde.

- **No ar:** <https://brenodud.github.io/painel-fns-uniao/> (repositório público
  `Brenodud/painel-fns-uniao`, publicado pelo GitHub Pages).
- **Local:** abra `index.html` no navegador, mantendo os arquivos na mesma pasta.
  Não há servidor, build de front-end nem dependências externas no site.
- **Evidências de QA:** capturas em `evidencias/`.

As duas abas são fontes independentes: **nunca some** os valores da APS aos do
FNS. A APS é um relatório de direito por competência, não um crédito bancário
confirmado; o FNS é o repasse fundo a fundo por ação.

## Fontes

- FNS — Consulta Detalhada por ação:
  <https://consultafns.saude.gov.br/#/detalhada/acao>
- e-Gestor APS — Relatório de Pagamento:
  <https://relatorioaps.saude.gov.br/gerenciaaps/pagamento>

O recorte (ano, UF, município, tipo de repasse) fica em `scripts/gerar_dados.py`
(`RECORTA`) e nos extratores de `tools/atualizar/lib/parsing.mjs`. Mudou o
recorte? Altere os dois e rode a atualização.

## Dados

| Arquivo                   | Papel                                                        |
| ------------------------- | ------------------------------------------------------------ |
| `data/repasses.csv`       | Repasses do FNS, uma linha por ação (BOM UTF-8, `;`, CRLF).  |
| `data/pagamentos-aps.csv` | Parcelas da APS por competência CNES (BOM UTF-8, `;`, LF).   |
| `data/extracao.txt`       | Data da última extração, ISO `AAAA-MM-DD`.                   |
| `dados.js`                | Gerado por `scripts/gerar_dados.py`; é o que o navegador lê. |

Os CSVs são a fonte da verdade. Não edite `dados.js` à mão: ele é regenerado a
partir dos CSVs e de `data/extracao.txt`.

## Deploy e atualização automática

O workflow `.github/workflows/publicar.yml` roda em três situações:

1. **push na `main`** — só publica;
2. **cron diário `0 10 * * *`** (10:00 UTC = **07:00 em Brasília**) — tenta
   atualizar os dados e publica;
3. **execução manual** (`workflow_dispatch`), com a opção booleana `atualizar`
   (padrão `true`).

No job de atualização, o GitHub Actions instala Chromium via Playwright, extrai
as duas fontes, valida, grava os CSVs, reescreve o `ESPERADO`, regenera
`dados.js`, roda os testes e só faz commit se algo mudou. O job de publicação
faz um checkout novo da `main`, repete os gates e envia para o Pages apenas
`index.html`, `app.js`, `styles.css`, `dados.js` e `data/` (sem documentação,
scripts, ferramentas ou evidências).

### Rodar manualmente

```sh
gh workflow run publicar.yml                 # atualiza e publica
gh workflow run publicar.yml -f atualizar=false  # só publica
```

Também é possível usar **Actions → Publicar painel FNS → Run workflow** na
interface do GitHub.

### Mudar o horário

Edite o `cron` em `.github/workflows/publicar.yml`. O horário é em **UTC**:
Brasília é UTC−3 (07:00 BRT = `0 10 * * *`). Evite horários de pico das fontes
e lembre que o cron do GitHub pode atrasar alguns minutos.

### Rodar localmente

Pré-requisitos: Node 22+, Python 3.11+ e acesso às páginas públicas.

```sh
cd tools/atualizar && npm ci && npx playwright install chromium && cd ../.. && node tools/atualizar/atualizar.mjs --dry-run
```

O `--dry-run` extrai, valida e informa o que mudaria, **sem gravar nada**. Para
gravar de verdade, rode sem `--dry-run`. Se o Chromium gerenciado pelo
Playwright não estiver instalado, o atualizador tenta
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` e depois o cache local em
`~/.cache/ms-playwright/chromium_headless_shell-*/`; no GitHub Actions o
`npx playwright install --with-deps chromium` resolve.

### Se a atualização falhar

1. Leia o log do job **Atualizar dados** no GitHub Actions; a mensagem de erro
   indica a etapa (extração, validação, geração ou testes).
2. Rode `node tools/atualizar/atualizar.mjs --dry-run` localmente para
   reproduzir. O extrator imprime qual seletor/condição não foi encontrado
   quando o site muda.
3. Se a variação de totais passar de **60%**, o atualizador aborta de propósito
   (proteção contra scraping quebrado). Confira as fontes; se a mudança for
   legítima, rode com `--forcar`.
4. Se o problema for só a publicação, dispare o workflow com
   `atualizar=false`: ele publica o último estado válido da `main`.
5. Nenhum arquivo é gravado parcialmente: em caso de erro, os arquivos já
   escritos são restaurados.

## Aulas curtas

### Fluxo de dados

```
data/repasses.csv ─┐
data/pagamentos-aps.csv ─┤
data/extracao.txt ─┘
        │
        ▼
scripts/gerar_dados.py  (valida recorte, soma em centavos, aplica o ESPERADO)
        │
        ▼
dados.js  (globalThis.PAINEL_DADOS)
        │
        ▼
app.js  (lê os dados, filtra, agrupa e renderiza; nada é buscado na rede)
```

Tudo é estático: o navegador só executa `dados.js` e `app.js`. Não existe API,
banco nem chamada de rede em tempo de execução. Os valores são inteiros em
**centavos** para evitar erro de ponto flutuante nas somas.

### Pipeline de atualização

```
extração (Playwright) → validação → diff normalizado → gravação atômica →
ESPERADO + data → gerar dados.js → testes → commit → deploy
```

- **Extração:** dois navegadores/páginas headless, com esperas explícitas por
  seletores e opções; nada de `sleep` como dependência.
- **Validação:** recorte exato, campos obrigatórios, `bruto − desconto =
líquido`, parcelas `1..N` sem buracos, competência `MMM/AAAA`, incentivo > 0.
- **Diff:** compara o CSV novo com o atual ignorando BOM e CRLF vs LF. Sem
  mudança, imprime `sem alterações` e não toca em arquivo nenhum.
- **Gravação:** arquivos temporários + `rename`; se uma etapa falhar, o estado
  anterior é restaurado.
- **Gates:** `gerar_dados.py --check`, `node --check app.js`, testes do painel e
  testes do atualizador. Só então o bot commita e o Pages publica.

### Papel do `ESPERADO`

`ESPERADO` é a trava de reconciliação. Existe em dois lugares:

- `scripts/gerar_dados.py`: totais que o CSV precisa produzir; se não baterem,
  o gerador falha com `ErroDeDados` e não grava `dados.js`.
- `tests/painel.test.cjs`: os mesmos totais, verificados de forma independente
  no teste.

O atualizador reescreve os dois blocos quando os dados mudam. Isso evita o
cenário perigoso de "o site atualizou sozinho e ninguém conferiu": qualquer
mudança precisa passar pela extração validada, pelos testes e pelo diff do
commit. Para uma alteração manual de dados, atualize os CSVs, rode
`python3 scripts/gerar_dados.py` (sem `--check`) e ajuste o `ESPERADO` nos dois
arquivos.

## Verificação local

```sh
python3 scripts/gerar_dados.py --check
node --check app.js
node --test tests/painel.test.cjs

cd tools/atualizar
npm ci
npm test
```

O site não usa `innerHTML` para dados e não referencia nenhum recurso externo.
