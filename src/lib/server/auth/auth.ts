/**
 * Logins, signed-in devices and reset links (DESIGN.md D1, Logins). Everything here works
 * on the server database it's given, and on `now`, so tests can move the clock.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { ServerDB } from './server-db.ts';
import { hashPassword, passwordProblem, verifyPassword } from './password.ts';

/** A device stays signed in this long after its last visit. */
export const SESSION_DAYS = 30;
/** Wrong passwords allowed for one email before sign-in pauses. */
export const MAX_FAILURES = 5;
/** How long sign-in pauses, and how far back wrong passwords count. */
export const PAUSE_MINUTES = 15;
/** Passwords checked at the same moment. Each check is slow and uses memory on purpose. */
export const MAX_AT_ONCE = 10;
/** How long a reset link works. */
export const RESET_MINUTES = 60;

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const iso = (t: number) => new Date(t).toISOString();
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export class AuthProblem extends Error {}

export interface Login {
	id: number;
	email: string;
	name: string;
}

export interface Signedin {
	login: Login;
	sessionId: number;
	household: { id: number; name: string; dbFile: string };
	role: 'owner' | 'partner';
	personId: string | null;
}

const cleanEmail = (email: string) => email.trim().toLowerCase();

function checkEmail(email: string) {
	if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new AuthProblem("That doesn't look like an email.");
}

/** True until the first login is made: the setup screen is open only then. */
export function needsSetup(sdb: ServerDB): boolean {
	return sdb.prepare('SELECT COUNT(*) FROM logins').pluck().get() === 0;
}

/** Throws an AuthProblem if a new login's name, email or password won't do. */
export function checkNewLogin(input: { name: string; email: string; password: string }) {
	const name = input.name.trim();
	const email = cleanEmail(input.email);
	if (!name) throw new AuthProblem('Say what to call you.');
	checkEmail(email);
	const weak = passwordProblem(input.password);
	if (weak) throw new AuthProblem(weak);
	return { name, email };
}

/**
 * The first login, as owner of the household in `dbFile` (the existing database).
 * Refused once any login exists.
 */
export async function setUp(
	sdb: ServerDB,
	input: { name: string; email: string; password: string },
	dbFile: string,
	now = Date.now()
): Promise<Login> {
	const { name, email } = checkNewLogin(input);
	const hash = await hashPassword(input.password);
	return sdb.transaction(() => {
		if (!needsSetup(sdb)) throw new AuthProblem('Tanuki is already set up. Sign in instead.');
		const loginId = Number(
			sdb
				.prepare('INSERT INTO logins (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)')
				.run(email, name, hash, iso(now)).lastInsertRowid
		);
		const existing = sdb.prepare('SELECT id FROM households WHERE db_file = ?').pluck().get(dbFile);
		const householdId =
			(existing as number | undefined) ??
			Number(
				sdb
					.prepare('INSERT INTO households (name, db_file, created_at) VALUES (?, ?, ?)')
					.run('Household', dbFile, iso(now)).lastInsertRowid
			);
		sdb
			.prepare(`INSERT INTO memberships (login_id, household_id, role) VALUES (?, ?, 'owner')`)
			.run(loginId, householdId);
		return { id: loginId, email, name };
	})();
}

/** Minutes left on a pause for this email, or 0 if it can sign in. */
export function pausedFor(sdb: ServerDB, email: string, now = Date.now()): number {
	const since = iso(now - PAUSE_MINUTES * MINUTE);
	const recent = sdb
		.prepare('SELECT at FROM sign_in_failures WHERE email = ? AND at > ? ORDER BY at')
		.pluck()
		.all(cleanEmail(email), since) as string[];
	if (recent.length < MAX_FAILURES) return 0;
	const until = Date.parse(recent[recent.length - MAX_FAILURES]) + PAUSE_MINUTES * MINUTE;
	return Math.max(1, Math.ceil((until - now) / MINUTE));
}

/** A password hash to check against when the email isn't known, so both take as long. */
let dummyHash: Promise<string> | undefined;
/** Sign-ins whose password is being checked right now. */
let checking = 0;

