import { describe, expect, it } from 'vitest';
import { balanceAgrees, parseBankFile, UnknownFileFormat } from './index.ts';
import type { CsvProfile } from './profiles.ts';

const bytes = (s: string) => new TextEncoder().encode(s);

const SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
CHARSET:1252

<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>CAD<CCACCTFROM><ACCTID>1234</CCACCTFROM><BANKTRANLIST><DTSTART>20260101<DTEND>20260131
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105120000[-5]<TRNAMT>-4.47<FITID>A1<NAME>BOOKSHOP SPRINGFIELD<MEMO>SPRINGFIELD ON</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260106120000[-5]<TRNAMT>-10.00<FITID>A2<NAME>"Parking, Inc."<MEMO>Lot 4 receipt</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260120120000[-5]<TRNAMT>100.00<FITID>A3<NAME>PAYMENT &amp; THANKS</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>14.47<DTASOF>20260131</LEDGERBAL></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;

describe('OFX / QFX / QBO', () => {
	const f = parseBankFile(bytes(SGML));

	it('reads transactions with the bank IDs', () => {
		expect(f.format).toBe('ofx');
		expect(f.accountRef).toBe('1234');
		expect(f.rows.map((r) => [r.date, r.amount, r.ref])).toEqual([
			['2026-01-05', -447, 'fitid:A1'],
			['2026-01-06', -1000, 'fitid:A2'],
			['2026-01-20', 10000, 'fitid:A3']
		]);
	});

	it('cleans names and drops memos that only repeat the city', () => {
		expect(f.rows.map((r) => [r.payee, r.memo])).toEqual([
			['BOOKSHOP SPRINGFIELD', ''],
			['Parking, Inc.', 'Lot 4 receipt'],
			['PAYMENT & THANKS', '']
		]);
	});

	it('reports a credit card balance owed as negative', () => {
		expect(f.balance).toEqual({ amount: -1447, asOf: '2026-01-31', signUncertain: true });
	});

	it('accepts either sign for a card balance, but not for a bank account', () => {
		expect(balanceAgrees(f.balance!, -1447)).toBe(true);
		expect(balanceAgrees(f.balance!, 1447)).toBe(true);
		expect(balanceAgrees(f.balance!, -1446)).toBe(false);
		const bank = { amount: 500, asOf: '2026-01-01', signUncertain: false };
		expect(balanceAgrees(bank, -500)).toBe(false);
	});

	it('keeps only useful parts of a multi-part memo, and uses the memo when there is no name', () => {
		const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>7</BANKACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260201<TRNAMT>-9.99<FITID>1<NAME>STREAMING CO<MEMO>OTTAWA, ON;CC#1111********2222</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260202<TRNAMT>180.00<FITID>2<MEMO>DEPOSIT;ACME INSURANCE;Electronic Funds Transfer</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
		expect(parseBankFile(bytes(ofx)).rows.map((r) => [r.payee, r.memo])).toEqual([
			['STREAMING CO', 'OTTAWA, ON'],
			['DEPOSIT · ACME INSURANCE · Electronic Funds Transfer', '']
		]);
	});

	it('reads XML-style OFX with closing tags', () => {
		const xml = `<?xml version="1.0"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><ACCTID>99</ACCTID></BANKACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260301</DTPOSTED><TRNAMT>250.00</TRNAMT><FITID>X</FITID><NAME>Pay</NAME></STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>1000.00</BALAMT><DTASOF>20260301</DTASOF></LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
		const x = parseBankFile(bytes(xml));
		expect(x.rows).toEqual([
			{ date: '2026-03-01', amount: 25000, payee: 'Pay', memo: '', ref: 'fitid:X', pending: false }
		]);
		expect(x.balance).toEqual({ amount: 100000, asOf: '2026-03-01', signUncertain: false });
	});
});

describe('CSV profiles', () => {
	it('recognises a bank layout and reads signed amounts', () => {
		const f = parseBankFile(
			bytes(
				'Account Type,Account Number,Transaction Date,Cheque Number,Description 1,Description 2,CAD$,USD$\n' +
					'MasterCard,555,9/5/2026,,COFFEE PLACE,,-4.5,\n' +
					'MasterCard,555,10/12/2026,,WEB HOST,16.8 USD @ 1.46,-24.56,\n'
			)
		);
		expect(f.format).toBe('rbc');
		expect(f.accountRef).toBe('555');
		expect(f.rows.map((r) => [r.date, r.amount, r.payee, r.memo])).toEqual([
			['2026-09-05', -450, 'COFFEE PLACE', ''],
			['2026-10-12', -2456, 'WEB HOST', '16.8 USD @ 1.46']
		]);
	});

	it('tells identical same-day rows apart and keeps refs stable across files', () => {
		const head =
			'transaction_date,account_name,transaction_type,status,merchant,amount,currency,notes,category,tags\n';
		const beer = '2026-08-28,Card,Purchase,Completed,Beer Hall,-10.93,CAD,,Bars,\n';
		const a = parseBankFile(bytes(head + beer + beer));
		const b = parseBankFile(
			bytes(head + '2026-08-29,Card,Purchase,Completed,Cafe,-3.00,CAD,,,\n' + beer + beer)
		);
		expect(a.rows).toHaveLength(2);
		expect(a.rows[0].ref).not.toBe(a.rows[1].ref);
		expect(b.rows.slice(1).map((r) => r.ref)).toEqual(a.rows.map((r) => r.ref));
	});

	it('marks pending rows, skips declined ones, falls back to the transaction type', () => {
		const f = parseBankFile(
			bytes(
				'transaction_date,account_name,transaction_type,status,merchant,amount,currency,notes,category,tags\n' +
					'2026-11-17,Card,Purchase,Pending,Grocer,-50.97,CAD,,,\n' +
					'2026-11-16,Card,Purchase,Declined,Grocer,-50.97,CAD,,,\n' +
					'2026-11-15,Card,Payment,Completed,,100.00,CAD,,,\n'
			)
		);
		expect(f.rows.map((r) => [r.payee, r.amount, r.pending])).toEqual([
			['Grocer', -5097, true],
			['Payment', 10000, false]
		]);
	});

	it('supports separate money-out / money-in columns and custom profiles', () => {
		const custom: CsvProfile = {
			id: 'my-bank',
			label: 'My bank',
			requiredHeaders: ['Date', 'What', 'Out', 'In'],
			date: { column: 'Date', format: 'D/M/YYYY' },
			amount: { outColumn: 'Out', inColumn: 'In' },
			payee: ['What']
		};
		const f = parseBankFile(
			bytes('Date,What,Out,In\n31/1/2026,Rent,1200.00,\n1/2/2026,Salary,,3000.00\n'),
			[custom]
		);
		expect(f.rows.map((r) => [r.date, r.amount])).toEqual([
			['2026-01-31', -120000],
			['2026-02-01', 300000]
		]);
	});

	it('reads header-less files by the shape of their rows', () => {
		const f = parseBankFile(
			bytes(
				'2026-11-16,"STREAMING CO OTTAWA, ON",44.79,,4500********1234\n' +
					'2026-10-23,PAYMENT THANK YOU,,205.97,4500********1234\n'
			)
		);
		expect(f.format).toBe('cibc');
		expect(f.accountRef).toBe('4500********1234');
		expect(f.rows.map((r) => [r.date, r.amount, r.payee])).toEqual([
			['2026-11-16', -4479, 'STREAMING CO OTTAWA, ON'],
			['2026-10-23', 20597, 'PAYMENT THANK YOU']
		]);
		const chequing = parseBankFile(
			bytes('2026-11-12,DEPOSIT ACME,,180\n2026-11-09,RENT,1000.00,\n')
		);
		expect(chequing.accountRef).toBeNull();
		expect(chequing.rows.map((r) => r.amount)).toEqual([18000, -100000]);
	});

	it('explains an unknown layout', () => {
		expect(() => parseBankFile(bytes('Foo,Bar\n1,2\n'))).toThrow(UnknownFileFormat);
	});
});
