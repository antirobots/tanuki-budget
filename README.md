# Tanuki

A personal, self-hosted budgeting app replacing YNAB. Every design decision is in
[docs/DESIGN.md](docs/DESIGN.md); read that first.

## Personal data

Everything under `data/` is personal financial data and is never committed:

- `data/ynab/`: the YNAB export (Register.csv, Plan.csv)
- `data/moneys/`: an old net-worth spreadsheet to import (optional)
- `data/import-config.json`: how each YNAB account maps into Tanuki
- `data/tanuki.db`: the database
- `data/tests/`: golden tests against that data (run by `npm test` when present)
- `data/notes/`: notes about the household's own setup

## Commands

```bash
npm test                                   # unit tests + golden tests against data/
npx tsx scripts/import-ynab.ts --force     # rebuild data/tanuki.db from the YNAB export
npm run dev                                # run the app locally
```