/** Check the password; on success, a new signed-in device and its token (for the cookie). */
export async function signIn(
	sdb: ServerDB,
	input: { email: string; password: string; device: string },
	now = Date.now()
): Promise<{ token: string; login: Login }> {
	const email = cleanEmail(input.email);
	const wait = pausedFor(sdb, email, now);
	if (wait)
		throw new AuthProblem(
			`Too many wrong passwords. Try again in ${wait} minute${wait === 1 ? '' : 's'}.`
		);
	if (checking >= MAX_AT_ONCE)
		throw new AuthProblem('Tanuki is busy signing others in. Try again in a moment.');
	// Counted as wrong before the slow check, and cleared below if it's right. Counting
	// afterwards would let guesses sent all at once get past the pause. Nothing may be
	// awaited between pausedFor above and this line.
	sdb.prepare('INSERT INTO sign_in_failures (email, at) VALUES (?, ?)').run(email, iso(now));
	const row = sdb
		.prepare('SELECT id, email, name, password_hash AS hash FROM logins WHERE email = ?')
		.get(email) as (Login & { hash: string }) | undefined;
	let ok: boolean;
	checking++;
	try {
		dummyHash ??= hashPassword('not anyone’s password');
		ok = await verifyPassword(input.password, row?.hash ?? (await dummyHash));
	} finally {
		checking--;
	}
	if (!row || !ok) throw new AuthProblem("That email and password don't match.");
	sdb.prepare('DELETE FROM sign_in_failures WHERE email = ? OR at < ?').run(email, iso(now - DAY));
	return { token: startSession(sdb, row.id, input.device, now), login: toLogin(row) };
}

const toLogin = (r: Login): Login => ({ id: r.id, email: r.email, name: r.name });

function startSession(sdb: ServerDB, loginId: number, device: string, now: number): string {
	const token = newToken();
	sdb
		.prepare(
			`INSERT INTO sessions (token_hash, login_id, device, created_at, last_seen_at, expires_at)
			 VALUES (?, ?, ?, ?, ?, ?)`
		)
		.run(hashToken(token), loginId, device, iso(now), iso(now), iso(now + SESSION_DAYS * DAY));
	return token;
}

/** Who a cookie's token belongs to, or null. Each visit moves the 30 days along. */
export function sessionFor(
	sdb: ServerDB,
	token: string | undefined,
	now = Date.now()
): Signedin | null {
	if (!token) return null;
	const r = sdb
		.prepare(
			`SELECT s.id AS sessionId, s.expires_at AS expires, s.last_seen_at AS seen,
			        l.id, l.email, l.name,
			        h.id AS hid, h.name AS hname, h.db_file AS dbFile, m.role, m.person_id AS personId
			 FROM sessions s
			 JOIN logins l ON l.id = s.login_id
			 JOIN memberships m ON m.login_id = l.id
			 JOIN households h ON h.id = m.household_id
			 WHERE s.token_hash = ?
			 ORDER BY m.role = 'owner' DESC, h.id
			 LIMIT 1`
		)
		.get(hashToken(token)) as
		| (Login & {
				sessionId: number;
				expires: string;
				seen: string;
				hid: number;
				hname: string;
				dbFile: string;
				role: 'owner' | 'partner';
				personId: string | null;
		  })
		| undefined;
	if (!r) return null;
	if (Date.parse(r.expires) <= now) {
		sdb.prepare('DELETE FROM sessions WHERE id = ?').run(r.sessionId);
		return null;
	}
	// Only write when it's been a few minutes, not on every page.
	if (now - Date.parse(r.seen) > 5 * MINUTE) {
		sdb
			.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?')
			.run(iso(now), iso(now + SESSION_DAYS * DAY), r.sessionId);
	}
	return {
		login: toLogin(r),
		sessionId: r.sessionId,
		household: { id: r.hid, name: r.hname, dbFile: r.dbFile },
		role: r.role,
		personId: r.personId
	};
}

