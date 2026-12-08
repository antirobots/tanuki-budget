import { matchCsv, parseCsvWithProfile } from './csv.ts';
import { decodeOfx, looksLikeOfx, parseOfx } from './ofx.ts';
import { BUILTIN_PROFILES, type CsvProfile } from './profiles.ts';
import type { ParsedBankFile } from './types.ts';

export type { BankRow, ParsedBankFile } from './types.ts';
export type { CsvProfile } from './profiles.ts';

export class UnknownFileFormat extends Error {
	constructor(public headers: string[]) {
		super(
			headers.length
				? `Tanuki doesn't recognise this CSV layout (columns: ${headers.join(', ')}).`
				: "Tanuki doesn't recognise this file. Try the bank's Quicken/OFX or CSV download."
		);
	}
}

/** Read a bank download (OFX/QFX/QBO or a CSV some profile recognises). */
export function parseBankFile(
	bytes: Uint8Array,
	profiles: CsvProfile[] = BUILTIN_PROFILES
): ParsedBankFile {
	const ofxText = decodeOfx(bytes);
	if (looksLikeOfx(ofxText)) return parseOfx(ofxText);

	const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
	const match = matchCsv(text, profiles);
	if (!match.profile) throw new UnknownFileFormat(match.headers);
	return parseCsvWithProfile(match.records, match.profile);
}

/**
 * Does the balance in a bank file agree with Tanuki's balance for the account on the
 * same day? For credit cards either sign counts, because banks sign them differently.
 */
export function balanceAgrees(
	fileBalance: NonNullable<ParsedBankFile['balance']>,
	tanukiBalance: number
): boolean {
	if (fileBalance.amount === tanukiBalance) return true;
	return fileBalance.signUncertain && -fileBalance.amount === tanukiBalance;
}
