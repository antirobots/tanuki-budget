import type { Cents } from '../../../money.ts';

/** One transaction as the bank reported it, before Tanuki decides anything about it. */
export interface BankRow {
	date: string; // ISO
	amount: Cents; // positive = into the account
	payee: string;
	memo: string;
	/**
	 * Stable identity for de-duplication across overlapping downloads. The bank's own ID
	 * when the file has one (OFX FITID); otherwise built from the row's contents.
	 */
	ref: string;
	/** The bank still shows it as pending; the amount or date may change. */
	pending: boolean;
}

export interface ParsedBankFile {
	/** 'ofx' or the id of the CSV profile that matched. */
	format: string;
	/** Account number (or name) found in the file, if any, for matching to an account. */
	accountRef: string | null;
	rows: BankRow[];
	/**
	 * Balance the bank reported, if the file includes one, signed like amounts. For credit
	 * cards banks disagree on the sign, so `signUncertain` is set and the amount is shown
	 * as owed (negative) unless Tanuki's own balance says otherwise.
	 */
	balance: { amount: Cents; asOf: string; signUncertain: boolean } | null;
	/**
	 * The bank's IDs may all be new for rows already brought in (a bank connection set up
	 * again), so a row with an unknown ID can be one already here under an old ID.
	 */
	newIds?: boolean;
}
