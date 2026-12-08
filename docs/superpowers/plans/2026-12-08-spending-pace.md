# Spending pace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show whether everyday spending is on track this month: a line at the top of the budget page and a Pace tab in Insights with the chart.

**Architecture:** One server module (`src/lib/server/pace.ts`) works the figures out from transactions and budget assignments on each page load, like the rest of Insights; nothing is stored except which groups are "everyday" (a `settings` row). The budget page and a new Insights tab read it; the chart is drawn by Tanuki in SVG like the other tabs.

**Tech Stack:** TypeScript, SvelteKit (Svelte 5 runes), better-sqlite3, vitest. No new libraries.

**Spec:** `docs/DESIGN.md`, section "Spending pace, Month in review, Tags (decided 2026-12-08)" → "Spending pace".

## Global Constraints

- Money is integer cents (`Cents`); shown with `formatMoney`.
- Spending is your part, as the budget's Activity counts it: `transaction_lines.amount` in budget accounts (`accounts.on_budget = 1`), regular categories only (`categories.kind = 'regular'`), pending included, refunds reduce it. Spent is shown positive.
- Everyday = categories (hidden ones included) whose group id is in the `everyday_groups` setting. None set → the feature is off: nothing on the budget page, and the Pace tab says how to turn it on.
- Budget line: assigned this month to those categories, × _d_ / _n_ (day _d_ of an _n_-day month), rounded to the cent.
- Usual line: average of the last 3 full months before the month shown, cumulative by day; a day past a shorter month's end counts as that month's total. Only months on or after the first transaction count; none → no usual line.
- "a day left" = (assigned − spent) ÷ (days left including today), rounded; "nothing left" when spent ≥ assigned. Only for the current month.
- Months still to come: nothing (no line, no chart).
- Changing the everyday groups is a setting, not an undo step (as the other Settings).
- No household names or amounts in code or tests (DESIGN.md P1): tests use a made-up household.
- Copy (exact): budget page current month `Everyday: {X} ahead of pace · about {Y} a day left` / `Everyday: {X} under pace · about {Y} a day left` / `Everyday: right on pace · about {Y} a day left`; with nothing left: `· nothing left`. Past month: `Everyday: spent {S} of {B} · {X} over` / `· {X} under`. Nothing assigned: `Everyday: {S} spent, nothing assigned`.

## Review Focus

1. **A month where refunds outweigh spending so far** (spent negative): the chart's axis must include the value below zero, and the text must read "under pace" rather than show a minus sign in an odd place. Test in Task 1.
2. **Nothing assigned to everyday categories this month** (budget 0): no division by zero, the "nothing assigned" wording is used. Test in Task 1.
3. **Last day of the month**: days left including today is 1, so "a day left" is everything left. Test in Task 1.
4. **A brand-new install with less than 3 months of history**: usual line averages only the months that have data, or is absent. Test in Task 1.
5. **An everyday group that was deleted, or a setting holding junk**: ignored, never an error page. Test in Task 1.

---

### Task 1: Pace figures and the everyday-groups setting

**Files:**

- Create: `src/lib/server/pace.ts`
- Test: `src/lib/server/pace.test.ts`

**Interfaces:**

