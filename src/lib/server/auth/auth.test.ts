/** Logins, signed-in devices and reset links, with a made-up household. */
import { beforeEach, describe, expect, it } from 'vitest';
import { openServerDb, type ServerDB } from './server-db.ts';
import {
	AuthProblem,
	MAX_AT_ONCE,
	MAX_FAILURES,
	SESSION_DAYS,
	changePassword,
	checkNewLogin,
	createResetLink,
	householdFiles,
	listDevices,
	needsSetup,
	removeDevice,
	resetLinkFor,
	sessionFor,
	setUp,
	signIn,
	signOut,
	useResetLink
} from './auth.ts';
import { hashPassword, verifyPassword } from './password.ts';
import { deviceName } from './device.ts';
import { safeReturn } from './pages.ts';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const T0 = Date.parse('2026-12-08T12:00:00Z');
const me = { name: 'Sam', email: 'Sam@Example.com', password: 'correct horse battery' };

let sdb: ServerDB;

beforeEach(async () => {
	sdb = openServerDb(':memory:');
});

const setUpSam = () => setUp(sdb, me, 'tanuki.db', T0);
const signInSam = (now = T0, password = me.password) =>
	signIn(sdb, { email: 'sam@example.com', password, device: 'Safari on Mac' }, now);

describe('passwords', () => {
	it('checks a password against its hash, and nothing else', async () => {
		const hash = await hashPassword('a long password');
		expect(hash).not.toContain('a long password');
		expect(await verifyPassword('a long password', hash)).toBe(true);
		expect(await verifyPassword('a long passworD', hash)).toBe(false);
		expect(await hashPassword('a long password')).not.toBe(hash); // salted
	});
});

describe('checking a new login', () => {
	it('says what is wrong before anything is written, and tidies what is fine', () => {
		expect(() => checkNewLogin({ ...me, name: ' ' })).toThrow('what to call you');
		expect(() => checkNewLogin({ ...me, email: 'sam' })).toThrow(AuthProblem);
		expect(() => checkNewLogin({ ...me, password: 'short' })).toThrow('at least 10');
		expect(checkNewLogin({ ...me, name: ' Sam ', email: ' Sam@Example.com ' })).toEqual({
			name: 'Sam',
			email: 'sam@example.com'
		});
	});
});

describe('setup', () => {
	it('makes the first login the owner of the existing household, once', async () => {
		expect(needsSetup(sdb)).toBe(true);
		await setUpSam();
		expect(needsSetup(sdb)).toBe(false);
		expect(householdFiles(sdb)).toEqual(['tanuki.db']);
		await expect(setUp(sdb, { ...me, email: 'other@example.com' }, 'tanuki.db')).rejects.toThrow(
			'already set up'
		);
	});

	it('refuses a short password or a bad email', async () => {
		await expect(setUp(sdb, { ...me, password: 'short' }, 'tanuki.db')).rejects.toThrow(
			'at least 10'
		);
		await expect(setUp(sdb, { ...me, email: 'sam' }, 'tanuki.db')).rejects.toThrow(AuthProblem);
		expect(needsSetup(sdb)).toBe(true);
	});
});

