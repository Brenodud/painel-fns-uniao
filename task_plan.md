# Painel da Saúde — União dos Palmares–AL

## Objetivo

Entregar site estático publicado no GitHub Pages com FNS e e-Gestor APS separados e atualização automática diária.

## Próximo passo

Publicado em https://brenodud.github.io/painel-fns-uniao/ (repo público
`Brenodud/painel-fns-uniao`). Cron diário 07:00 BRT ativo em
`.github/workflows/publicar.yml`; ajustar horário se necessário após o usuário
confirmar o calendário de liberação das verbas.

### Phase 1: Recorte e fontes

- **Status:** complete
- Revisão 3 aprovada; CSV do FNS reconciliado com 21 ações; fonte oficial APS identificada.

### Phase 2: Implementação

- **Status:** complete
- Painel estático com FNS e dados APS em abas separadas.

### Phase 3: Validar dados e interface

- **Status:** complete
- Gerador, sintaxe, 9 testes e Chromium em desktop e celular passaram.

### Phase 4: Empacotar e entregar

- **Status:** complete
- ZIP íntegro e abertura offline validada na cópia extraída.

### Phase 5: Atualização de 15/12/2026

- **Status:** complete
- Dados reextraídos das fontes oficiais: FNS 21 ações, líquido R$ 67.490.341,51; APS 11 parcelas, R$ 13.054.826,27. dados.js, testes, interface e documentação atualizados e verificados.

### Phase 6: Deploy estático e atualização automática

- **Status:** complete
- `data/extracao.txt` como fonte da data; `dados.js` expõe `extracao`; interface deriva datas e número de parcelas dos dados.
- Atualizador Node em `tools/atualizar/` (Playwright fixado, validações, diff normalizado, gravação atômica, trava de 60%, `--dry-run` e `--forcar`).
- Workflow `.github/workflows/publicar.yml`: cron diário 07:00 BRT, gates, commit condicional, Pages com `dist/` mínimo.
- Publicado em 15/12/2026 em https://brenodud.github.io/painel-fns-uniao/. Run manual com atualização real no Actions passou (extração FNS/APS, `sem alterações`, sem commit do bot) e o site no ar renderiza os totais atuais.
