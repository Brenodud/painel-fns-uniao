# Progresso

- Revisão 3 aprovada: painel estático independente, sem publicação.
- Fonte FNS copiada; 21 registros, recorte e montantes verificados programaticamente.
- Smoke do OpenCode Go MiMo respondeu e encerrou (PID 0). Build delimitado iniciado como `fns-site-build`, processo `proc_456d8bfeb690`.
- OpenCode entregou o núcleo FNS e encerrou por timeout antes de concluir APS. A extração local obteve as 10 parcelas reais e a aba foi finalizada separadamente.
- Arquivo ZIP validado após extração: gerador, sintaxe, 9 testes e Chromium em 1280 e 375 px, com abas, filtros, estado vazio e downloads. Sem publicação.

## 2026-12-15 — Atualização de dados

- Fontes oficiais consultadas de novo no navegador: FNS (21 ações; bruto 67.553.153,93; descontos 62.812,42; líquido 67.490.341,51; +5.048.215,16 no líquido) e e-Gestor APS (11 parcelas 1/12 a 11/12; nova SET/2026 parcela 11/12 de R$ 1.265.094,00; total 13.054.826,27).
- `data/repasses.csv` e `data/pagamentos-aps.csv` regravados; `ESPERADO` em `scripts/gerar_dados.py` e `tests/painel.test.cjs`, textos da interface, `README.md`, `findings.md` e `task_plan.md` atualizados; `dados.js` regenerado.
- Próximo passo (pendente do usuário): hospedagem estática e cronjob após saber quando a verba é liberada.

## 2026-12-15 — Deploy estático e atualização automática

- `data/extracao.txt` passou a guardar a data da extração; `dados.js` inclui `extracao` e a interface deriva datas e número de parcelas dos dados.
- Atualizador Node em `tools/atualizar/` (Playwright 1.64.1): extração das duas fontes, validações de recorte/valores, diff normalizado, gravação atômica, trava de 60%, `--dry-run` e `--forcar`; 18 testes puros em `node --test`.
- Workflow `.github/workflows/publicar.yml` com cron diário 07:00 BRT, gates, commit condicional e deploy no GitHub Pages (`dist/` mínimo).
- Dry-run real contra as fontes oficiais: `sem alterações`, com os CSVs e `dados.js` de 15/12/2026 preservados.
- Publicado em 15/12/2026 no repositório público `Brenodud/painel-fns-uniao`, GitHub Pages em https://brenodud.github.io/painel-fns-uniao/. Run manual do workflow com `atualizar=true` passou no Actions (extração real das fontes, "sem alterações", gates verdes) e o site no ar renderiza R$ 67.490.341,51 (FNS) e R$ 13.054.826,27 (APS, 11 parcelas).
- Corrigido no Actions: `node --test <pasta>` não funciona no Node 22; scripts passaram a usar `tests/*.test.mjs`.
- Atualização automática (2026-12-17): FNS líquido R$ 67.493.341,51; APS 11 parcelas, R$ 13.054.826,27.
- Atualização automática (2026-12-19): FNS líquido R$ 69.993.341,51; APS 11 parcelas, R$ 13.054.826,27.
- Atualização automática (2026-12-22): FNS líquido R$ 69.993.341,51; APS 11 parcelas, R$ 13.054.826,27.
- Atualização automática (2026-12-24): FNS líquido R$ 70.037.982,51; APS 11 parcelas, R$ 13.054.826,27.
- Atualização automática (2026-12-29): FNS líquido R$ 71.753.144,70; APS 12 parcelas, R$ 14.313.162,27.
