# Month in review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Review tab in Insights that shows, for one finished month, whether the budget held and where the money went, with a note in the Inbox from the 1st of the next month.

**Architecture:** One server module `src/lib/server/review.ts` builds the review from `monthBudget` (Assigned, Activity, Available), `spendingPace` (everyday result) and the Insights spending queries (uncategorised, largest purchases). The tab is `/insights/review?month=`; the Inbox note reads a small seen-table.

**Tech Stack:** SvelteKit 2 (Svelte 5 runes), TypeScript, better-sqlite3, vitest.

**Spec:** `docs/DESIGN.md`, section "Month in review" under "Spending pace, Month in review, Tags (decided 2026-12-08)".

## Global Constraints

- Amounts are integer cents; shown with `formatMoney`.
- Your part only (transaction lines already hold your part on split accounts).
- Built on the budget's figures: totals agree with the budget page's Assigned and Activity for that month.
- Spending categories only: `kind = 'regular'`. Card payments, pots and Ready to Assign are left out.
- No personal details in code, tests or docs: made-up names and amounts only.
- Settings and seen-notes are not undo steps.
- No new libraries; any bar is drawn with plain HTML/CSS like the other tabs.

## Review Focus

1. A month before the budget started, or the month still under way: no review (the tab clamps to the latest finished month; the note never shows).
2. A category with a refund larger than its spending (negative spent): never listed as over budget; counts as negative in totals.
3. Hidden categories with activity still count in the totals (the budget page counts them).
4. No previous month (first budget month): the "biggest changes" list is empty, not compared with zeros.
5. The note shows only for the month just finished, once; opening that review or "Got it" clears it.

---

### Task 1: The review figures

**Files:**
- Create: `src/lib/server/review.ts`
- Test: `src/lib/server/review.test.ts`

**Interfaces:**
- Consumes: `monthBudget(db, month, today)` and `addMonths`, `monthOf`, `budgetStart` from `budget/budget.ts`; `spendingPace(db, month, today)` from `pace.ts`; `spending(db, range)` and `transactionsFor(db, range, pick, limit)` from `insights.ts`.
- Produces:

```ts
export interface ReviewLine { key: string; name: string; amount: Cents } // key as Insights picks: 'c:12', 'g:3'
export interface OverLine extends ReviewLine { assigned: Cents; spent: Cents; belowZero: boolean } // amount = spent − assigned
export interface ChangeLine extends ReviewLine { before: Cents } // amount = now − before (signed)
export interface Review {
	month: Month;
	spent: Cents;            // −Σ activity, regular categories
	assigned: Cents;         // Σ assigned, regular categories
	everyday: { spent: Cents; budget: Cents } | null; // from spendingPace when final and budget !== null
	over: OverLine[];        // spent > assigned, biggest first
	groups: ReviewLine[];    // spent by group, biggest first, zero left out
	top: ReviewLine[];       // 5 biggest categories by spent (> 0)
	changes: ChangeLine[];   // 5 biggest |now − before| among categories, null previous month → []
	largest: Outflow[];      // 5 largest single purchases (transactionsFor 'all', by amount)
	uncategorised: Cents;    // spending() cells with categoryId null, summed
}
export function lastFinished(today: string): Month;            // monthOf(today) − 1
export function monthReview(db: DB, month: Month, today: string): Review | null;
```

- [ ] **Step 1: Write the failing tests** in `review.test.ts`, with a made-up household like `pace.test.ts` (Chequing on budget, a split card, groups Bills/Everyday/Cards, budget_start 2026-10, assignments for 2026-10 and 2026-11, spending in both, one uncategorised regular purchase, one refund):
  - `monthReview(db,'2026-12','2026-12-08')` is null (not over); `monthReview(db,'2026-09',…)` is null (before budget start).
  - For 2026-11: `spent` and `assigned` equal the sums of `monthBudget(db,'2026-11',…)` regular categories' `-activity` and `assigned` (compute in the test, also pin the literal values).
  - `over` lists exactly the category that spent more than assigned with `amount = spent − assigned`; `belowZero` true when its `available < 0`, false for one that overspent but had money carried in.
  - A category whose refund outweighs spending is not in `over` and not in `top`.
  - `groups`, `top` sorted biggest first; keys `g:<id>` / `c:<id>`.
  - `changes` compares to 2026-10 and is `[]` for 2026-10 (first budget month).
  - `largest` has at most 5, biggest first; `uncategorised` equals the uncategorised purchase.
  - `everyday` is null without everyday groups, `{spent, budget}` after `setEverydayGroups(db,[everydayId])`.
  - `lastFinished('2026-12-01')` is `'2026-11'`.

