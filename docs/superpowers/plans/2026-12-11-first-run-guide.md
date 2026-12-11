# First-run Guide Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person who installs Tanuki with no YNAB history can sign up, add their accounts, see a working budget with a starter category list, and be walked through four first steps by a "Get started" card. Nothing changes for an install that already has data.

**Architecture:** Three small server modules (`addAccount` in `accounts.ts`, new `firstrun.ts`, new `guide.ts`), one new page (`/accounts/new`), one card component, and changes to the setup page and sidebar. Everything a household owns stays in its own database (D1); the guide's state is two `settings` rows, no migration.

**Tech Stack:** SvelteKit (Svelte 5 runes), TypeScript, better-sqlite3, vitest.

**Spec:** `docs/DESIGN.md`, section "First-run guide (decided 2026-12-11)".

## Global Constraints

- Money in integer cents, parsed with `parseMoney`, shown with `formatMoney`.
- Every change a person makes (adding an account) is one undo step (automatic for page actions; label added to `ACTION_LABELS` in `undo.ts`). First-run seeding is not an undo step (it runs on `/setup`, before any household page, and `NOT_RECORDED`/no household means no step).
- **An install that already has accounts or categories is never changed**, and never shows the guide: the guide exists only where first-run seeding set `guide` in `settings`.
- No names, banks or amounts of a real household in code, tests or docs. Tests use a made-up household. No new libraries.
- Wording is plain English for a non-technical person: "Checking or savings", not "cash, on-budget".
- Only dollars and Canadian number formatting, as today (a listed non-goal).

## Review Focus

