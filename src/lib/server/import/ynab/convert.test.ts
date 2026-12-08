import { describe, expect, it } from 'vitest';
import { leadingEmoji } from '../../db/steps.ts';
import { convertYnab, type ImportConfig } from './convert';
import type { RegisterRow } from './read';

// A made-up household, deliberately not a real one: partner "sam", other names and categories.
const config: ImportConfig = {
	exportDate: '2026-11-15',
	self: { id: 'me', name: 'Me' },
	partners: [{ id: 'sam', name: 'Sam' }],
	accounts: {
		Card: { kind: 'credit', onBudget: true, closed: false, role: 'split', partner: 'sam' },
		'Sam IOU': {
			kind: 'tracking',
			onBudget: false,
			closed: false,
			role: 'partner_ledger',
			partner: 'sam'
		},
		Joint: { kind: 'cash', onBudget: true, closed: false, role: 'pot', partner: 'sam' },
		Chequing: { kind: 'cash', onBudget: true, closed: false }
	}
};

const SHARED_GROUP = 'Shared';
const SHARED_CAT = 'Shared stuff';

let n = 0;
function row(p: Partial<RegisterRow> & Pick<RegisterRow, 'account' | 'amount'>): RegisterRow {
	return {
		index: n++,
		date: '2026-10-30',
		payee: '',
		group: '',
		category: '',
		memo: '',
		cleared: 'Cleared',
		...p
	};
}

