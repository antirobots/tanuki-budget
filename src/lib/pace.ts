/** What Spending pace says in a line (the budget page and the Pace tab). */
import { formatMoney } from './money.ts';
import type { Pace } from './server/pace.ts';

/** One line about everyday spending; null when there's no budget to compare with. */
export function paceText(p: Pace): string | null {
	if (p.budget === null || p.ahead === null) return null;
	if (p.budget === 0) return `Everyday: ${formatMoney(p.spent)} spent, nothing assigned`;
	if (p.final) {
		const diff = p.spent - p.budget;
		return `Everyday: spent ${formatMoney(p.spent)} of ${formatMoney(p.budget)} · ${formatMoney(Math.abs(diff))} ${diff > 0 ? 'over' : 'under'}`;
	}
	const pace =
		p.ahead === 0
			? 'right on pace'
			: `${formatMoney(Math.abs(p.ahead))} ${p.ahead > 0 ? 'ahead of' : 'under'} pace`;
	const left = p.perDayLeft ? `about ${formatMoney(p.perDayLeft)} a day left` : 'nothing left';
	return `Everyday: ${pace} · ${left}`;
}

/** Worth a warning colour: spending faster than planned by more than a dollar, or over. */
export function paceWarns(p: Pace): boolean {
	if (p.budget === null || p.ahead === null) return false;
	return p.final ? p.spent > p.budget : p.ahead > 100;
}
