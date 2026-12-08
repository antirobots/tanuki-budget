/**
 * OFX reader for .ofx / .qfx (Quicken) / .qbo (QuickBooks) downloads. All three are the
 * same format. Handles both the old SGML flavour (tags without closing tags) and XML.
 */
import { parseMoney } from '../../../money.ts';
import type { BankRow, ParsedBankFile } from './types.ts';

export function looksLikeOfx(text: string): boolean {
	return /^\s*(OFXHEADER|<\?xml)/.test(text) && /<OFX>/i.test(text);
}

/** Decode file bytes, honouring the CHARSET header that older OFX files use. */
export function decodeOfx(bytes: Uint8Array): string {
	const head = new TextDecoder('latin1').decode(bytes.slice(0, 400));
	const charset = /CHARSET:\s*(\S+)/.exec(head)?.[1];
	const encoding = charset === '1252' ? 'windows-1252' : 'utf-8';
	return new TextDecoder(encoding, { fatal: false }).decode(bytes);
}

/** Value of a leaf tag: text up to the next '<'. Works for SGML and XML. */
function tag(block: string, name: string): string | null {
	const m = new RegExp(`<${name}>([^<]*)`, 'i').exec(block);
	return m ? decodeEntities(m[1].trim()) : null;
}

function decodeEntities(s: string): string {
	return s
		.replaceAll('&lt;', '<')
		.replaceAll('&gt;', '>')
		.replaceAll('&quot;', '"')
		.replaceAll('&apos;', "'")
		.replaceAll('&amp;', '&');
}

/** '20261025120000[-5]' → '2026-10-25' */
function ofxDate(s: string): string {
	const m = /^(\d{4})(\d{2})(\d{2})/.exec(s);
	if (!m) throw new Error(`Unexpected OFX date: ${s}`);
	return `${m[1]}-${m[2]}-${m[3]}`;
}

/** Some banks wrap names in quotes, e.g. "ParkWhiz, Inc. Toronto". */
function unquote(s: string): string {
	return s.length > 1 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s;
}

/**
 * MEMO is often noise: the merchant's city repeated from NAME ("APPLE.COM/BILL TORONTO"
 * + "TORONTO ON") or a masked card number. Some banks pack several parts separated by
 * ';'. Keep only the parts that add something.
 */
function usefulMemo(name: string, memo: string): string {
	const upperName = name.toUpperCase();
	return memo
		.split(';')
		.map((part) => part.trim())
		.filter((part) => {
			if (!part || /^CC#|\*{4,}/.test(part)) return false;
			const place = part.replace(/\s+[A-Z]{2,3}$/, '').trim();
			return !(place && upperName.includes(place.toUpperCase()));
		})
		.join(' · ');
}

export function parseOfx(text: string): ParsedBankFile {
	const accountRef = tag(text, 'ACCTID');
	const rows: BankRow[] = [];
	for (const m of text.matchAll(
		/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi
	)) {
		const block = m[1];
		const amount = tag(block, 'TRNAMT');
		const posted = tag(block, 'DTPOSTED');
		if (amount === null || posted === null) continue;
		const name = unquote(tag(block, 'NAME') ?? tag(block, 'PAYEE') ?? '');
		const memo = tag(block, 'MEMO') ?? '';
		const fitid = tag(block, 'FITID');
		const date = ofxDate(posted);
		const cents = parseMoney(amount);
		rows.push({
			date,
			amount: cents,
			payee: name || usefulMemo('', memo),
			memo: name ? usefulMemo(name, memo) : '',
			ref: fitid ? `fitid:${fitid}` : `ofx:${date}|${cents}|${name}`,
			pending: false
		});
	}

	const ledger = /<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|$)/i.exec(text)?.[1];
	let balance: ParsedBankFile['balance'] = null;
	if (ledger) {
		const amt = tag(ledger, 'BALAMT');
		const asOf = tag(ledger, 'DTASOF');
		if (amt !== null && asOf !== null) {
			// Banks disagree on how to sign a credit card's balance: some report the amount
			// owed as positive, others as negative. Tanuki stores debt as negative, so for
			// cards the sign is a guess (see balanceAgrees).
			const isCard = /<CCSTMTRS>/i.test(text);
			const cents = parseMoney(amt);
			balance = {
				amount: isCard ? -Math.abs(cents) : cents,
				asOf: ofxDate(asOf),
				signUncertain: isCard
			};
		}
	}
	return { format: 'ofx', accountRef, rows, balance };
}