describe('signing in', () => {
	beforeEach(setUpSam);

	it('signs in with the right password (email in any case) and knows who it is', async () => {
		const { token } = await signInSam();
		const who = sessionFor(sdb, token, T0 + MINUTE);
		expect(who?.login.name).toBe('Sam');
		expect(who?.role).toBe('owner');
		expect(who?.household.dbFile).toBe('tanuki.db');
		expect(sessionFor(sdb, 'made-up', T0)).toBeNull();
		expect(sessionFor(sdb, undefined, T0)).toBeNull();
	});

	it('says the same thing for a wrong password and an unknown email', async () => {
		await expect(signInSam(T0, 'wrong password!')).rejects.toThrow("don't match");
		await expect(
			signIn(sdb, { email: 'nobody@example.com', password: 'x', device: 'd' }, T0)
		).rejects.toThrow("don't match");
	});

	it(`pauses after ${MAX_FAILURES} wrong passwords, for 15 minutes`, async () => {
		for (let i = 0; i < MAX_FAILURES; i++)
			await expect(signInSam(T0 + i * 1000, 'wrong password!')).rejects.toThrow("don't match");
		// Even the right password waits.
		await expect(signInSam(T0 + 10 * MINUTE)).rejects.toThrow('Try again in 5 minutes');
		const { token } = await signInSam(T0 + 16 * MINUTE);
		expect(sessionFor(sdb, token, T0 + 16 * MINUTE)).not.toBeNull();
	});

	const messages = async (tries: Promise<unknown>[]) =>
		(await Promise.allSettled(tries)).map((r) =>
			r.status === 'rejected' ? (r.reason as Error).message : 'signed in'
		);

	it('counts guesses sent all at once, so only as many are checked', async () => {
		const said = await messages(
			Array.from({ length: 20 }, (_, i) => signInSam(T0, `wrong password ${i}`))
		);
		expect(said.filter((m) => m.includes("don't match"))).toHaveLength(MAX_FAILURES);
		expect(said.filter((m) => m.startsWith('Too many'))).toHaveLength(20 - MAX_FAILURES);
	});

	it('checks only so many passwords at once, whatever the emails', async () => {
		const said = await messages(
			Array.from({ length: MAX_AT_ONCE + 5 }, (_, i) =>
				signIn(sdb, { email: `n${i}@example.com`, password: 'x', device: 'd' }, T0)
			)
		);
		expect(said.filter((m) => m.includes("don't match"))).toHaveLength(MAX_AT_ONCE);
		expect(said.filter((m) => m.includes('busy'))).toHaveLength(5);
		// Once they're done, signing in works again.
		await expect(signInSam()).resolves.toHaveProperty('token');
	});

	it(`stays signed in ${SESSION_DAYS} days from the last visit`, async () => {
		const { token } = await signInSam();
		expect(sessionFor(sdb, token, T0 + 29 * DAY)).not.toBeNull(); // a visit moves it along
		expect(sessionFor(sdb, token, T0 + 58 * DAY)).not.toBeNull();
		expect(sessionFor(sdb, token, T0 + 89 * DAY)).toBeNull(); // 31 days without one
	});

	it('signs out this device, or another one from the list', async () => {
		const a = await signInSam();
		const b = await signIn(
			sdb,
			{ email: me.email, password: me.password, device: 'Chrome on Android' },
			T0
		);
		const id = sessionFor(sdb, a.token, T0)!.login.id;
		expect(
			listDevices(sdb, id, T0)
				.map((d) => d.device)
				.sort()
		).toEqual(['Chrome on Android', 'Safari on Mac']);
		const bId = sessionFor(sdb, b.token, T0)!.sessionId;
		removeDevice(sdb, id, bId);
		expect(sessionFor(sdb, b.token, T0)).toBeNull();
		signOut(sdb, a.token);
		expect(sessionFor(sdb, a.token, T0)).toBeNull();
	});

	it('changing the password signs out every other device', async () => {
		const a = await signInSam();
		const b = await signInSam();
		const who = sessionFor(sdb, a.token, T0)!;
		await expect(
			changePassword(sdb, who.login.id, 'not it at all', 'a new long password', who.sessionId)
		).rejects.toThrow("isn't right");
		await changePassword(sdb, who.login.id, me.password, 'a new long password', who.sessionId);
		expect(sessionFor(sdb, a.token, T0)).not.toBeNull();
		expect(sessionFor(sdb, b.token, T0)).toBeNull();
		await expect(signInSam(T0)).rejects.toThrow("don't match");
		await signInSam(T0, 'a new long password');
	});
});

describe('reset links', () => {
	beforeEach(setUpSam);

	it('works once, within the hour, and signs out everywhere else', async () => {
		const old = await signInSam();
		const link = createResetLink(sdb, 'SAM@example.com', T0);
		expect(resetLinkFor(sdb, link, T0 + 59 * MINUTE)?.name).toBe('Sam');
		expect(resetLinkFor(sdb, link, T0 + 61 * MINUTE)).toBeNull();
		const { token } = await useResetLink(
			sdb,
			link,
			'another long password',
			'Safari on iPhone',
			T0
		);
		expect(sessionFor(sdb, token, T0)?.login.name).toBe('Sam');
		expect(sessionFor(sdb, old.token, T0)).toBeNull();
		await expect(useResetLink(sdb, link, 'yet another password', 'd', T0)).rejects.toThrow(
			'expired or was already used'
		);
		await signInSam(T0, 'another long password');
	});

	it('the server command makes links the app accepts', async () => {
		// bin/reset-link.mjs repeats createResetLink's hashing; this pins the format.
		const { createHash, randomBytes } = await import('node:crypto');
		const token = randomBytes(32).toString('base64url');
		sdb
			.prepare('INSERT INTO reset_links (token_hash, login_id, expires_at) VALUES (?, 1, ?)')
			.run(
				createHash('sha256').update(token).digest('hex'),
				new Date(T0 + 60 * MINUTE).toISOString()
			);
		expect(resetLinkFor(sdb, token, T0)?.name).toBe('Sam');
	});

	it('refuses an email no login has', () => {
		expect(() => createResetLink(sdb, 'nobody@example.com', T0)).toThrow('No login');
	});
});

describe('small helpers', () => {
	it('names devices from the browser', () => {
		expect(
			deviceName(
				'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
			)
		).toBe('Safari on iPhone');
		expect(
			deviceName(
				'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
			)
		).toBe('Chrome on Mac');
		expect(deviceName(null)).toBe('A browser');
	});

	it('only returns to a page on this site after signing in', () => {
		expect(safeReturn('/budget?month=2026-12')).toBe('/budget?month=2026-12');
		expect(safeReturn('//evil.example')).toBe('/');
		expect(safeReturn('https://evil.example')).toBe('/');
		expect(safeReturn(null)).toBe('/');
	});
});
