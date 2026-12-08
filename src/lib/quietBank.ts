/** What Tanuki says about a bank that has gone quiet (see server/simplefin/quiet.ts). */
import { shortDate } from './format.ts';
import type { QuietBank } from './server/simplefin/quiet.ts';

export const BRIDGE_URL = 'https://beta-bridge.simplefin.org';

export function quietText(b: QuietBank, today: string): string {
	const names = b.accounts.map((a) => a.name).join(', ');
	return `${b.org} hasn't sent anything new since ${shortDate(b.since, today)} (${names}). It probably needs reconnecting on SimpleFIN Bridge; once it's working again, Tanuki catches up on the missed days by itself.`;
}
