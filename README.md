# Tanuki

[![CI](https://github.com/antirobots/tanuki-budget/actions/workflows/ci.yml/badge.svg)](https://github.com/antirobots/tanuki-budget/actions/workflows/ci.yml)

A self-hosted budgeting app in the spirit of YNAB: give every dollar a job, see where your
money went, and keep your data on your own server.

![The Budget page](docs/images/budget.png)

## About this project

Tanuki was built first for one household that wanted to leave YNAB, and was written
together with [Claude](https://claude.com/claude-code). It is shared as it is: it works well
for that household, and I have tried to make it work for anyone starting from scratch, but it
has had far fewer users than a product you pay for. Read [What doesn't work yet](#what-doesnt-work-yet)
before you move your finances onto it.

Your data stays on your own server in one SQLite file. Nothing is sent anywhere unless you
turn on the optional bank sync.

## What it does

- **Envelope budgeting.** Assign money to categories each month. Unspent money carries over;
  overspending turns red until you cover it. Targets and auto-assign.
- **Accounts.** Checking and savings, credit cards, loans and mortgages, and tracked accounts
  such as investments.
- **Credit cards that make sense.** Spending on a card moves money into that card's payment
  category, so the money to pay it is already set aside.
- **Bring in your bank's transactions.** Drop OFX, QFX or QBO files (most banks offer one) on
  the Inbox. Tanuki suggests the payee and category, matches what you entered by hand, and
  flags possible duplicates. Optional daily sync through SimpleFIN Bridge, a paid service.
- **Insights.** Spending, pace, a monthly review, tags, trends, income against expenses,
  net worth, a look at the months ahead, and subscriptions.
- **Undo and redo** for every change, even after you close the page.
- **Safe by default.** A real login (hashed passwords, pause after wrong guesses, password
  reset from the server), a nightly backup, and a one-click manual backup.
- **A first-run guide.** A new install starts with a list of categories you can edit and a
  four-step checklist. There is a [Help page](#help) built in.

## Screenshots

| Inbox                           | An account                             |
| ------------------------------- | -------------------------------------- |
| ![Inbox](docs/images/inbox.png) | ![An account](docs/images/account.png) |

| Insights                              | Dark mode                                           |
| ------------------------------------- | --------------------------------------------------- |
| ![Insights](docs/images/insights.png) | ![Budget in dark mode](docs/images/budget-dark.png) |

These show a made-up household.

## Quick start

You need a computer or server that runs [Docker](https://docs.docker.com/get-docker/) with
the Compose plugin, and `git`.

```bash
git clone https://github.com/antirobots/tanuki-budget.git
cd tanuki-budget
cp .env.example .env
```

Open `.env` and set **`ORIGIN`** to the address you will type in your browser, and `TZ` to
your time zone (for example `America/Toronto`). `ORIGIN` matters: if it is missing or
different, every form is refused with "Cross-site POST form submissions are forbidden".

```bash
mkdir -p data && chown 1000:1000 data
docker compose up -d --build
```

Then open the address you put in `ORIGIN` (by default <http://localhost:3000>). The first visit
asks you to choose your name, email and password, and the guide takes it from there.

## Help

Once it is running, open `/help` (or the **?** at the bottom of the sidebar). It explains how
the budget works and how to back up, restore, reset a forgotten password, update and fix the
address setting. It is readable without signing in.

## Your data and backups

Everything lives in the `data` folder next to `compose.yaml`:

- `tanuki.db`: your budget. `server.db`: logins.
- `backups/`: a copy every night (the newest 30 and the first of each month), plus one before
  any update that changes how data is stored.
- `secret.key`: protects a saved bank-sync connection. It is not in the nightly copies.

Back up the whole `data` folder with your server's own backups as well. The Help page shows
how to restore a copy.

## Updating

```bash
git pull
docker compose up -d --build
```

Your `data` folder is not touched.

## What doesn't work yet

Said plainly, so nothing surprises you:

- **Dollars only.** Amounts are shown with `$` and Canadian-style number formatting. There is
  no other currency.
- **Bank file formats.** OFX, QFX and QBO work for any bank. CSV is understood only in the
  layouts of RBC, CIBC and Wealthsimple. SimpleFIN sync only reaches the banks SimpleFIN
  supports.
- **One budget, one login.** An install has one household and one sign-in. A second login
  (for a partner) and separate households are not built.
- **Shared cards and pots with a partner** (splitting a card's spending and tracking what the
  partner owes you) exist, but cannot be set up inside the app yet. Today only the YNAB
  import creates them.
- **Importing from YNAB** is a command-line script (`scripts/import-ynab.ts`) that reads a
  YNAB export, not a button in the app. It was written for one household's data and may need
  adjusting for yours.
- **Mobile.** The pages work on a phone, but there is no phone app.

## Security

Tanuki is designed for your home network, a VPN such as Tailscale, or behind a reverse
proxy that provides HTTPS. Think carefully before exposing it directly to the open internet:
it is one person's finances behind one login. Sign-in pauses after five wrong guesses, pages
are sent with browser protection headers, and passwords are stored only as scrypt hashes.
If you run it behind a proxy, set `ORIGIN` to the `https://` address.

To report a security problem, please use **Report a vulnerability** on the repository's
Security tab (GitHub's private reporting) instead of opening a public issue.

## For developers

SvelteKit, Svelte 5 and TypeScript, with SQLite (`better-sqlite3`). Node 24.

```bash
npm install
npm run dev     # run it locally
npm test        # run the tests
npm run check   # type check
npm run lint    # formatting check
```

[docs/DESIGN.md](docs/DESIGN.md) records every design decision and why it was made. Read it
before changing how money, the budget or undo work.

## Contributing

Issues and pull requests are welcome. This is a small project run in spare time, so replies
may be slow, and changes that add a lot of settings or special cases may not fit its aim of
staying simple.

## Licence

[MIT](LICENSE).