1. A fresh install ends up with exactly one Ready to Assign category, the starter groups, and `budget_start` = the current month; running seeding twice, or on a database with accounts or categories, changes nothing.
2. Adding a checking account with $1,000 makes Ready to Assign $1,000.00 this month, and the Insights income totals do **not** count the starting balance as income (check how `kind = 'opening'` is treated; YNAB's "Starting Balance" rows are `opening` too).
3. A credit card with $500 owed: balance −$500, **no** claim on Ready to Assign (card debt is the payment category's job), the card gets its payment category in a "Credit Card Payments" group. Look at what the budget health banner says for it and write down the wording in the DESIGN.md section; do not silence it without asking the owner.
4. A loan or mortgage is created with **no** opening balance (its balance is entered in the loan setup on its page, `setUpLoan`); asking for one here would count it twice.
5. Duplicate names are refused whatever the case (`accounts.name` is UNIQUE, case-sensitive in SQLite: compare ignoring case in code). Blank, over 60 characters, bad amounts all come back as a message, not an error page.
6. The guide never appears on `/setup`, `/signin`, or for a partner login, and "Hide for now" survives a reload and a restart.
7. Undo of "Add account" removes the account, its opening transaction and its payment category together.

---

### Task 1: Adding an account

**Files:** Modify `src/lib/server/accounts.ts`, create `src/lib/server/accounts.add.test.ts`.

**Produces:**

```ts
export type NewAccountType = 'checking' | 'card' | 'loan' | 'tracked';
export interface NewAccount {
	name: string;
	type: NewAccountType;
	balance: Cents;
	today: string;
}
/** Account type → what Tanuki stores. */
export const ACCOUNT_TYPES: Record<
	NewAccountType,
	{
		label: string;
		kind: AccountKind;
		onBudget: boolean;
		asksBalance: boolean;
		balanceLabel: string;
	}
>;
export function addAccount(db: DB, a: NewAccount): number; // returns the account id; AccountProblem on a fixable mistake
```

Mapping: checking → `cash`, on budget; card → `credit`, on budget (balance label "Amount you owe", typed positive, stored negative); loan → `loan`, **off** budget, no balance asked; tracked ("Investment or other, tracked only") → `investment`, off budget, balance as typed (can be negative for a debt).

Behaviour, all inside one `db.transaction`:

- [ ] Trim the name, collapse spaces, 1–60 characters, unique ignoring case → `AccountProblem`.
- [ ] Insert the account (`sort` after the last in its sidebar section, like `setAccountOrder` expects; check how `listAccounts` orders and put it last).
- [ ] If a balance other than 0 applies: insert one transaction `kind 'opening'`, payee `Starting Balance`, `cleared 'cleared'`, `source 'manual'`, `approved 1`, dated `today`. On-budget **checking**: also one `transaction_lines` row to the Ready to Assign category for the whole amount (as the reconcile adjustment does in `entry.ts`). On-budget **card** and off-budget accounts: no lines.
- [ ] A card also gets its payment category: find or create the group `Credit Card Payments` placed right after the group holding Ready to Assign (shift later groups' `sort` as `ensurePotCategories` in `pot.ts` does), then `INSERT INTO categories (group_id, name, kind, account_id, sort)` with `kind 'card_payment'` and the account's name.

**Tests (`accounts.add.test.ts`, made-up names):**

- [ ] Checking $1,000 on a database seeded by Task 2's helper: balance 100000; opening row dated today; Ready to Assign for this month is $1,000.00 (`monthBudget`).
- [ ] Card owing $500: balance −50000, Ready to Assign unchanged, one `card_payment` category pointing at the account, one `Credit Card Payments` group even after adding a second card.
- [ ] Loan: no transactions; kind `loan`, off budget.
- [ ] Tracked account with a balance: appears in net worth accounts, Ready to Assign unchanged.
- [ ] Zero balance: no opening row. Name problems: blank, 61 characters, "Joint" then "joint".
- [ ] Undo: run through `beginStep`/`endStep` and `undo`; the account, transaction and category are all gone, and redo brings them back.

### Task 2: First-run seeding

**Files:** Create `src/lib/server/firstrun.ts`, `src/lib/server/firstrun.test.ts`.

**Produces:**

```ts
export const STARTER_GROUPS: { name: string; categories: string[] }[]; // Bills, Everyday, Fun and goals (DESIGN.md list)
export function isFreshInstall(db: DB): boolean; // no accounts and no categories at all
export function seedFirstRun(db: DB, who: string, today: string): boolean; // false (and nothing changed) unless fresh
```

- [ ] `seedFirstRun`, in one transaction: the person (`people`: id `me`, name `who`, `is_self 1`); group `Inflow` (sort 0) holding category `Ready to Assign` (`kind 'ready_to_assign'`); the starter groups and categories in order; `startBudget(db, monthOf(today))` (works with no history: its history query is empty and Ready to Assign opens at 0); `settings`: `guide` = `on`.
- [ ] Check the YNAB import still builds the same rows (`isFreshInstall` is not used there; `writeImport` keeps its own empty-database check).

**Tests:**

- [ ] Fresh in-memory database: seeding returns true; one `ready_to_assign` category; 3 starter groups with the listed categories; `budgetStart` is this month; `monthBudget` works and every category shows $0.00; person `me` is self.
- [ ] Second call returns false and the row counts are identical.
- [ ] A database that already has an account (made with `addAccount` after seeding, or a bare insert) is not fresh; one with only a category is not fresh.

### Task 3: Setup page uses it

**Files:** Modify `src/routes/setup/+page.server.ts`, `src/routes/setup/+page.svelte`, `src/lib/components/AuthCard.svelte` only if its intro needs a slot.

`/setup` is open without a household, so use the household database directly: `householdDb(firstHouseholdFile())` (as `hooks.server.ts` does for backups).

- [ ] `load` returns `fresh: isFreshInstall(householdDb(firstHouseholdFile()))`.
- [ ] Page intro: fresh → "Welcome to Tanuki. First, a login for you. Then we'll set up your accounts."; not fresh → today's sentence ("Everything you've entered so far stays as it is.").
- [ ] `default` action: after `setUp(...)` and before `signIn`, call `seedFirstRun(householdDb(firstHouseholdFile()), name, todayIso())` (it does nothing on an install with data). A failure in seeding must not leave a login with no household set up: seed first, then `setUp`; if `setUp` then fails (bad email, weak password), the database has been seeded but still has no login, which is fine because seeding is idempotent and `/setup` stays open. Validate the form (`passwordProblem`, email) **before** seeding so nothing is written on a typo.
- [ ] After sign-in redirect to `/` (Inbox) as now; the guide card is there.

**Tests:** extend the auth/setup tests (or a new `setup.test.ts`) for: a bad password writes nothing; a good one seeds once and a second visit is closed as today.

### Task 4: Add account page and sidebar button

**Files:** Create `src/routes/accounts/new/+page.server.ts`, `src/routes/accounts/new/+page.svelte`; modify `src/routes/+layout.svelte` (sidebar), `src/lib/server/undo.ts` (label).

- [ ] `/accounts/new`: a plain form (works without JavaScript like the other pages): Name; "What kind of account?" as radio buttons using `ACCOUNT_TYPES` labels, with one line of help each ("Checking or savings: money you can spend or save", "Credit card", "Loan or mortgage: you'll enter its details next", "Investment or other: counted in net worth, not in your budget"); "Balance today" (label follows the type; hidden for a loan); an error line for `AccountProblem`.
- [ ] Action `default`: build the input, `addAccount`, then `redirect(303, '/accounts/<id>')` (a loan's page shows its own setup); keep what was typed on error (`fail(400, {…})`).
- [ ] `ACTION_LABELS`: the undo step's label comes from the page path + action name; check `actionLabel(path, action)` for how it treats a `default` action on `/accounts/new` and make it read "Add account".
- [ ] Sidebar: "+ Add account" link under the account sections (always shown); when there are no accounts at all, a short line above it: "No accounts yet." Keep the existing look (quiet link style, sentence case).
- [ ] The Inbox's empty text, "Download recent transactions from your banks…", gets a second sentence when there are no accounts: "Add an account first." with a link.

**Tests:** the module is covered in Task 1; here a server-load/action test for the form-to-input mapping (bad amount "abc" returns a message and keeps the typed name).

### Task 5: The Get started card

**Files:** Create `src/lib/server/guide.ts`, `src/lib/server/guide.test.ts`, `src/lib/components/GuideCard.svelte`; modify `src/routes/+page.server.ts`, `src/routes/+page.svelte`, `src/routes/budget/+page.server.ts`, `src/routes/budget/+page.svelte`, `src/routes/settings/+page.server.ts`, `src/routes/settings/+page.svelte`.

**Produces:**

```ts
export interface GuideStep {
	key: 'accounts' | 'categories' | 'assign' | 'transactions';
	title: string;
	href: string;
	done: boolean;
}
export interface GuideState {
	visible: boolean;
	steps: GuideStep[];
	allDone: boolean;
}
export function guideState(db: DB): GuideState | null; // null unless settings.guide = 'on'
export function hideGuide(db: DB, hidden: boolean): void; // settings.guide_hidden
export function categoriesLookRight(db: DB): void; // settings.guide_categories
```

- [ ] Steps and how each ticks: **accounts** = at least one open account; **categories** = the person pressed "Categories look right" (a button on the card for this step, which opens `/budget` first); **assign** = any `budget_assignments` row with amount ≠ 0; **transactions** = any transaction other than `opening`/`adjustment`.
- [ ] `visible` = `guide` is on, not hidden, and not all done. When all four are done the card shows once as "You're set up" with a Close button (`hideGuide`), then never again.
- [ ] Card on the Inbox and Budget pages, above the content; each step is a link to the real page (`/accounts/new`, `/budget`, `/budget`, `/` for the Inbox upload); "Hide for now" button. Settings gets a line "Get started guide: hidden / shown" with Show again.
- [ ] The guide's form actions (`hideGuide`, `showGuide`, `categoriesOk`) all live on `/settings` (already in `NOT_RECORDED`), posted from the card with `action="/settings?/hideGuide"` and so on. Guide switches must **not** be undo steps; check this in a test of `actionLabel`/the hook, or by looking at the undo list after pressing them.
- [ ] Never shown for a partner login (they can't reach those pages today) and never on `/setup`/`/signin` (the layout returns no data there).

**Tests:** `guideState` is null on a database without `guide`; on a seeded one with no accounts only step 1 is the next to do; ticks as accounts, assignments and a transaction appear; `hideGuide` hides and Show again restores; all done → `allDone`.

### Task 6: Empty-page wording for new users

**Files:** Modify `src/routes/budget/+page.svelte`, `src/routes/insights/*` empty states only where they say something wrong for a new user.

- [ ] Budget with no accounts: above the (all $0.00) groups, "Add an account to see money here to assign." with the link.
- [ ] Look through the other tabs on the fresh copy (Task 8) and fix any text that reads wrongly with no data (list what was changed in the commit message).
- [ ] The "Start your budget" card stays for an imported database that hasn't started.

### Task 7: Notes

- [ ] `docs/DESIGN.md`: mark "First-run guide" as built with the date; add the wording chosen for the card-debt health banner (Review Focus 3).
- [ ] `HANDOFF.md`: what's built, what's next (help page, README, licence).
- [ ] `README.md` untouched here (its own piece).

### Task 8: Proof

- [ ] `npm test`, `npx svelte-check`, `npx prettier --check` on the changed files all pass.
- [ ] Walk-through on a fresh copy (scratchpad, own `TANUKI_DB`, built app, never the live one): sign up → see the welcome wording and the card → add a checking account with $2,000 → Ready to Assign $2,000.00 → add a card owing $300 → no change to Ready to Assign → assign money → add a transaction by hand → card ticks off → hide and show it again → undo an added account. Check in a browser on a desktop and a phone-width window (screenshots kept in the scratchpad, not in git).
- [ ] Open a copy of the **live** database (copied, WAL/SHM files removed first, as the handoff says) with the new build: no guide card, no change to any balance, sidebar the same plus the new link.
- [ ] Commit only when the owner says; deploy only when asked (tar to apps, `docker compose up -d --build`, as the handoff describes).

## Order and size

Build Task 2 first (Task 1's tests start from a seeded database), then 1, 3, 4, 5, 6, 7, 8. Task 4's page is the first thing the owner can see and try; check in with them after it, before the card (Task 5).
