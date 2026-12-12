# Tanuki — Design Decisions

Tanuki is a self-hosted budgeting app in the spirit of YNAB. It was built first for one
household, but **as a general app**: every feature is a setting, and that household's way
of doing things is one configuration of it, not something baked in (see P1).

This document records what was decided and why. If code and this document disagree, the
document wins until the decision is deliberately changed here.

- **Started:** 2026-11-15
- **Goal:** fully off YNAB before its next renewal (**2027-04-24**)
- Claude writes and maintains all code; the owner decides.

## Why Tanuki exists

1. **Cost.** YNAB is expensive for what one person uses.
2. **Shared credit cards.** In YNAB, every purchase on a card shared with a partner has to be
   split by hand. In one real register that was about 40% of all rows, for a rule that never
   changes.
3. **Joint accounts.** When two people fund shared bills from a joint account with uneven
   contributions, YNAB counts the partner's deposits as your income and leaves budgeted money
   stranded when they cover more.
4. **Net worth.** Account balances get copied by hand into a spreadsheet every two weeks.

## Principles

### P1. Built for one household, usable by anyone

- **No names, banks or amounts in the code.** People, accounts, share percentages and
  schedules are data and settings. A household's setup lives in its database and its import config.
- **Every special feature is opt-in.** Someone with no partner, no shared card, no joint
  account and no mortgage gets a plain, complete budgeting app. Nothing asks them about
  partners or houses.
- **The first household's preferences become the defaults** where they're sensible for most people
  (50/50 splits, odd cent to you, snapshots on the 1st and 15th), and settings everywhere else.
- **Importers are general.** The YNAB importer handles YNAB's documented shared-card method.
  Quirks specific to one household's old data are listed in its import config, not coded.

### P2. Keep the partner side simple

Tanuki tracks one number per partner: **what they owe you** (or you owe them). It doesn't try
to rebuild years of history to arrive at that number. It starts from a balance you confirm at
cutover and moves only with new shared transactions and payments.

## Glossary

| Term                                 | Meaning                                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| **Partner**                          | A person you share money with. Data, not a user. Optional; you can have none or several. |
| **Split account**                    | An account where every transaction is shared with a partner at a fixed percentage.       |
| **Partner balance**                  | What a partner owes you (positive) or you owe them (negative).                           |
| **Statement**                        | One billing period of a split account. The partner's share is settled per statement.     |
| **Shared pot**                       | A joint account that pays shared bills; nobody keeps score of who put in what.           |
| **Planning share**                   | The percentage of each pot bill charged to your budget categories.                       |
| **Owed to the pot**                  | Your planning share of pot bills, less what you actually transferred in.                 |
| **Top up / Carry forward / Release** | The three things you can do with "Owed to the pot".                                      |
| **Balance-only account**             | An account tracked by balance, not transactions (investments, crypto, property).         |
| **Snapshot**                         | The balance of every account on a given date, taken on a schedule.                       |
| **Home share**                       | Your fixed percentage of home equity.                                                    |

## Decisions

Each decision is written as a general feature. How one household uses it is kept with that
household's data, not here.

### D1. Users: one household per database, ready for many (revised 2026-12-07)

A **household** is one budget: its accounts, categories, partners, settings and bank links.
Each household has **its own database file**. Today an install has one household and one
person uses it; partners exist as data, not logins.

Tanuki is built so it could later be hosted for many households (2026-12-07):

- **Everything a household owns lives in its database.** Nothing about a household goes in
  a server setting or a loose file beside it. (One exception left over:
  `data/import-config.json`, the YNAB import setup, to move into the database later.)
- **Code works on the database it is given.** Domain code already takes the database as an
  argument; only the page layer picks which one (`getDb()`), and later it picks the
  signed-in household's. No process-wide caches of household data.
