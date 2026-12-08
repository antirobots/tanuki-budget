/**
 * Talking to a SimpleFIN server (https://www.simplefin.org/protocol.html). Read only:
 * claim a setup token for an access link, then fetch accounts and their transactions.
 * Nothing here knows about Tanuki's database; `toBankFile` turns an account into the same
 * shape a downloaded bank file has, so it goes through the same importer (DESIGN.md D6).
 */
import { parseMoney } from '../../money.ts';
import type { ParsedBankFile } from '../import/bank/types.ts';

export class SimplefinProblem extends Error {}

type Fetch = typeof fetch;

/** The server must be a public https address: a household's token is never allowed to make
 * Tanuki call something on its own network. */
function checkAddress(url: URL) {
	if (url.protocol !== 'https:')
		throw new SimplefinProblem("That link isn't a secure (https) address.");
	const host = url.hostname.toLowerCase();
	if (
		host === 'localhost' ||
		host.endsWith('.local') ||
		host.endsWith('.internal') ||
		/^[\d.]+$/.test(host) ||
		host.includes(':') ||
		!host.includes('.')
	)
		throw new SimplefinProblem("That link doesn't point at a SimpleFIN server.");
}

/** The claim address inside a setup token (a base64 URL). */
export function claimUrl(token: string): URL {
	const cleaned = token.trim().replace(/\s+/g, '');
	let url: URL;
	try {
		url = new URL(Buffer.from(cleaned, 'base64').toString('utf8').trim());
	} catch {
		throw new SimplefinProblem(
			"That doesn't look like a SimpleFIN setup token. Copy the whole token from SimpleFIN Bridge."
		);
	}
	checkAddress(url);
	return url;
}

/** Swap a setup token (usable once) for the access link Tanuki keeps. */
export async function claimToken(token: string, fetchFn: Fetch = fetch): Promise<string> {
	const url = claimUrl(token);
	let res: Response;
	try {
		res = await fetchFn(url, { method: 'POST', headers: { 'Content-Length': '0' } });
	} catch {
		throw new SimplefinProblem(
			"Couldn't reach SimpleFIN. Check the internet connection and try again."
		);
	}
	if (res.status === 403)
		throw new SimplefinProblem(
			'SimpleFIN says this token has already been used. Make a new one in SimpleFIN Bridge.'
		);
	if (!res.ok)
		throw new SimplefinProblem(`SimpleFIN didn't accept the token (error ${res.status}).`);
	const access = (await res.text()).trim();
	accessParts(access); // checks it
	return access;
}

/** The access link's address and its login, kept apart (fetch won't send a login in a URL). */
function accessParts(access: string): { base: string; auth: string } {
	let url: URL;
	try {
		url = new URL(access);
	} catch {
		throw new SimplefinProblem("SimpleFIN sent back something that isn't a link.");
	}
	checkAddress(url);
	if (!url.username) throw new SimplefinProblem('SimpleFIN sent back a link without a login.');
	const auth =
		'Basic ' +
		Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString(
			'base64'
		);
	url.username = '';
	url.password = '';
	return { base: url.toString().replace(/\/$/, ''), auth };
}

export interface SfTransaction {
	id: string;
	posted: number; // seconds since 1970
	amount: string; // decimal text, e.g. "-16.95"
	description: string;
	payee?: string;
	memo?: string;
	transacted_at?: number;
	pending?: boolean;
}

export interface SfAccount {
	id: string;
	org: { name?: string; domain?: string };
	name: string;
	currency: string;
	balance: string;
	'balance-date': number;
	transactions: SfTransaction[];
}

export interface SfResult {
	/** SimpleFIN's own messages, e.g. a bank that needs reconnecting on their site. */
	messages: string[];
	accounts: SfAccount[];
}

/** Accounts with their transactions posted from `start` (a Date) on, pending ones included. */
export async function fetchAccounts(
	access: string,
	start: Date,
	fetchFn: Fetch = fetch
): Promise<SfResult> {
	const { base, auth } = accessParts(access);
	const startDate = Math.floor(start.getTime() / 1000);
	let res: Response;
	try {
		res = await fetchFn(`${base}/accounts?pending=1&start-date=${startDate}`, {
			headers: { Authorization: auth }
		});
	} catch {
		throw new SimplefinProblem("Couldn't reach SimpleFIN. It'll try again later.");
	}
	if (res.status === 403)
		throw new SimplefinProblem(
			'SimpleFIN no longer accepts this connection. Make a new setup token in SimpleFIN Bridge and connect again.'
		);
	if (res.status === 402)
		throw new SimplefinProblem('SimpleFIN says the subscription needs paying.');
	if (!res.ok)
		throw new SimplefinProblem(
			`SimpleFIN had a problem (error ${res.status}). It'll try again later.`
		);
	let body: { errors?: unknown; accounts?: unknown };
	try {
		body = await res.json();
	} catch {
		throw new SimplefinProblem("SimpleFIN sent something Tanuki couldn't read.");
	}
	const messages = Array.isArray(body.errors) ? body.errors.map(String) : [];
	if (!Array.isArray(body.accounts))
		throw new SimplefinProblem("SimpleFIN didn't send any accounts.");
	const accounts = (body.accounts as SfAccount[]).filter(
		(a) => a && typeof a.id === 'string' && Array.isArray(a.transactions)
	);
	return { messages, accounts };
}

/** A date as YYYY-MM-DD where the household is (the server's time zone for now). */
export function dayOf(seconds: number, timeZone?: string): string {
	return new Date(seconds * 1000).toLocaleDateString('en-CA', { timeZone });
}

export function cents(text: string): number {
	return parseMoney(String(text));
}

/** One SimpleFIN account as a bank file, for the importer. Rows dated before `from` are
 * left out (they came into Tanuki another way before the account was linked). */
export function toBankFile(a: SfAccount, from: string | null, timeZone?: string): ParsedBankFile {
	return {
		format: 'simplefin',
		accountRef: `sfin:${a.id}`,
		rows: a.transactions
			.filter((t) => t && typeof t.id === 'string' && typeof t.posted === 'number')
			// SimpleFIN marks a pending row with posted = 0; use when it happened.
			.map((t) => ({ t, date: dayOf(t.posted || t.transacted_at || 0, timeZone) }))
			.filter(({ date }) => !from || date >= from)
			.map(({ t, date }) => ({
				date,
				amount: cents(t.amount),
				payee: (t.description || t.payee || '').trim(),
				memo: (t.memo ?? '').trim(),
				ref: `sfin:${t.id}`,
				pending: !!t.pending || !t.posted
			})),
		balance: {
			amount: cents(a.balance),
			asOf: dayOf(a['balance-date'], timeZone),
			signUncertain: false
		}
	};
}
