/**
 * CSV import profiles (DESIGN.md D6). A profile is plain data describing one bank's CSV
 * layout, so a new bank needs a new entry here (and, later, one made in the app), not new
 * code. Each built-in profile was written against a real download from that bank.
 */

export interface CsvProfile {
	id: string;
	label: string;
	/** Headers that must all be present for this profile to match the file. */
	requiredHeaders?: string[];
	/**
	 * For files without a header row: names for the columns in order, and one regular
	 * expression per leading column that the first row's cells must match.
	 */
	headerless?: { columns: string[]; firstRow: string[] };
	date: { column: string; format: 'YYYY-MM-DD' | 'M/D/YYYY' | 'D/M/YYYY' };
	/** Optional time column, used only to tell identical same-day transactions apart. */
	time?: string;
	/** Either one signed amount column, or separate money-out / money-in columns. */
	amount: { column: string; sign?: 1 | -1 } | { outColumn: string; inColumn: string };
	/** First non-empty column wins. */
	payee: string[];
	/** Non-empty columns joined with ' · '. */
	memo?: string[];
	/** Column holding the account number or name, if the file has one. */
	account?: string;
	/** Column holding the bank's own transaction ID, if the file has one. */
	idColumn?: string;
	pending?: { column: string; equals: string };
	/** Rows to drop entirely, e.g. declined or cancelled ones. */
	skip?: { column: string; equals: string[] };
}

export const BUILTIN_PROFILES: CsvProfile[] = [
	{
		id: 'rbc',
		label: 'RBC (CSV)',
		requiredHeaders: [
			'Account Type',
			'Account Number',
			'Transaction Date',
			'Description 1',
			'CAD$'
		],
		date: { column: 'Transaction Date', format: 'M/D/YYYY' },
		amount: { column: 'CAD$' },
		payee: ['Description 1'],
		memo: ['Description 2'],
		account: 'Account Number'
	},
	{
		id: 'wealthsimple-cash',
		label: 'Wealthsimple chequing (CSV)',
		requiredHeaders: [
			'transaction_date',
			'transaction_time',
			'account_number',
			'transaction_type',
			'amount'
		],
		date: { column: 'transaction_date', format: 'YYYY-MM-DD' },
		time: 'transaction_time',
		amount: { column: 'amount' },
		payee: ['payee', 'transaction_sub_type', 'transaction_type'],
		memo: ['notes'],
		account: 'account_number',
		pending: { column: 'status', equals: 'Pending' },
		skip: { column: 'status', equals: ['Cancelled', 'Declined', 'Failed', 'Rejected'] }
	},
	{
		id: 'wealthsimple-card',
		label: 'Wealthsimple credit card (CSV)',
		requiredHeaders: ['transaction_date', 'account_name', 'transaction_type', 'merchant', 'amount'],
		date: { column: 'transaction_date', format: 'YYYY-MM-DD' },
		amount: { column: 'amount' },
		payee: ['merchant', 'transaction_type'],
		memo: ['notes'],
		account: 'account_name',
		pending: { column: 'status', equals: 'Pending' },
		skip: { column: 'status', equals: ['Cancelled', 'Declined', 'Failed', 'Rejected'] }
	},
	{
		// CIBC: no header row. Date, description, money out, money in, and for credit
		// cards a masked card number.
		id: 'cibc',
		label: 'CIBC (CSV)',
		headerless: {
			columns: ['date', 'description', 'out', 'in', 'card'],
			firstRow: [
				'^\\d{4}-\\d{2}-\\d{2}$',
				'.',
				'^(\\d+(\\.\\d{1,2})?)?$',
				'^(\\d+(\\.\\d{1,2})?)?$'
			]
		},
		date: { column: 'date', format: 'YYYY-MM-DD' },
		amount: { outColumn: 'out', inColumn: 'in' },
		payee: ['description'],
		account: 'card'
	}
];
