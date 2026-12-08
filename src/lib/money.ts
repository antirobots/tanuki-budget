/**
 * Money is always integer cents. Never use floating point for amounts.
 * Sign convention: positive = money into the account, negative = money out.
 */
export type Cents = number;

/** Parse "$1,234.56", "-$12.00", "$-12.00" or "12.5" into cents. Empty string → 0. */
export function parseMoney(text: string): Cents {
	let s = text.trim();
	if (s === '') return 0;
	let negative = false;
	if (s.startsWith('-')) {
		negative = true;
		s = s.slice(1);
	}
	s = s.replace('$', '');
	if (s.startsWith('-')) {
		negative = !negative;
		s = s.slice(1);
	}
	s = s.replaceAll(',', '');
	if (!/^\d+(\.\d{0,2})?$/.test(s)) throw new Error(`Not a money amount: "${text}"`);
	const [whole, frac = ''] = s.split('.');
	const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
	return negative ? -cents : cents;
}

/**
 * Whether a balance should be shown in red. Red means something is wrong, so a card or
 * loan that's owed money (its normal state) isn't red; an account that should hold money
 * (chequing, cash, savings, investments) is red when it's below zero.
 */
export function balanceAlarm(balance: Cents, kind: string): boolean {
	return balance < 0 && kind !== 'credit' && kind !== 'loan';
}

export function formatMoney(cents: Cents): string {
	const sign = cents < 0 ? '-' : '';
	const abs = Math.abs(cents);
	const whole = Math.floor(abs / 100).toLocaleString('en-CA');
	return `${sign}$${whole}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * Split an amount between you and a partner (DESIGN.md D2). `partnerPct` is the partner's
 * percentage (0–100). Leftover cents go to you by default: a $2.23 charge at 50% is
 * $1.12 you, $1.11 partner.
 */
export function splitShare(
	amount: Cents,
	partnerPct = 50,
	oddCentTo: 'self' | 'partner' = 'self'
): { self: Cents; partner: Cents } {
	if (partnerPct < 0 || partnerPct > 100) throw new Error(`Bad share percentage: ${partnerPct}`);
	const sign = amount < 0 ? -1 : 1;
	const exact = (Math.abs(amount) * partnerPct) / 100;
	const partner = oddCentTo === 'self' ? Math.floor(exact) : Math.ceil(exact);
	// `+ 0` turns -0 into 0, so a zero share never becomes "negative zero".
	return { self: sign * (Math.abs(amount) - partner) + 0, partner: sign * partner + 0 };
}