- **Secrets are encrypted in the household's database** with a key the server keeps apart
  (`TANUKI_SECRET`, or a key file outside any household's data). A copied database alone
  can't reach anyone's bank.
- **Work that runs on its own** (bank sync, scheduled entries) loops over households, each
  with its own database and its own links.
- **A login is not a partner.** Later, a household could have several logins (a partner
  signing in to a shared household); partners as data stay as they are.
- **Why one file per household** rather than one shared database: a household can only ever
  see its own file, so no query can leak another's money; nothing existing has to be
  rewritten; backup, export and deletion are one file each.

Not built yet, for a public hosted version: sign-up and secure logins, a list of logins and
their households, deleting a household, HTTPS and a privacy policy.

**Logins (decided 2026-12-08, not built):**

- **A proper login, not one shared password.** Logins, households and who belongs to
  which live in a small server database of their own (not in any household's file).
- **Sign-in:** email and password, plus an optional passkey on each device for one-tap
  sign-in. A device stays signed in for 30 days.
- **A partner who signs in sees their own page, not your budget:** only what you share
  (the split card and shared pot, statements, what they owe or are owed). Your categories
  and personal accounts stay private. They could also have a household of their own later.
- **Order:** Tanuki moves to its server first, kept to the home network and a VPN by
  the reverse proxy; the login is built after the move. (Moved 2026-12-08.)
- **Forgotten password** (Tanuki sends no email): the owner resets a partner's from
  Settings. An owner who forgets theirs runs one command on the server, which prints a
  one-time reset link (good for an hour). A passkey also gets you in without the password.
- **The first login** comes from a setup screen on the first visit after the update: name,
  email, password. It becomes the owner of the existing household. The screen is only
  there while no login exists.
- **A partner's page is look-only to start:** their balance with you, their share of each
  charge on the split card and its statements, their pot contributions and their part of
  the pot's bills.
- **Built in three pieces**, each going live when the owner is happy with it: (1) the owner's
  login: password, sign-out, a list of signed-in devices; (2) passkeys; (3) partner
  logins and the partner's page.

How it works:

- **The server database** (`data/server.db`, apart from every household's file) holds
  logins, households (name and database file), who belongs to which household and as what
  (owner or partner, and which partner record a partner login is), signed-in devices, and
  later passkeys. The existing `data/tanuki.db` becomes the first household's file.
- **Passwords** are stored only as scrypt hashes (Node's own crypto; no new library), at
  least 10 characters. Repeated wrong passwords for one email slow down and then pause for
  15 minutes.
  Each sign-in is counted as a wrong guess _before_ its slow password check (and cleared if
  it's right), so guesses sent all at once can't get past the pause; at most 10 passwords are
  checked at the same moment, and more are told Tanuki is busy (2026-12-11 security review).
- **Browser protections** (`hooks.server.ts`): every answer says no other site may frame
  Tanuki, don't guess file types, don't pass the address on, and don't keep a copy of the page.
- **A signed-in device** holds a random token in a cookie (HTTP-only, Secure on HTTPS,
  SameSite=Lax); the server keeps only its hash, with the device's name (from the browser)
  and when it was last used. It lasts 30 days from the last visit. Signing out, or
  removing a device from the list, ends it at once.
- **Every page needs a sign-in**, checked in one place (`hooks.server.ts`) before any page
  runs; only the sign-in, setup and reset pages are open. A partner login can only reach
  the partner page.
- **Pages don't change to find their household:** the check sets the signed-in
  household's database for that request, and `getDb()` returns it.
- Work that runs on its own (bank fetch, backups) loops over the households listed in the
  server database.

**Piece 1 built 2026-12-08** (`src/lib/server/auth/`, pages `/setup`, `/signin`,
`/signout`, `/reset/<link>`, `/settings/account`): setup screen, sign-in with the pause
after 5 wrong passwords, Your account (name in the sidebar under Settings) with signed-in
devices and Change password. Signing in and out are not undo steps. The owner's reset
command: `docker exec tanuki node bin/reset-link.mjs you@example.com`. The nightly backup
also copies the server database as `backups/server-latest.db`. Backups still cover the
first household only (copies are named `tanuki-<date>.db`); a hosted version names them
per household.

### D2. Split accounts

- An account can be marked **split** with a partner at a fixed percentage. Every transaction
  on it is split automatically, including refunds and cash back. No per-transaction override.
- You categorize only your share. The partner's share goes to their **partner balance**.
- **Rounding:** odd cents go to you by default (setting).

### D3. Settling a split account per statement

- When a statement closes, Tanuki shows the partner's share for that period.
- Payments onto the card **from your own accounts** are transfers. **Any other payment** is
  the partner's and reduces their balance.
- If a debt is settled some other way (cash, e-transfer), you record a one-line adjustment to
  the partner balance.
- Net worth shows the full card balance, with the partner balance as an asset alongside it.

**Built (2026-11-21):**

- **Statements are recorded as the bank issued them** (changed 2026-11-21 after checking
  real statements): the statement date and its New Balance. Banks close on varying
  days (weekends) and assign charges by posting date, so periods can't be guessed from a
  fixed day or from purchase dates. The partner's half is their percentage of the New
  Balance, which is what each of you actually pays.
  Their payments after a statement (until the next) count towards it: paid, part-paid or
  not paid yet. The usual statement day only suggests the next statement's date.
- **The partner's balance starts now, not only at cutover** (2026-11-21): Tanuki
  suggests their half of the latest statement as of its date; you confirm (or
  correct) it against the card. It can be reset later, e.g. at cutover.
- What the partner owes shows on the card's page (with your part and theirs of the card
  balance) and as a line under the card in the sidebar. "Settled some other way" records
  an e-Transfer or cash payment.

### D4. Shared pots: plan your share, contribute what you can

- An account can be marked as a **shared pot** with a partner and a **planning share**.
- Each bill paid from the pot charges your matching category your planning share.
- Your transfers into the pot are **not spending**; they pay down **Owed to the pot**.
- The partner's deposits are **contributions**, never your income.
- **Default: carry forward.** The pot page offers **Top up** (send the money) or **Release**
  ("they covered it"; the money returns to Ready to Assign), with a gentle prompt when the gap
  passes a threshold (setting).
- Contribution totals by person are visible but never framed as debts.

**Built (decided and built 2026-11-29):**

- **A pot works like a card's payment category.** Each pot gets its own category in the
  budget, in a "Shared pots" group under the card payments. A bill paid from the pot charges your category your planning share and moves
  that amount into the pot's category; your transfers into the pot take it back out. What
  the pot's category holds is **Owed to the pot**.
- **The pot's balance isn't in Ready to Assign** (like a card's balance). The partner's
  deposits change nothing in your budget. The account's balance still matches the bank.
- **Every payment out of the pot is a pot bill** at the planning share, with the same share
  chip as a split account to make a one-off all yours, none of yours, or custom. A transfer
  from the pot to one of your own accounts is money taken back: it adds to Owed to the pot.
- **Starting:** whatever is in the pot when the budget starts (or when an account becomes a
  pot) belongs to the pot. Owed to the pot starts at $0.
- **When you owe the pot:** carried forward by default. The pot's page and its category
  offer **Top up** (shows what to send; it counts when the transfer arrives in a download)
  and **Release** ("they covered it": the amount moves back to Ready to Assign). A gentle
  prompt appears once it passes the threshold (setting; blank means never).
- **When you're ahead** (you sent more than your share): shown as "You're $X ahead", never
  red, and it counts towards the next bills. Tanuki offers **Take it back**: the amount to
  move from the pot to your own account. Tanuki can't move money, so like Top up it counts
  once that transfer is downloaded.
- **The pot's page** shows Owed to the pot (or ahead), each bill with your share, and
  contributions by person this month and since the start, never framed as debts.
- Loan payments from the pot stay ordinary category spending until step 6 (D5).
- Odd cents of a bill go to you, as on a split account.
- What owing or being ahead looks like also shows under the pot in the sidebar, and on its
  category in the budget (never red).

### D5. Mortgages: principal and interest tracked

- A loan account can have an amortization schedule. Each payment is split into principal and
  interest, and the balance updates itself.
- Your categories are charged the payment (or your planning share of it, if paid from a pot).
  Principal counts toward home equity.

**Decided 2026-12-05:**

- **Tanuki calculates the split** from the rate, compounding, payment and a confirmed
  balance on a date. Now and then you enter the lender's balance; Tanuki records any
  difference as a correction (like YNAB's reconcile, but rarely needed).
- **In the budget, the whole payment stays in the Mortgage category** (at your planning
  share when paid from a pot). Principal and interest show on the mortgage's page (and
  later in net worth), not as separate categories.
- **The mortgage's page shows** each payment with its principal, interest and balance
  after, and what's ahead: the next payments, interest paid this year, and when the
  balance reaches zero at this rate.
- The details come from the lender, checked against one payment's principal/interest.

**Built (2026-12-05):** interest accrues daily at the rate compounded semi-annually (as
Canadian fixed-rate mortgages do) over the days since the last payment; checked against a
real lender's figures, this reproduces every payment to the cent. Each payment's principal is a
balance adjustment on the loan account (source 'loan'); the lender's balance can be
entered any time (corrections recompute later payments); setting up replaces earlier
balance adjustments after the starting date (YNAB's reconciliations). An extra payment
marked as a transfer to the loan lowers the balance the next interest is worked out on.

### D6. Getting transactions in: file import first, SimpleFIN later

- **Version 1:** CSV and OFX/QFX file import. Each bank gets an import profile (column
  mapping, date format, sign convention), so any bank can be added without code changes.
  Tanuki removes duplicates, fills payee and category from history, and applies D2 and D4.
- **SimpleFIN Bridge sync** through the same import step: decided 2026-12-07, see
  "SimpleFIN sync" below.
- The main screen is a **review inbox**: confirm pre-filled transactions, fix the rest.

**Review inbox** (decided 2026-11-18):

- The inbox is the home page. Several downloads can be dropped at once; each file is matched
  to an account by the account number inside it, asked once for a new one, then remembered.
- New transactions **count immediately** toward balances and the budget, as in YNAB.
  Approving only confirms payee and category, so balances always match the bank.
- After an import, each account's balance is compared with the bank's when the file has
  one (OFX does; some CSVs don't). Card balances may be signed either way.
- Suggestions come from history (including the YNAB import): a clean payee name and its
  usual category. Transfers are paired when both sides are found. A payment onto a split
  account from outside your accounts is the partner's payment (D3).
- A bank row with the same amount as an existing transaction from elsewhere (the YNAB
  history, or typed in by hand) within 3 days is linked to it, not added. Same amount
  within 10 days, or the same rows downloaded in another format, is flagged as a possible
  duplicate for a person to decide.
- Payee names are learned: from the YNAB rows that bank rows link to, and from every name
  you approve. A recurring charge (same payee, same amount) is confident when its past
  charges agree; otherwise 80% of the payee's last 10 must share a category.
- **Approve all ready** approves only confident rows: payees categorised the same way
  before, paired transfers and partner payments. New payees and possible duplicates wait
  for a person.
- On a split account the share chip is also the control: 50/50 (the account's default),
  all mine, all theirs, or custom.
- A purchase can be split over several categories (added 2026-11-19). The parts must add
  up to your part of it (on a split account, after the partner's share). Changing the
  share later keeps the parts in proportion.
- Some banks give the same transactions new IDs in every download. A row with an
  unknown ID is taken as an earlier one renumbered when that has the same amount, a date
  within 3 days, and an ID the new file no longer lists (found 2026-11-21).
- Any row can be marked as a **transfer to or from another account**. If that account
  already has the other side it's joined; otherwise Tanuki adds it there, and that
  account's next download links to it. Into a tracking account (a loan) the transfer is
  spending and keeps a category. "Not a transfer" undoes it, including automatic pairings.
- Categories are picked from a searchable list (type any part of the category or group).
- A download can also be dropped on an account's page: it goes into that account and the
  account number is remembered. A file whose number Tanuki knows as a different account
  is refused, so a wrong drop can't import into the wrong place.
- If a change doesn't reach Tanuki (the connection dropped, or the server hit an error),
  the page says so and stays as it was, instead of showing an error page.
- **Account pages work like the Inbox** (2026-11-29): every transaction
  has the same controls (payee, category or split, share chip, transfer, duplicate). New
  ones can be approved there; approved ones can still be changed.
- **Transfers learned from history** (2026-11-29): a new row whose bank description has
  meant a transfer to one particular account at least 80% of the last 10 times becomes
  one, joined to the other side if it's there (even already approved), or with that side
  added for its download to link to. Approving one side of a transfer approves the other.
- The category list opens upward when there isn't room below it.
- The sidebar lists budget accounts in two groups, **Cash** and **Credit cards**, then
  Tracking.

**Verified formats (2026-11-18):** OFX/QFX/QBO from RBC and CIBC; CSV from RBC, CIBC
(no header row) and Wealthsimple chequing and credit card. Banks disagree on the sign of a
card balance owed.

### D6a. Undo and redo (2026-11-29)

- Every change made in the app is one step: approving, categories, assigning, moving
  money, targets, statements, a bank download, and so on. Undo and Redo sit at the top of
  the sidebar (also Ctrl+Z and Ctrl+Shift+Z outside text boxes) and say what they'll do,
  e.g. "Undo: Approve Costco −$45.00".
- The last 100 steps are kept in the database, so reloading or closing the page doesn't
  lose them. A new change after an undo drops what could have been redone.
- Changes made outside the app (imports run by Claude, data fixes) aren't steps.

### D7. Hosting: one self-hosted container

Runs as one container, used from a laptop or phone browser. Meant for a private network
(LAN or VPN), with a simple login.

### D8. Budgeting rules: YNAB's method, simplified

- **Kept:** assign only money you have (Ready to Assign), category balances roll over, card
  payment categories fund themselves when you spend on a card (on a split account, only your
  share moves), and simple targets ("$X per month", "$X by a date").
- **Simplified:** overspending turns a category red and carries the negative forward until
  covered. One rule for both cash and credit.
- **Not in version 1:** Age of Money, detailed goal types, loan planner, most reports
  (spending by category over time is kept).

**Budget screen** (decided 2026-11-19):

- One month at a time: Ready to Assign at the top, then each group's categories with
  Assigned, Activity and Available. Assigning is typing in Assigned.
- Money can also be moved by clicking an Available amount: "Move $X to/from…" with the
  searchable category list. Covering overspending is the same move.
- **Budget start month:** Tanuki calculates its own budget from a chosen month, starting
  from the source budget's category balances on the first of that month; earlier months
  stay as imported history. Months after it keep any assignments already made there.
- Targets ("$X a month", "$X by a date") are set per category on the budget screen, and
  shown as a progress bar with one line of text. One button fills Assigned to meet them.
- Categories are managed on the budget screen: click a category or group name to rename,
  move it to another group, reorder, hide, or set a target. Hidden ones are listed under
  the table to show again; a hidden category still holding money stays visible. Only a
  category never used anywhere (including the imported history) can be deleted.
- Targets (extended 2026-11-21 on request, beyond the two first planned):
  - **Weekly, every 2 weeks, monthly:** the month asks for the amount once per date that
    falls in it (4 or 5 Fridays; 2 or 3 fortnightly dates), counting the real calendar.
    "Set aside another" assigns that each month; "Refill up to" only tops up, counting
    last month's leftover.
  - **Yearly** ("$X every July") and **by a month** ("$X by July 2027"): what's still
    missing is spread evenly over the months left, this one included; yearly then starts
    again for the next year.
  - Monthly and yearly targets keep the **day** a bill is due, and "by a date" a full date
    (2026-11-21). The day doesn't change the amounts (as in YNAB); it's shown, and an
    unfunded target due within a week, or already past, this month says so.
  - Yearly and by-a-date targets count money already spent from the category since it
    was last due as funded (as in YNAB; a yearly tax bill needed this to match).
  - **Every few months** (2026-11-29, for a bill every 2 months): "$X
    every N months, next on a date". It saves up for each due date like a yearly target.
  - **More than needed** (2026-11-29): a category holding more than its target needs
    shows "$X more than needed" in blue (never yellow or red). Needed means what's still
    to be spent this month for a target that repeats within the month, or the full
    amount less what's been spent since it was last due for one that saves up. Money for
    next month counts as extra, since next month assigns its own. Months still to come
    don't show it. Auto-assign's **Overfunded** moves just the extra back to Ready to
    Assign, for the month or the ticked categories.
- **Side panel** (decided 2026-11-21, like YNAB): click a category for its balance
  breakdown (left over, assigned, cash and credit spending), target, auto-assign, note,
  and rename/move/reorder/hide/delete. Tick several categories to see their totals and
  auto-assign just those. Click a group to rename, reorder, hide it or add a category.
  With nothing chosen it shows the month: totals, assigned in future months, auto-assign
  for every visible spending category, and the month's note. On narrower screens it
  slides in over the list.
- **Auto-assign** (as in YNAB): underfunded, assigned/spent last month, average
  assigned/spent over the last 12 months (counting imported history), reset available,
  reset assigned.
- **Notes**: one per category (stays with it) and one per month.
- **A category's transactions** (2026-12-05): click its Activity amount to list
  that month's transactions under the row; the side panel shows the same list. The list
  always adds up to Activity: for a card payment category it shows card spending moving
  in and payments out; for a pot's category, your half of each bill from the pot.
- **Look** (2026-11-21): 10% larger text; a rounded month switcher; the list stops
  growing on very wide screens; clicking anywhere on a row chooses it; YNAB-style status
  colours (green funded, yellow short of its target, red overspent).
- **Icons**: categories and groups have an emoji icon, separate from the name, chosen
  from a themed, searchable picker or any pasted emoji (emojis at the start of imported
  names become the icon). Accounts can have an emoji, a coloured letter badge, or a small
  picture you upload (kept in the database, under 300 KB). Bank logos aren't shipped with
  the app (trademarks); you can upload your own.
- Ready to Assign at the start is the **cash** in budget accounts not already in a category.
  Card balances are left out, as in YNAB: a card's payment category covers what you owe,
  and any older card debt beyond it shows as an uncovered card payment category, not as
  less money to assign.

### D9. Migration: import the history, start fresh at cutover

- A YNAB export imports as history, converted to Tanuki's model: shared-card split pairs
  become single split transactions, the partner's tracking account goes away, and partner
  deposits into a pot become contributions.
- The budget starts at a **cutover date**, with category balances on that date as opening
  balances. Old monthly assignments are kept as history and not recalculated.
- **Partner balances start at cutover** from one number you confirm (P2). The import doesn't
  try to reconstruct them from history.
- Run Tanuki alongside YNAB for at least one statement cycle before switching.

### D10. Net worth page

- **Automatic snapshots** on a schedule (default: 1st and 15th).
- Balance-only accounts for investments and crypto; manual assets such as property value.
- **Account groups are user-defined** (e.g. Locked, Liquid, Cash), with totals per group.
- Snapshot history can be imported from a spreadsheet.

**Decided 2026-12-05 (before building):**

- **Live, not on a schedule.** The page shows net worth as of now. The chart works out
  past points (15th and last day of each month) from Tanuki's own history; no snapshots
  are stored. A spreadsheet's older snapshots can be imported for dates before Tanuki
  takes over.
- **Balance-only accounts** (investments) are updated whenever you like; between
  updates the last balance stands.
- **Credit cards count as debts, and what the partner owes counts as an asset** (D3).
- **Headline: everything** (accounts, locked retirement accounts, home equity, less
  debts), with an optional second total leaving an account out, and the home-equity share
  beside it.
- Groups are the household's own (e.g. Cash, Locked, Liquid, Home, Debts), renamable,
  accounts movable. A joint account counts in full.

**Built 2026-12-05:** `src/lib/server/networth.ts`, page `/net-worth`, migration 015.
Groups (name, order, optional share %) and each account's group live in the database and
are changed on the page ("Arrange groups"). An account can be left out of the second total,
whose name is a setting. "Update" on a balance-only account records a "Balance update"
adjustment, so the chart follows. Imported history sits in `net_worth_history` and is used
for chart dates up to its last date; later points are worked out live. The import and the
first arrangement are general scripts (`scripts/import-net-worth-history.ts`,
`scripts/arrange-net-worth.ts`) that read personal JSON config from `data/` (not committed).

**Linking old history (2026-12-07):** each imported line can be linked to an account
(`net_worth_history_links`, migration 024; "Older history" on the page). A linked line fills
in that account's own small chart before Tanuki's first record of it (a date the line left out
counts as $0). Tanuki suggests the open account whose balance on the line's last date was
the same (within $1), else one with the same name; nothing is linked until Save.

### D11. Home equity: household figure with your share beside it

Home equity is shown as the household total, with your share next to it. The share is a fixed
setting, not derived from contributions, to match D4's no-scorekeeping approach.

### D12. Tech stack

- **TypeScript** throughout, with **SvelteKit** for the app.
- **SQLite**, a single file.
- **Money stored as integer cents**, never floating point. One currency per install.
- One container.

### D13. How correctness is proven

- **Golden tests from real data.** Importing the owner's YNAB export must reproduce known
  balances exactly. The real data, and those tests, live in `data/` (never committed);
  `data/tests/*.test.ts` run with the others when present.
- **General tests with made-up data** cover every feature, so the app is tested for many
  setups (no partner, other split percentages, no pot).
- Every feature ships with a check the owner can do in the app, in plain English.

### D14. Backups: three copies

1. **Tanuki's nightly backup:** 30 daily plus monthly copies. The app shows when the last
   backup ran.
2. **The host's own backups** (e.g. a hypervisor's).
3. **An optional encrypted offsite copy** (e.g. restic to any SFTP or S3 target), encrypted
   before upload.

Data can be exported to CSV at any time, so nothing is locked in.

## Notes on YNAB's export

- Rows dated after the export are **scheduled transactions** and import as such.
- Some emoji in category names are **corrupted in YNAB's export** (invalid UTF-8). The importer
  repairs them; this is a YNAB bug, so the fix is general.
- Old data may mark some of a partner's halves with an ad-hoc payee instead of a transfer.
  Those payees are listed in the household's import config, not coded.

## Scheduled transactions (built 2026-12-06)

- Shown at the top of each account page (folding "Scheduled" box), like YNAB. Add, change,
  delete. Repeats: once, every week, 2 weeks, month, 2, 3 or 6 months, year.
- On its date it is entered in its account as pending and already approved (with its
  category; on a shared card, with the partner's share). Missed dates are caught up.
- The bank's download is matched to it instead of being added twice: same account, within
  7 days, exact amount, or the same payee within 25% (the bank's amount is kept).
- Brought over from YNAB without how often they repeat: they wait ("to check") until
  "Looks right" or Change. `scripts/tidy-schedules.ts` guesses the repeat from history.
- Not yet: scheduled transfers between accounts.

## Entering by hand and reconciling (built 2026-12-06)

- "Add transaction" on an account page: a row above the list (date, payee, category, memo,
  outflow, inflow, repeat). Approved, pending until the bank's download matches it. A
  repeat or a future date makes it a scheduled transaction. "Make it repeat…" in any
  transaction's details starts a schedule from it.
- Reconcile (under the balance): "Is the bank's balance $X?" (cleared only; cards ask what
  you owe). Yes locks the cleared transactions as reconciled; No takes the bank's balance
  and adds a "Reconciliation balance adjustment" for the difference (budget accounts: to
  Ready to Assign), then locks. Loans keep their own "Lender's balance".

## Insights (built 2026-12-06)

Sidebar "Insights" (was "Net worth"): tabs Spending, Trends, Income vs expense, Age of
money, Net worth (`/insights/...`; `/net-worth` redirects).

- Spending counts your part of each transaction in budget accounts (as the budget's
  Activity does); card payments, pots and Ready to Assign aren't spending. Income is what
  went to Ready to Assign (starting balances left out). `src/lib/server/insights.ts`.
- Each page has a period (this month, last 3/6/12 months, year to date, a calendar year,
  all time) kept in the address, compares with the period before, shows a few highlights,
  and clicking a slice, bar or table cell lists the transactions behind it.
- Age of money: each dollar spent comes from the oldest money in (first in, first out);
  the average over the last 10 purchases.
- Net worth chart: a line per group (tap the legend to hide one; remembered per device).
- Charts are drawn by Tanuki (no chart library). Series colours `--series-1..6` in
  `app.css`, checked for colour-blind separation in both themes. A month far above the
  rest (a home purchase) is drawn cut off with its amount, so the others stay readable.

**Design review (decided 2026-12-08):**

- One row of period buttons on every tab (`Segmented.svelte`): 1 month, 3 months, 6 months,
  YTD, 1 year, Calendar year, All, each tab showing the ones that fit. Spending, Trends and
  Income keep ‹ › to step back; Age of money has 3 months … 3 years, All; Net worth 1 month
  … All. On a phone the row scrolls sideways with a faded edge.
- Net worth: the account charts are the one list (group totals and "your share" on each
  group heading; "Update balance", "Updated …" and "Not in …" on the account's own tile;
  lines that aren't accounts, like what a partner owes, show an amount without a chart).
  "Arrange groups" and "Older history" sit at the bottom; the group boxes only show while
  arranging.
- Look ahead: the account summaries are one short table under the chart (in 90 days,
  lowest), which is also the legend; "Coming up" shows two weeks, then "Show N more".
- No big page titles on the tabs (the tab names the page). On a phone, an odd number of
  summary boxes puts the first across the whole row.

## Next ideas (decided 2026-12-06)

Picked from a list of ideas. Each is built and checked one at a time.

- **Health check.** Tanuki checks that everything adds up: your own cash equals Ready to
  Assign + Available + money assigned to later months; each card payment category holds
  your share of what the card owes (not more, not less); a pot's category matches Owed to
  the pot; activity matches its transactions; nothing dated in the future. **Shown only
  when something's off:** a banner on the budget page, explained in plain words, with a
  one-tap fix where a safe one exists (e.g. "Move $12.34 to Ready to Assign"), undoable.
  **Built 2026-12-06** (`budget/health.ts`): checked for the current month on each budget
  page load. Card categories that share a partner are checked together against the
  partner's balance, and skipped until that balance has started. Differences under $1 are
  rounding. A fix is worked out again when tapped, so a stale page can't move a wrong
  amount. "Leave it as it is" hides an issue until its amount changes.
- **Look ahead.** A new Insights tab: each cash account's balance for the next 90 days,
  from scheduled transactions and card payments due. Warns when any account would dip
  below **one level for all accounts** (set in Settings).
  **Built 2026-12-06** (`forecast.ts`, `/ahead`). Choices: card payments
  **learned from history** (paid in full on the usual day, the median of the last 3
  payments, from the account used last; your share on a split card; scheduled charges on
  the card go into its next payment; a card you schedule a payment for isn't estimated);
  **everyday unscheduled spending left out**; warning level **$1,000** by default. An
  account already below the level (a cash wallet) only warns if it would drop further.
  Accounts with only money going out scheduled get a note to add what comes in.
  To make this work, **scheduled transactions can be transfers** (migration 018,
  `transfer_account_id`): kept on the budget side, shown on both accounts, both sides
  entered and linked on the date, each matched to its download. A category only when one
  side is outside the budget. And **money coming in on a shared account is the partner's**
  (no category), as with downloads, so a partner's regular deposit into a pot can be
  scheduled.
- **Mortgage what-if** on the mortgage's page: extra on each payment, a lump sum on a
  date, a different rate at renewal, and a changed regular payment. Shows the new payoff
  date and interest saved against today's plan. Nothing is saved to the real mortgage.
  **Built 2026-12-06** (`src/lib/whatif.ts`, runs in the browser; loan maths shared in
  `src/lib/loanmath.ts`; `WhatIf.svelte` on a loan's page). Choices: at renewal
  the **bank resets the payment** so it's still paid off on the same date; **household
  figures only**; **a chart** of what's owed to payoff (today's plan dashed, what-if
  solid, renewal marked); **the lender's limits can be entered** (lump sums a year,
  payment increase %; migration 019, saved apart from the payment setup) and a what-if
  that goes over says so. A lump sum can repeat yearly. Extra on each payment counts
  towards the payment increase limit. Today's plan matches the loan page's payoff date.
- **Payee rules.** Tanuki already learns a category from your choices; a rule you pin
  ("Costco → Groceries", optionally matching bank text) **always wins** over what was
  learned. Made from a transaction's drop-down or in Settings.
  **Built 2026-12-06** (`inbox/rules.ts`, migration 020, page `/settings/rules`; "Always
  use a category for…" in a transaction's details). One rule per payee: a category, and
  optional bank text (any part, any case; the longest matching text wins). The
  choices: a matching download is **filled in and ready to approve** (not approved by
  itself); making a rule **offers to fill in the ones waiting in the Inbox** (a tick box,
  on by default); approved history isn't changed; a rule can **rename** the payee too.
  Typing a payee in by hand also picks the rule's category. Card payment and pot
  categories can't be used (they fill by themselves).
- **Search** across all transactions from the top of the sidebar: payee, memo, category,
  amount (`42.10`, `>500`), with a date range. A result opens the transaction in its
  account.
  **Built 2026-12-07:** the box at the top of the sidebar (`/` jumps to it) drops down the
  first 8 matches with how many were found and their total; Enter (or "See all") opens the
  Search page with a date range. Every account is searched, closed ones too. Every word
  must match (payee, bank text, memo or category name, any case); a number matches the
  amount of either sign or text containing it (`66` finds "Route 66"), `$42` only the
  amount, `>500` / `<20` compare. A result opens its account on the right page with the
  row highlighted (`/accounts/{id}?show={transaction}`).

## Subscription finder (decided 2026-12-07)

Spot charges that repeat, so price rises, forgotten subscriptions and yearly surprises get
noticed. Popular budget apps (Monarch, Copilot, Lunch Money) have one; Zerosum and Liquid
Budget don't. Choices:

- **Lists every repeating charge**, in two groups: **Subscriptions** and **Bills** (rent,
  insurance, bank fees, loan payments). Tanuki guesses the group (the same amount each time
  and under $100: a subscription; otherwise a bill); you can move one to the other group.
  Something found by mistake (parking, a shop visited a few times) gets **Not a
  subscription** and stays hidden. A **yearly total** of what's still active, your share
  on a split card.
- **Where:** a **Subscriptions** tab in Insights. Changes worth knowing also show as a
  short note in the Inbox, which goes away once seen.
- **Points out:**
  - **Price went up**: the latest charge is higher than the usual one (by at least 2% and
    $0.50), with old and new amounts.
  - **Stopped charging**: an expected charge is half an interval late or more. "Yes, I
    cancelled it" moves it to a Stopped list; it comes back if it charges again.
  - **New**: something that has just started repeating (a free trial turning paid).
  - **Yearly one coming up**: a yearly charge due in the next 30 days, with its amount.
- **Scheduled transactions:** each one not scheduled yet has **Schedule it** (one tap adds
  it to Scheduled with its payee, amount, category, account and repeat, so Look ahead counts
  it). Ones already scheduled are marked. Nothing is added without a tap.
- **How it finds them (to check against real data when building):** charges grouped by
  payee, transfers left out; repeating weekly, every 2 weeks, monthly, every 3 months or
  yearly (each gap within about 20% of the interval, most gaps regular); at least 3
  charges (2 for yearly); amounts within about 20% of each other (a bill that varies shows
  as "about"). Looked for over all history, so yearly ones are found.

**Built 2026-12-07** (`subscriptions.ts`, `/subscriptions`, migration 023). Tuned on
real data: amounts within 35% belong together (a $19.50 → $26.00 price rise still does;
parking and shop visits don't); two charges a year apart count as yearly only at the same
price (not a café visited twice); a payee the bank renamed is joined to the old one; only stops due in the last 90 days get a note, older ones go straight to Stopped;
something already scheduled isn't "new"; a bill "varies" only when its price changes again
and again, not after one rise. Notes show once: in the Inbox until "Got it", or until the
tab is opened.

**Changed 2026-12-07:** subscriptions only, no Bills. What Tanuki guesses is a bill
(rent, insurance, loans) waits in the folded "Not subscriptions" list with the ones you hid;
"Show again" makes it a subscription. No notes for bills. **"I cancelled it"** is on every
subscription, not only stopped ones (one can be cancelled before its charge is late).

## Subscriptions by hand (decided 2026-12-11)

For a subscription the finder can't see (only one or two charges so far, or irregular), or
one it got wrong. Choices:

- **Flag a transaction.** In a charge's details (Inbox and account pages) an ordinary
  charge offers **Mark as subscription**, with how often it repeats (every week, 2 weeks,
  month, 3 months, year; monthly to start). Nothing is flagged until you do it (opt-in).
- **What a flag means: that payee at that amount.** Charges from the payee within about
  35% of the flagged amount belong to it (so a price rise stays in), other purchases from
  the same shop don't. One flag per payee; flagging again changes it.
- **On the Subscriptions tab** it's listed like any other (yearly cost, next charge, the
  30-day strip, Schedule it, "I cancelled it"), with a small **Added by you** label. If the
  finder finds the same payee too, it's one entry and your frequency wins.
- **Both ways on the row:** a flagged charge shows "Subscription ✓" and **Unmark**; one the
  finder found shows "Subscription ✓" and **Not a subscription** (the existing hide choice).
  Unmark on a flagged one the finder also finds hides it, so Unmark always makes it go away;
  "Show again" on the tab brings it back. The tab's menu has Unmark for flagged ones.
- Each action is one undo step ("Mark as subscription", "Unmark subscription").
  Stored in `subscription_flags` (migration 027).

## SimpleFIN sync (decided 2026-12-07)

A household can link a **SimpleFIN Bridge** connection (its own subscription) so its banks'
transactions arrive without downloading files. File downloads keep working for any account,
including banks SimpleFIN doesn't cover.

- **Connecting:** paste SimpleFIN's one-time setup token in Settings. Tanuki claims it and
  keeps the access link encrypted in the household's database (D1). Reconnecting is pasting a
  new token. Tanuki only ever reads.
- **Linking accounts:** each SimpleFIN account is matched once to a Tanuki account (or left
  out), on the Settings page. Per account, what it brings:
  - **Transactions** for budget accounts (chequing, cards, lines of credit): new rows go
    through the same importer as a downloaded file (D6): no duplicates, payee and category
    suggestions, transfers paired, split shares and pot contributions filled in. The
    balance SimpleFIN reports is compared with Tanuki's, as a file's is.
  - **Balance only** for tracking accounts: a loan's balance is recorded as the lender's
    balance (D5; Tanuki still works out each payment itself); an investment's value updates
    its Net worth figure (D10) instead of pressing Update.
- **When:** once a day on its own, and a **Fetch now** button. Each fetch asks for the last
  14 days, inside SimpleFIN's limits (90 days at most, 45 recommended) and enough to catch
  rows a bank posts late. The first fetch for an account starts after its last downloaded
  row's date, less the same overlap.
- **Same transaction from two places:** a SimpleFIN row with the same amount as a row already
  imported from a file (or YNAB, typed in, scheduled), within 3 days, is that row: it's
  linked, not added, and remembered by SimpleFIN's ID from then on. A file downloaded
  later for a synced account links the same way. Card purchases use the date the bank
  posted them, as downloads do.
- **Bank wording differs** between SimpleFIN and downloads ("PREAUTHORIZED DEBIT GYM
  CO…" vs "GYM CO…"; a city added; text cut shorter). A description that
  contains one seen before, or is contained in one, as whole words, counts as the same
  for payee names and for transfers learned from history (checked on real data: most rows
  got the right payee before this; the rest were these patterns).
- **Problems are shown, not hidden:** a failed fetch, or SimpleFIN's own messages (a bank
  needing to be reconnected on their site), appear on the Settings page and the Inbox.
- **A bank that goes quiet** (added 2026-12-08): a bank connection on SimpleFIN Bridge can
  stop working without SimpleFIN saying so; the account stays listed but its balance date
  stops moving. A linked account whose latest news is more than 3 days old (a weekend is 3) is "quiet": the Inbox, the Bank connection page and Settings say which bank and since
  when, with a link to SimpleFIN Bridge, and the account's sidebar mark turns amber. Not
  shown while the whole connection is failing (that has its own note). Each fetch looks
  back to 14 days before the oldest linked account's last news, so a reconnected bank's
  missed days come in (90 days at most).
- **A bank listed again** (added 2026-12-08): reconnecting a bank on SimpleFIN Bridge can
  give its accounts new SimpleFIN IDs. Linking a new one to a Tanuki account that's already
  linked moves the link (the old one becomes Left out) instead of refusing. On the first
  fetch after any link, a row with an unknown ID and the same amount within 3 days as a
  SimpleFIN row this fetch no longer lists is that row under its new ID (as renumbered
  downloads are), so nothing comes in twice.

## Backups and the container (built 2026-12-08)

Step 8 (D7, D14).

**Tanuki's own backups** (`src/lib/server/backup.ts`):

- **Once a day**, a whole copy of the database in `data/backups/tanuki-YYYY-MM-DD.db`.
  The app's 15-minute timer (the same one that fetches from banks) makes it when there's
  no copy for today yet, so it runs just after midnight, or soon after the app starts.
- **Kept:** the newest 30 daily copies, plus the first copy of every month for good (a
  copy is about 1.3 MB, so years of monthly copies are small). Other files in the folder
  (the `tanuki-before-…` copies taken before hand-made changes) are never touched.
- **Before an update changes the database** (migrations, when a new version starts), a
  copy is taken first: `tanuki-before-update-<date>-<migration>.db`.
- Each copy is checked (it opens and passes SQLite's own check) before it takes its
  name, so a half-written file never looks like a good backup.
- **Settings → Backups** shows when the last copy was made and how many are kept, with
  "Back up now". The line turns red when there's been no copy for two days.
- **Restoring:** stop the app, put a copy in place of `data/tanuki.db` (and remove any
  `tanuki.db-wal` and `tanuki.db-shm` beside it), start the app.
- The folder can be moved with `TANUKI_BACKUP_DIR`. Copies hold the bank connection only
  in encrypted form; the key (`data/secret.key`) is not copied. The host's own backups
  cover the whole data folder, key included (D14 copy 2).

**The container** (`Dockerfile`, `compose.yaml`, `.env.example`):

- Two stages: build the app, then a small image with only the built app and what it
  needs to run (Node 24, Debian slim). It runs as a non-root user.
- Everything Tanuki keeps is in `/app/data`, a folder mounted from the host
  (`./data` beside `compose.yaml`). Updating means building a new image and restarting;
  the data folder isn't touched.
- `TZ` sets the household's time zone (when "today" starts, when the backup runs).
  Port 3000 inside, `TANUKI_PORT` outside.
- The database update files (migrations) are bundled into the built app, so it needs
  nothing beside it.
- A health check asks the app for the Settings page once a minute.

## Look and feel (decided 2026-12-08)

- **Themes:** "Same as this device" (Alucard by day, Dracula when the device is dark),
  plus light Alucard, Solarized Light and Catppuccin Latte, and dark Dracula, Everforest
  and Gruvbox. Each keeps its source palette but text colours are nudged to at least
  4.5:1 contrast.
- **Pinned while scrolling:** column names on the budget, account pages and Inbox; on an
  account page, its name and balance once the heading scrolls away.
- **Budget groups:** the group name is bigger and bolder than its categories, with space
  above and a thin line under it. A tinted band was tried and judged too strong.

## Spending pace, Month in review, Tags (decided 2026-12-08)

Three features taken from a comparison with Copilot Money. Decided one at a time with the
owner; built in this order, each checked in the app before the next.

### Spending pace

**Why:** to see at a glance whether **everyday spending** is on track this month.

- **What counts (owner's choice): groups marked "everyday"** in Settings (one tick per
  category group; none ticked means Spending pace is off and nothing shows). A category
  moved to another group follows its group. Considered and not chosen: ticking categories
  one by one (more to keep up), and guessing bills automatically (hard to tell why
  something was left in or out).
- **Main line (owner's choice): the budget.** What's assigned this month to the everyday
  groups' categories, spread evenly over the month's days: by day _d_ of an _n_-day month,
  assigned × _d_ / _n_. On track means spending no faster than that.
- **Faint second line (owner's choice): usual months**, what had been spent by each day of
  the month, averaged over the **last 3 full months** (builder's call: smooths one odd
  month, follows current habits). A day past a shorter month's end counts as that month's
  total.
- **Spending** is your part, counted as the budget's Activity counts it (outflows less
  refunds in those categories; on a split account your share only; pending included).
  Transfers, card payments and pot categories are never everyday spending.
- **Shows:** spent so far against the budget line on today's date: "$X ahead of pace" (spent
  more than the line) or "$X under pace", and "about $Y a day left" (assigned less spent,
  over the days left including today; "nothing left" when overspent).
- **Where (owner's choice):** one line at the top of the **budget page** for the month shown
  ("Everyday: $290 ahead of pace · about $97 a day left"), which opens a new **Pace** tab in
  Insights with the chart (both lines and spending day by day; ‹ › to earlier months, where
  the whole month is shown and the result is final). The budget line isn't shown for
  months still to come.
- Drawn by Tanuki like the other charts (no chart library). Builder's calls: exact layout,
  colours from the series tokens, how the Settings tick list looks.

**Built 2026-12-08:** `src/lib/server/pace.ts` (figures, setting `everyday_groups`),
`src/lib/pace.ts` (the wording), Settings → Budget → Everyday spending, `/insights/pace`
(`PaceChart.svelte`), the line on the budget page. A first month of history that starts
part way through isn't counted as usual; a hidden group stops counting (Settings doesn't
list it).

### Month in review

**Why:** at the end of a month, to know **where the money went** and **whether the budget
held**. Income and net worth are left out on purpose (Insights already covers them).

- **A Review tab in Insights**, one finished month at a time (‹ › to step; the current
  month isn't reviewed until it's over). Two parts:
  - **Did you stick to your budget?** Total spent against total assigned (spending
    categories only: card payments, pots and Ready to Assign left out), over or under; the
    everyday result (Spending pace's final figure, when everyday groups are set); and **each
    category that spent more than was assigned to it that month**, by how much, marked
    "went below zero" when it also ended the month overspent (carried into the next
    month). Builder's call: assigned means the month's Assigned as it stands (money moved
    in during the month counts), so the review of a past month doesn't change unless that
    month is edited.
  - **Where it went:** spending by group (a bar), the biggest categories, the biggest
    changes from the month before (by amount), and the largest single purchases (builder's
    call: 5 of each). Any of them opens its transactions, as on the other tabs.
  - Later, once Tags exist: the tags used that month with their totals.
- **A note in the Inbox (owner's choice)** from the 1st of the next month: "November in
  review is ready", linking to the tab. It goes away once the review is opened or
  dismissed, like the subscription notes (stored the same way, not an undo step).
- Your part only, as everywhere else. **Built on the budget's figures** (Assigned and
  Activity): totals agree with the budget page for the month. Spending without a category
  isn't in the budget, so it shows as its own line ("Not categorised yet: $X", with its
  transactions) when there is any, which also explains any gap to the Spending tab.

**Built 2026-12-08:** `src/lib/server/review.ts` (figures and the note, table `review_seen`),
`/review`, the note in the Inbox. The note clears when the review is on screen (not
when a link to it is only hovered) or with "Got it".

### Tags

**Why:** to see the total of things that cut across categories: **short-lived** ones (a
trip, a renovation) and **ongoing** ones (a side business such as an online shop).

- A tag is a name (and an optional colour, builder's call). A transaction can have **any
  number of tags**; a tag belongs to the whole transaction, not to one part of a split.
- **Tagging (owner's choice, three ways):**
  - **One at a time:** in a transaction's details, next to the memo: pick existing tags or
    type a new one.
  - **Many at once:** tick transactions on an account page or in Search results, then "Tag
    N transactions…" (and "Remove tag…"). One undo step.
  - **Automatically:** a payee rule can also add tags, so matching downloads arrive tagged
    (filled in like the rule's category, ready to approve).
  - **Not built: "trip mode"** (switching a tag on for some dates): it would also tag what
    happens at home on those dates, and the mistakes would be easy to miss.
- **Totals show money in and out** (a side business has both): **in** is every tagged
  transaction that brought money in (sales, income, refunds), **out** every one that took
  money out, **net** the two together, at your part (on a split account, without the
  partner's share). Builder's call: a refund counts as money in, so a trip's net is what it
  really cost. A transfer can carry a tag but doesn't count in the totals. Every account
  counts, budget or tracking, so a side business run through its own account still adds up.
- **Where tags show:** small chips on the transaction row (Inbox, account pages, Search);
  Search can find by tag; a **Tags tab in Insights** lists each tag with in, out, net,
  number of transactions and first–last dates, and opens its transactions; Month in review
  lists the month's tags.
- **Managing tags** (rename, merge into another, delete) on the Tags tab. Deleting a tag
  removes it from its transactions, not the transactions.
- Every tagging change is an undo step.

**Built 2026-12-08:** `src/lib/server/tags.ts` (tables `tags`, `transaction_tags`,
`payee_rule_tags`), chips and a tag box in a transaction's details, "Tag several…" on account
pages and tick boxes in Search (`TagBar.svelte`), tags on payee rules (Settings → Payee
rules), `#tag` in Search (spaces written as dashes: `#side-business`), the Tags tab in
Insights, and "Tags this month" in Month in review. Builder's calls: no tag colour; a rule
saved from a transaction's details keeps the rule's tags.

**How (builder's calls for all three):** worked out on the server from the transactions,
like the rest of Insights (`insights.ts` style); nothing pre-computed or stored except the
settings, the seen-notes and the tags themselves. New tables: tags and transaction–tag
links (a migration), and a tag list on payee rules. No new libraries.

## First-run guide (decided and built 2026-12-11)

Found in an audit before making the repo public: a new install has no way to add an
account. Accounts, people and categories are only ever created by the YNAB import script,
so a new user sees an empty Inbox, an empty sidebar and a "Start your budget" page that
talks about imported history. Decided with the owner, one question at a time:

- **Who it's for:** someone starting from scratch (no YNAB). Importing a YNAB export from
  inside the app is a later piece; today it is still the command-line script.
- **First setup on an empty database** (no accounts, no categories) creates: the person
  (you, named from the login), the Ready to Assign category, a **starter category list**
  the user can rename, hide or delete, and starts the budget **this month**
  automatically (no "Start your budget" screen for a new user). It is not an undo step. A
  database that already has accounts or categories is never touched.
- **Starter list (proposed, to be edited when read):** Bills: Rent or mortgage, Utilities,
  Phone and internet, Insurance. Everyday: Groceries, Dining out, Transport, Household,
  Health. Fun and goals: Subscriptions, Gifts, Travel, Emergency fund.
- **Setup screen wording:** "Everything you've entered so far stays as it is" only shows on
  an install that already has data; a new one says "Welcome to Tanuki".
- **A "Get started" checklist card** on the Inbox and Budget pages, four steps, each
  opening the real page and ticking itself off: add your accounts; look over your
  categories; give your money a job (assign Ready to Assign); bring in transactions (a bank
  file, or add by hand). "Hide for now", findable again in Settings; gone once all four are
  done. Nothing forces an order. Never shown on an install that already has history.
- **Add account** (also a permanent "+ Add account" in the sidebar, for everyone): name,
  type in plain words (Checking or savings; Credit card; Loan or mortgage; Investment or
  other, tracked only), and the balance today (a card's is the amount owed). It makes the
  account and an opening balance dated today, which becomes Ready to Assign; a card also gets
  its payment category. An undo step. A loan or mortgage then points to its own setup on its
  page.
- **Card debt on a new card** (seen 2026-12-11): the card's owed balance is not taken from
  Ready to Assign, so the budget's health banner says "Visa holds $300.00 less than what the
  card owes … Cover $300.00 from Ready to Assign" with a fix button. Kept as is: it is
  true and actionable.
- **Left out on purpose:** partners, split cards and shared pots (opt-in, offered later from
  an account's page, as a piece of their own); YNAB import in the app; the help page; other
  currencies and number formats (the app is still dollars with Canadian formatting).
- **Built:** `src/lib/server/firstrun.ts` (seeding), `addAccount` in `accounts.ts` and the
  page `/accounts/new`, `src/lib/server/guide.ts` with `GuideCard.svelte` (settings rows
  `guide`, `guide_hidden`, `guide_categories`; its buttons are `/settings?/hideGuide`,
  `showGuide`, `categoriesOk`, never undo steps). Found while building: the app needs
  `ORIGIN` set (an http address without it is refused as cross-site); `.env.example` now sets
  it and the server warns at start-up.
- **Proof:** tests for each account type (balances and Ready to Assign), a database with data
  left untouched, and the checklist ticking; then a walk-through on a fresh copy of the app,
  checked in a browser.

## Help page (decided and built 2026-12-11)

Part of getting ready to make the repo public. Decided with the owner, one question at a time:

- **One page, `/help`**, with a contents list that jumps to each section (plain page markup
  in `src/routes/help/+page.svelte`; no new library, same look as the app, fine on a phone).
- **Open without signing in**, and also before setup, so someone who forgot a password or
  hit the ORIGIN problem can still read it. It holds instructions only, no budget data.
  Linked from the sidebar footer (a "?" icon), the sign-in page ("the steps are in Help")
  and the setup page.
- **Topics (first version):** Using Tanuki: getting started, accounts, how the budget works,
  credit cards, the Inbox and bank files, adding by hand, undo. Running it: backups (and
  restoring one), your login (and a forgotten password), the address setting (ORIGIN),
  updating, SimpleFIN.
- **Left out for now:** tags, payee rules, search, scheduled transactions, reconciling,
  Insights, loans' details, partners and shared pots, screenshots (they come with the README).
- **Kept true:** every statement was checked against the code and the labels in the app when
  written; when a feature the page describes changes, change the page. A test checks that
  every contents link has its section and that the links from the sign-in and setup pages
  point at real sections.

## README, licence and screenshots (decided and built 2026-12-11)

Part of getting ready to make the repo public. Decided with the owner:

- **Licence: MIT**, copyright "antirobots" (the GitHub name), in `LICENSE`.
- **README tone: honest and plain.** It says Tanuki was built first for one household and
  written with Claude, and has a "What doesn't work yet" list (dollars only; CSV only for RBC,
  CIBC and Wealthsimple; one budget and one login; partner splits can't be set up in the app;
  YNAB import is a script). Keep that list true as features land.
- **Screenshots** in `docs/images/` come from a made-up household ("Alex": a chequing and
  savings account, a Visa, a retirement fund, a home loan, six months of invented spending),
  never real data. Retake them after a visible design change.
- **Quick start is Docker only**, with `ORIGIN` called out because forgetting it gives the 403.
- Security reports go through GitHub's private vulnerability reporting (the owner must turn
  it on in the repository's settings).

## Deferred to build time

Decided when each piece is built, with the screen in front of the owner:

- Category list cleanup after the import (hidden categories need review)
- Recurring bills and scheduled transactions: **built 2026-12-06** (see below)
- How balance-only accounts get updated
- Review inbox layout and keyboard flow
- First-run setup for a new user: **decided 2026-12-11**, see "First-run guide" below
- SimpleFIN coverage check: **done 2026-12-07**
- Whether partners ever get a read-only page

## Tentative build order

Each step ends with something the owner can check in the app.

1. **YNAB importer and golden tests.** Anchor balances reproduce exactly. ✅
2. **Accounts, transactions and the review inbox,** with bank file import.
3. **Budget:** Ready to Assign, categories, rollover, targets, card payment categories.
4. **Split accounts:** automatic splits, statements, partner balance.
5. **Shared pots:** planning share, Owed to the pot, top up / carry forward / release.
   ✅ (2026-11-29, D4)
6. **Mortgage** principal and interest.
7. **Net worth page,** with the spreadsheet history imported.
8. **Backups,** then deploy. ✅ (2026-12-08: backups, container, moved to its own server)
9. **Parallel run with YNAB,** then cutover before 2027-04-24.

## Pending on cards, and memos (2026-12-12)

- **A card's balance leaves pending out**, as the bank's does. The account page, the split
  card's "Card balance" and the sidebar show the posted balance; when something is pending,
  the account page shows **Pending** and **Total with pending** under it. "Your part" and
  the partner's part add up to the total. Budget, net worth and Look ahead still count
  pending. The sidebar's "matches the bank" mark accepts either figure for a card. Other
  accounts are unchanged.
- **Memos** can be added or changed in a row's details (Inbox and account pages). They
  save when you leave the box or press Enter.

## Pages under "More" (2026-12-12)

Insights had too many tabs. **Review** (`/review`), **Look ahead** (`/ahead`),
**Subscriptions** (`/subscriptions`) and **Tags** (`/tags`) are now in a **More** menu in the
sidebar, under Insights. It remembers whether it's open, and opens on one of its pages. The
old `/insights/...` addresses redirect.