- Produces:
  - `export const EVERYDAY_SETTING = 'everyday_groups'` (JSON array of group ids)
  - `export function everydayGroups(db: DB): number[]` — ids still existing; [] on missing or bad JSON
  - `export function setEverydayGroups(db: DB, ids: number[]): void` — stores only ids of existing groups; [] deletes the row
  - `export interface EverydayChoice { id: number; name: string; icon: string | null; everyday: boolean }`
  - `export function everydayChoices(db: DB): EverydayChoice[]` — visible groups (`hidden = 0`) with at least one `regular` category, in `sort` order
  - `export interface Pace { month: Month; days: number; through: number; budget: Cents | null; spentByDay: Cents[]; usualByDay: Cents[] | null; spent: Cents; budgetSoFar: Cents | null; ahead: Cents | null; perDayLeft: Cents | null; final: boolean }`
    - `through`: days counted (today's day of month for the current month; `days` for a past month)
    - `spentByDay[i]`: cumulative spent by the end of day i+1, length `through`
    - `usualByDay`: cumulative, length `days`
    - `budget`: null when the month is before `budget_start` (or no budget)
    - `budgetSoFar`: `Math.round(budget * through / days)`; `ahead`: `spent − budgetSoFar`
    - `perDayLeft`: current month only, `budget − spent ≤ 0` → 0, else `Math.round((budget − spent) / (days − through + 1))`; null for past months or no budget
    - `final`: true for a past month
  - `export function spendingPace(db: DB, month: Month, today: string): Pace | null` — null when no everyday groups, or `month` after today's month

- [ ] **Step 1: Write the failing tests** in `src/lib/server/pace.test.ts`

Fixture (`beforeEach`, `openDb(':memory:')`): people `('me','Me',1),('sam','Sam',0)`; accounts 1 `Chequing` cash on budget, 2 `Card` credit on budget `role 'split'`, partner `sam`, 50%; groups 1 `Bills` (sort 1), 2 `Everyday` (sort 2), 3 `Cards` (sort 3); categories 1 `Rent` (group 1), 2 `Groceries` (group 2), 3 `Dining` (group 2), 4 card_payment for account 2 (group 3); settings `budget_start = '2026-09'`; assignments 2026-12: cat 1 100000, cat 2 20000, cat 3 11000. Helper `spend(date, category, amount, account = 1, lineAmount = amount)` inserts a transaction and one line.

Spending: Sep 1 Groceries −3000; Oct 1 Groceries −6000; Oct 31 Dining −300; Nov 1 Groceries −9000; Dec 2 Groceries −5000; Dec 5 Dining −3000; Dec 6 Rent −100000; Dec 7 Groceries +1000 (refund).

```ts
it('is off until a group is marked everyday', () => {
	expect(spendingPace(db, '2026-12', '2026-12-08')).toBeNull();
});

describe('with an everyday group', () => {
	beforeEach(() => setEverydayGroups(db, [2]));

	it('counts everyday spending day by day against the budget so far', () => {
		const p = spendingPace(db, '2026-12', '2026-12-08')!;
		expect(p).toMatchObject({
			days: 31,
			through: 8,
			budget: 31000,
			spent: 7000,
			budgetSoFar: 8000,
			ahead: -1000,
			perDayLeft: 1000,
			final: false
		});
		expect(p.spentByDay).toEqual([0, 5000, 5000, 5000, 8000, 8000, 7000, 7000]);
	});

	it('averages the last 3 months for the usual line, a short month holding its total', () => {
		const u = spendingPace(db, '2026-12', '2026-12-08')!.usualByDay!;
		expect(u).toHaveLength(31);
		expect(u[0]).toBe(6000);
		expect(u[29]).toBe(6000);
		expect(u[30]).toBe(6100);
	});

	it('counts your part on a shared card', () => {
		spend('2026-12-03', 2, -4000, 2, -2000);
		expect(spendingPace(db, '2026-12', '2026-12-08')!.spent).toBe(9000);
	});

	it('gives a finished month its final result', () => {
		const p = spendingPace(db, '2026-11', '2026-12-08')!;
		expect(p).toMatchObject({ through: 30, spent: 9000, budget: 0, perDayLeft: null, final: true });
	});

	it('shows nothing for months to come, and no budget before the budget started', () => {
		expect(spendingPace(db, '2027-01', '2026-12-08')).toBeNull();
		expect(spendingPace(db, '2026-08', '2026-12-08')!.budget).toBeNull();
	});

	it('handles refunds ahead of spending, nothing assigned and the last day', () => {
		expect(spendingPace(db, '2026-12', '2026-12-01')!.spent).toBe(0);
		spend('2026-12-01', 3, 2500); // a refund on day 1
		expect(spendingPace(db, '2026-12', '2026-12-01')!.spentByDay).toEqual([-2500]);
		expect(spendingPace(db, '2026-12', '2026-12-31')!.perDayLeft).toBe(31000 - 4500);
		db.exec('DELETE FROM budget_assignments');
		expect(spendingPace(db, '2026-12', '2026-12-08')).toMatchObject({ budget: 0, perDayLeft: 0 });
	});

	it('uses only months that have history for the usual line', () => {
		db.exec(`DELETE FROM transactions WHERE date < '2026-11-01'`);
		expect(spendingPace(db, '2026-12', '2026-12-08')!.usualByDay![0]).toBe(9000);
		db.exec(`DELETE FROM transactions WHERE date < '2026-12-01'`);
		expect(spendingPace(db, '2026-12', '2026-12-08')!.usualByDay).toBeNull();
	});
});

describe('the everyday setting', () => {
	it('lists groups with spending categories and keeps only real ones', () => {
		setEverydayGroups(db, [2, 99]);
		expect(everydayGroups(db)).toEqual([2]);
		expect(everydayChoices(db).map((g) => [g.name, g.everyday])).toEqual([
			['Bills', false],
			['Everyday', true]
		]);
		db.prepare(`UPDATE settings SET value = 'nonsense' WHERE key = ?`).run(EVERYDAY_SETTING);
		expect(everydayGroups(db)).toEqual([]);
	});
});
```

(Usual check: Sep 3000, Oct 6000 by day 30 and 6300 on day 31, Nov 9000 → day 1 and day 30 average 6000, day 31 average (3000+6300+9000)/3 = 6100. With only Nov left → 9000. "Uses only months that have history": months before the first transaction's month are skipped.)

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lib/server/pace.test.ts`
Expected: FAIL, cannot find module `./pace.ts`.

- [ ] **Step 3: Implement `src/lib/server/pace.ts`** with the interfaces above. One SQL query per month for daily sums (`SELECT CAST(substr(t.date, 9, 2) AS INTEGER) AS day, -SUM(l.amount) …  GROUP BY day`) over everyday categories, using `json_each(?)` for the group ids; cumulate in TypeScript. Assigned from `budget_assignments` for those categories. `budget_start` via `budgetStart` from `budget/budget.ts`; month helpers `addMonths`, `monthOf` from there.

- [ ] **Step 4: Run them and see them pass**

Run: `npx vitest run src/lib/server/pace.test.ts`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/lib/server/pace.ts src/lib/server/pace.test.ts
git commit -m "Spending pace: everyday spending day by day against the budget"
```

### Task 2: Choosing everyday groups in Settings

**Files:**

- Modify: `src/routes/settings/+page.server.ts` (load `everyday: everydayChoices(db)`; action `everyday`)
- Modify: `src/routes/settings/+page.svelte` (a "Budget" group before "Banks and accounts")

**Interfaces:**

- Consumes: `everydayChoices`, `setEverydayGroups` (Task 1).
- Produces: form action `?/everyday` taking repeated `group` fields (group ids); returns `{ everydaySaved: true }`.

- [ ] **Step 1: Add the load field and action.** Ids read with `form.getAll('group').map(Number).filter(Number.isInteger)`.
- [ ] **Step 2: Add the section.** Heading "Budget"; row label "Everyday spending"; help text: "Spending pace compares these groups' spending with what you've assigned to them. Leave all unticked to turn it off."; one tick box per group (icon + name); a Save button; "Saved." on success, styled like the Low balance warning row.
- [ ] **Step 3: Check:** `npx svelte-check` reports 0 errors; on a dev server with a copy of the data, ticking two groups and saving keeps them ticked after reload.
- [ ] **Step 4: Commit** `git commit -m "Settings: choose which budget groups are everyday spending"`

### Task 3: The Pace tab in Insights

**Files:**

- Create: `src/routes/insights/pace/+page.server.ts`, `src/routes/insights/pace/+page.svelte`, `src/routes/insights/pace/PaceChart.svelte`
- Modify: `src/routes/insights/+layout.svelte` (add `['pace', 'Pace']` to `TABS` after `spending`; add `'pace'` to the slugs that don't carry `period`)

**Interfaces:**

- Consumes: `spendingPace`, `Pace` (Task 1); `today`, `firstMonth` from the layout data.
- Produces: page `/insights/pace?month=YYYY-MM` (default: today's month; clamped to `firstMonth`…today's month).

- [ ] **Step 1: Load.** `{ month, pace: spendingPace(db, month, today), prev, next }`; `prev` null at `firstMonth`, `next` null at today's month.
- [ ] **Step 2: Page.** No big title (DESIGN "Design review"). Month switcher ‹ month › like the budget page's. Summary line with the same copy as the budget page (Global Constraints); for a past month "final". When `pace` is null: "Spending pace is off. Choose your everyday groups in Settings." with a link to `/settings`.
- [ ] **Step 3: `PaceChart.svelte`** props `{ pace: Pace }`. SVG, width follows its container; x = days 1…`days`; y from `min(0, lowest value)` to the highest of budget, usual and spent (use `axis.ts` for ticks). Budget: straight line from (0,0) to (days, budget), `--series-1`, solid. Usual: `--text-muted`-ish faint line (opacity 0.5, dashed). Spent: thick line through `spentByDay`, `--accent`, ending in a dot on today. Point to a day → "Dec 5: spent $80.00 · budget $50.00 · usual $60.00". Legend under it: Spent, Budget, Usual months.
- [ ] **Step 4: Check:** `npx svelte-check` 0 errors; on a dev server with a copy of the data and everyday groups set, the tab shows this month, ‹ goes back, a month with refunds first draws below the zero line.
- [ ] **Step 5: Commit** `git commit -m "Insights: Pace tab"`

### Task 4: The line on the budget page

**Files:**

- Modify: `src/routes/budget/+page.server.ts` (load `pace: spendingPace(db, month, today)`)
- Create: `src/lib/pace.ts` (shared wording: `export function paceText(p: Pace): string | null` — the exact copy from Global Constraints; null when `p.budget` is null)
- Test: `src/lib/pace.test.ts`
- Modify: `src/routes/budget/+page.svelte` (below the header, above the health notices), `src/routes/insights/pace/+page.svelte` (use `paceText`)

**Interfaces:**

- Consumes: `Pace` (type only, from `#lib/server/pace.ts`), `formatMoney`.
- Produces: `paceText`.

- [ ] **Step 1: Failing tests for `paceText`** using `Pace` objects built in the test:
  - current, ahead 29000, perDayLeft 9700 → `Everyday: $290.00 ahead of pace · about $97.00 a day left`
  - current, ahead −1000, perDayLeft 1000 → `Everyday: $10.00 under pace · about $10.00 a day left`
  - current, ahead 0 → `Everyday: right on pace · about $10.00 a day left`
  - current, spent > budget (perDayLeft 0, ahead 500) → `Everyday: $5.00 ahead of pace · nothing left`
  - final, spent 331000, budget 320000 → `Everyday: spent $3,310.00 of $3,200.00 · $110.00 over`
  - budget 0, spent 4500 → `Everyday: $45.00 spent, nothing assigned`
  - budget null → null
- [ ] **Step 2: Run, see them fail:** `npx vitest run src/lib/pace.test.ts`
- [ ] **Step 3: Implement `paceText`**, then the budget page line: a quiet one-line link (`href="/insights/pace?month={month}"`), shown only when `paceText` gives text; amber text when ahead of pace by more than $1 or over, otherwise the quiet grey.
- [ ] **Step 4: Run** `npm test`, `npx svelte-check`, `npx prettier --check .` (only HANDOFF.md may warn). Expected: all pass.
- [ ] **Step 5: Commit** `git commit -m "Budget page: everyday spending pace line"`

### Task 5: Live, checked, written down

- [ ] **Step 1:** Deploy to the apps server (HANDOFF "To update the app"); `docker logs tanuki` shows `Listening`.
- [ ] **Step 2:** Owner checks in the app: Settings → Budget → tick the everyday groups; the budget page shows the line; clicking it opens Pace; last month (‹) shows a final result.
- [ ] **Step 3:** DESIGN.md: mark Spending pace "built 2026-12-…" with the files; HANDOFF.md: note it. Commit `git commit -m "Spending pace is live"` and push when the owner asks.