- [ ] **Step 2: Run** `npx vitest run src/lib/server/review.test.ts` — Expected: FAIL, module not found.

- [ ] **Step 3: Implement `review.ts`.** Null when `month >= monthOf(today)` or no budget start or `month < start`. Walk `monthBudget(...).groups[].categories[]` with `kind === 'regular'` (hidden included). Previous month's figures come from `monthBudget(db, addMonths(month,-1), today)` only when that month ≥ start.

- [ ] **Step 4: Run** the test file — Expected: PASS. Then `npx vitest run` — Expected: all pass.

- [ ] **Step 5: Commit** `git commit -m "Month in review: the figures"`.

### Task 2: The Review tab

**Files:**
- Create: `src/routes/insights/review/+page.server.ts`, `src/routes/insights/review/+page.svelte`
- Modify: `src/routes/insights/+layout.svelte` (tab `['review','Review']` after Pace)

**Interfaces:**
- Consumes: `monthReview`, `lastFinished` (Task 1); `pickOf`, `transactionsFor` (insights); `markReviewSeen` (Task 3 — add the call in Task 3).
- Produces: page data `{ month, review, prev, next, show, picked }`.

- [ ] **Step 1: Load.** `?month=` (same `MONTH` regex as Pace), default `lastFinished(today)`, clamped to `[max(firstMonth, budget start), lastFinished(today)]`; `prev`/`next` null at the ends; `?show=` through `pickOf` with range `{from: month, to: month}` into `picked`.
- [ ] **Step 2: Page.** Month nav like Pace (‹ name ›). Card "Did you stick to your budget?": "Spent $S of $A assigned · $X under/over"; everyday line via `paceText` of the final pace when set; the over list ("Groceries: $40.00 over" + " · went below zero" when `belowZero`). Card "Where it went": group bars (width ∝ share of the biggest), top categories, biggest changes ("+$120.00 vs October"), largest purchases (date, payee, amount), and "Not categorised yet: $X" when non-zero. Every group/category/uncategorised line links to `?month=…&show=<key>` and shows `TxnList` below, close link back to `?month=`. No finished month: "Your first review comes once a month is over."
- [ ] **Step 3: Check** `npx svelte-kit sync && npx svelte-check` — Expected: 0 errors. Run the dev server against a copy of the live data and open `/insights/review`: November's spent/assigned match the budget page's regular-category totals.
- [ ] **Step 4: Commit** `git commit -m "Insights: Review tab"`.

### Task 3: The Inbox note

**Files:**
- Create: `src/lib/server/db/migrations/025_review_seen.sql` (`review_seen(month TEXT PRIMARY KEY, seen_at TEXT NOT NULL)`)
- Modify: `src/lib/server/review.ts`, `review.test.ts`, `src/routes/+page.server.ts`, `src/routes/+page.svelte`, `src/routes/insights/review/+page.server.ts`

**Interfaces:**
- Produces: `reviewNote(db, today): { month: Month; text: string } | null` and `markReviewSeen(db, month, now = new Date())`.

- [ ] **Step 1: Failing tests:** `reviewNote(db,'2026-12-01')` is `{ month: '2026-11', text: 'November in review is ready' }` (text uses `monthName`); null after `markReviewSeen(db,'2026-11')`; null when `monthReview` for the last finished month is null; marking twice doesn't throw.
- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement**, then run — Expected: PASS.
- [ ] **Step 4: Wire it.** Inbox load returns `reviewNote`; the note sits with the subscription note (same `bank-note` style): text, link "Open the review" to `/insights/review?month=…`, and a "Got it" form posting `seenReview` with the month. Opening the tab on that month calls `markReviewSeen`.
- [ ] **Step 5: Check** svelte-check 0 errors, full suite green. **Commit** `git commit -m "Inbox: month in review note"`.

### Task 4: Live check and deploy

- [ ] On a copy of the live data, compare November's review totals with the budget page; note results in the ledger.
- [ ] Final whole-branch review (opus), fix pass, add "Built" note to `docs/DESIGN.md`, update `HANDOFF.md`, deploy to the apps server, and ask the owner to check it.