export function signOut(sdb: ServerDB, token: string | undefined) {
	if (token) sdb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export interface Device {
	id: number;
	device: string;
	createdAt: string;
	lastSeenAt: string;
}

/** A login's signed-in devices, most recently used first. */
export function listDevices(sdb: ServerDB, loginId: number, now = Date.now()): Device[] {
	return sdb
		.prepare(
			`SELECT id, device, created_at AS createdAt, last_seen_at AS lastSeenAt FROM sessions
			 WHERE login_id = ? AND expires_at > ? ORDER BY last_seen_at DESC`
		)
		.all(loginId, iso(now)) as Device[];
}

/** Sign a device out from elsewhere. Only the login's own devices. */
export function removeDevice(sdb: ServerDB, loginId: number, sessionId: number) {
	sdb.prepare('DELETE FROM sessions WHERE id = ? AND login_id = ?').run(sessionId, loginId);
}

/** Change a password; every other device is signed out. */
export async function changePassword(
	sdb: ServerDB,
	loginId: number,
	current: string,
	next: string,
	keepSessionId: number
) {
	const hash = sdb.prepare('SELECT password_hash FROM logins WHERE id = ?').pluck().get(loginId) as
		string | undefined;
	if (!hash || !(await verifyPassword(current, hash)))
		throw new AuthProblem("Your current password isn't right.");
	const weak = passwordProblem(next);
	if (weak) throw new AuthProblem(weak);
	const newHash = await hashPassword(next);
	sdb.transaction(() => {
		sdb.prepare('UPDATE logins SET password_hash = ? WHERE id = ?').run(newHash, loginId);
		sdb.prepare('DELETE FROM sessions WHERE login_id = ? AND id != ?').run(loginId, keepSessionId);
	})();
}

/** A one-time link to choose a new password, for the login with this email. */
export function createResetLink(sdb: ServerDB, email: string, now = Date.now()): string {
	const id = sdb.prepare('SELECT id FROM logins WHERE email = ?').pluck().get(cleanEmail(email)) as
		number | undefined;
	if (!id) throw new AuthProblem(`No login has the email ${email}.`);
	const token = newToken();
	sdb
		.prepare('INSERT INTO reset_links (token_hash, login_id, expires_at) VALUES (?, ?, ?)')
		.run(hashToken(token), id, iso(now + RESET_MINUTES * MINUTE));
	return token;
}

/** Who a reset link is for, or null if it's unknown, used or too old. */
export function resetLinkFor(sdb: ServerDB, token: string, now = Date.now()): Login | null {
	return (
		(sdb
			.prepare(
				`SELECT l.id, l.email, l.name FROM reset_links r JOIN logins l ON l.id = r.login_id
				 WHERE r.token_hash = ? AND r.expires_at > ?`
			)
			.get(hashToken(token), iso(now)) as Login | undefined) ?? null
	);
}

/**
 * Use a reset link: the new password is set, every device is signed out, the link (and
 * any other for this login) stops working, and this device is signed in.
 */
export async function useResetLink(
	sdb: ServerDB,
	token: string,
	password: string,
	device: string,
	now = Date.now()
): Promise<{ token: string; login: Login }> {
	const login = resetLinkFor(sdb, token, now);
	if (!login)
		throw new AuthProblem('This link has expired or was already used. Ask for a new one.');
	const weak = passwordProblem(password);
	if (weak) throw new AuthProblem(weak);
	const hash = await hashPassword(password);
	const session = sdb.transaction(() => {
		sdb.prepare('UPDATE logins SET password_hash = ? WHERE id = ?').run(hash, login.id);
		sdb.prepare('DELETE FROM sessions WHERE login_id = ?').run(login.id);
		sdb
			.prepare('DELETE FROM reset_links WHERE login_id = ? OR expires_at < ?')
			.run(login.id, iso(now));
		sdb.prepare('DELETE FROM sign_in_failures WHERE email = ?').run(login.email);
		return startSession(sdb, login.id, device, now);
	})();
	return { token: session, login };
}

/** Every household's database file, for work that runs on its own (backups, bank fetch). */
export function householdFiles(sdb: ServerDB): string[] {
	return sdb.prepare('SELECT db_file FROM households ORDER BY id').pluck().all() as string[];
}