describe('convertYnab', () => {
	it("turns YNAB's shared-card split pair into one split transaction", () => {
		const rows = [
			row({
				account: 'Card',
				payee: 'Pharmacy',
				group: 'Essentials',
				category: 'Health',
				memo: 'Split (1/2) ',
				amount: -112
			}),
			row({
				account: 'Card',
				payee: 'Transfer : Sam IOU',
				group: SHARED_GROUP,
				category: SHARED_CAT,
				memo: 'Split (2/2) ',
				amount: -111
			}),
			row({ account: 'Sam IOU', payee: 'Transfer : Card', amount: 111 })
		];
		const out = convertYnab(rows, [], config);
		expect(out.transactions).toHaveLength(1);
		const t = out.transactions[0];
		expect(t).toMatchObject({
			account: 'Card',
			payee: 'Pharmacy',
			amount: -223,
			partnerShare: -111,
			kind: 'regular'
		});
		expect(t.lines).toEqual([
			{ category: { group: 'Essentials', name: 'Health' }, amount: -112, memo: '' }
		]);
		expect(out.checks.ledgerMirrorTotal).toBe(out.checks.ledgerFromCardSide);
		expect(out.checks.rowsUsed).toBe(out.checks.rowsTotal);
	});

	it('records the partner paying the card as their payment, not income', () => {
		const rows = [
			row({ account: 'Card', payee: 'Transfer : Sam IOU', amount: 171974 }),
			row({ account: 'Sam IOU', payee: 'Transfer : Card', amount: -171974 })
		];
		const [t] = convertYnab(rows, [], config).transactions;
		expect(t).toMatchObject({
			kind: 'partner_payment',
			personId: 'sam',
			amount: 171974,
			lines: []
		});
	});

	it('splits charges YNAB never split, at the account percentage', () => {
		const cfg: ImportConfig = {
			...config,
			accounts: { ...config.accounts, Card: { ...config.accounts.Card, partnerSharePct: 60 } }
		};
		const rows = [
			row({ account: 'Card', payee: 'Hotel', group: 'Fun', category: 'Travel', amount: -10000 })
		];
		const [t] = convertYnab(rows, [], cfg).transactions;
		expect(t).toMatchObject({ amount: -10000, partnerShare: -6000 });
		expect(t.lines[0].amount).toBe(-4000);
	});

	it('keeps an uncategorised charge as your part with no category yet', () => {
		const rows = [row({ account: 'Card', payee: 'Shop', group: '', category: '', amount: -4611 })];
		const [t] = convertYnab(rows, [], config).transactions;
		expect(t).toMatchObject({ amount: -4611, partnerShare: -2305 });
		expect(t.lines).toEqual([{ category: null, amount: -2306, memo: '' }]);
	});

	it('honours extra partner-half markers from the config (old mistakes in the data)', () => {
		const cfg: ImportConfig = { ...config, ynab: { partnerHalfPayees: ['oops'] } };
		const rows = [
			row({
				account: 'Card',
				payee: 'Grocer',
				group: 'Essentials',
				category: 'Groceries',
				memo: 'Split (1/2) ',
				amount: -2809
			}),
			row({
				account: 'Card',
				payee: 'oops',
				group: 'Essentials',
				category: 'Groceries',
				memo: 'Split (2/2) ',
				amount: -2808
			})
		];
		const [t] = convertYnab(rows, [], cfg).transactions;
		expect(t.partnerShare).toBe(-2808);
		expect(t.lines).toHaveLength(1);
	});

	it('leaves ordinary splits on non-shared accounts alone', () => {
		const rows = [
			row({
				account: 'Chequing',
				payee: 'Contractor',
				group: 'Home',
				category: 'Painting',
				memo: 'Split (1/2) ',
				amount: -340000
			}),
			row({
				account: 'Chequing',
				payee: 'Contractor',
				group: 'Home',
				category: 'Labour',
				memo: 'Split (2/2) ',
				amount: -515750
			})
		];
		const [t] = convertYnab(rows, [], config).transactions;
		expect(t.partnerShare).toBe(0);
		expect(t.lines.map((l) => l.amount)).toEqual([-340000, -515750]);
	});

	it("treats the partner's deposits into a pot as contributions, not your income", () => {
		const rows = [
			row({
				account: 'Joint',
				payee: 'Deposit',
				group: 'Inflow',
				category: 'Ready to Assign',
				amount: 100000
			})
		];
		const [t] = convertYnab(rows, [], config).transactions;
		expect(t).toMatchObject({ kind: 'partner_contribution', personId: 'sam', lines: [] });
	});

	it('pairs both sides of a transfer', () => {
		const rows = [
			row({ account: 'Chequing', payee: 'Transfer : Joint', amount: -58420 }),
			row({ account: 'Joint', payee: 'Transfer : Chequing', amount: 58420 })
		];
		const [a, b] = convertYnab(rows, [], config).transactions;
		expect(a.kind).toBe('transfer');
		expect(a.peerRef).toBe(b.ref);
		expect(b.peerRef).toBe(a.ref);
	});

	it('keeps future-dated rows as scheduled, not history', () => {
		const rows = [
			row({
				account: 'Card',
				date: '2027-03-03',
				payee: 'Membership',
				group: 'G',
				category: 'Fees',
				memo: 'Split (1/2) ',
				amount: -3250
			}),
			row({
				account: 'Card',
				date: '2027-03-03',
				payee: 'Transfer : Sam IOU',
				group: SHARED_GROUP,
				category: SHARED_CAT,
				memo: 'Split (2/2) ',
				amount: -3250
			}),
			row({ account: 'Sam IOU', date: '2027-03-03', payee: 'Transfer : Card', amount: 3250 })
		];
		const out = convertYnab(rows, [], config);
		expect(out.transactions).toHaveLength(0);
		expect(out.scheduled).toEqual([
			expect.objectContaining({ payee: 'Membership', amount: -6500, partnerShare: -3250 })
		]);
	});

	it('works for a household with no partner at all', () => {
		const solo: ImportConfig = {
			exportDate: '2026-11-15',
			self: { id: 'me', name: 'Me' },
			accounts: { Chequing: { kind: 'cash', onBudget: true, closed: false } }
		};
		const out = convertYnab(
			[row({ account: 'Chequing', payee: 'Cafe', group: 'Fun', category: 'Coffee', amount: -450 })],
			[],
			solo
		);
		expect(out.people).toEqual([{ id: 'me', name: 'Me', isSelf: true }]);
		expect(out.transactions[0]).toMatchObject({ partnerShare: 0, kind: 'regular' });
	});

	it('repairs category names with damaged emoji', () => {
		const rows = [
			row({
				account: 'Chequing',
				payee: 'A',
				group: '🧺 Essentials',
				category: 'Food',
				amount: -100
			}),
			row({
				account: 'Chequing',
				payee: 'B',
				group: '�� Essentials',
				category: 'Food',
				amount: -100
			})
		];
		const out = convertYnab(rows, [], config);
		expect(out.transactions[1].lines[0].category?.group).toBe('🧺 Essentials');
	});

	it('refuses an account missing from the config, or a shared account without a partner', () => {
		expect(() => convertYnab([row({ account: 'Mystery', amount: 1 })], [], config)).toThrow(
			/Mystery/
		);
		const bad: ImportConfig = {
			...config,
			accounts: { Card: { kind: 'credit', onBudget: true, closed: false, role: 'split' } }
		};
		expect(() => convertYnab([row({ account: 'Card', amount: 1 })], [], bad)).toThrow(/partner/);
	});
});

describe('icons from names', () => {
	it('takes a leading emoji off a name, whole', () => {
		expect(leadingEmoji('🛒 Groceries')).toEqual({ icon: '🛒', name: 'Groceries' });
		expect(leadingEmoji('⛽️ Gas')).toEqual({ icon: '⛽️', name: 'Gas' });
		expect(leadingEmoji('💆‍♂️ Health & Personal Care')).toEqual({
			icon: '💆‍♂️',
			name: 'Health & Personal Care'
		});
		expect(leadingEmoji('🍿Entertainment, Recreation')).toEqual({
			icon: '🍿',
			name: 'Entertainment, Recreation'
		});
		expect(leadingEmoji('Mortgage')).toBeNull();
		expect(leadingEmoji('7-Eleven')).toBeNull();
		expect(leadingEmoji('🛒')).toBeNull(); // nothing would be left of the name
	});
});
