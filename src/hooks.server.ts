/**
 * Every request starts here:
 * - Sign-in (DESIGN.md D1, Logins): every page needs one, except the few open pages below.
 *   The signed-in household's database is set for the request, so getDb() returns it.
 * - Undo (DESIGN.md, Undo and redo): a page action (a POST to "?/name") is one undo step.
 */
import { redirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { join } from 'node:path';
import {
	allHouseholdFiles,
	dbPath,
	firstHouseholdFile,
	getServerDb,
	householdDb,
	withHousehold
} from '#lib/server/db/client.ts';
import { backupDir, backUpIfDue, copyDatabase } from '#lib/server/backup.ts';
import { needsSetup, sessionFor } from '#lib/server/auth/auth.ts';
import { SESSION_COOKIE } from '#lib/server/auth/cookie.ts';
import { actionLabel, beginStep, endStep } from '#lib/server/undo.ts';
import { getAppearance } from '#lib/server/appearance.ts';
import { DEFAULT_APPEARANCE } from '#lib/appearance.ts';
import { dailyFetch } from '#lib/server/simplefin/sync.ts';

/** How often to look for a household due its daily bank fetch and backup. */
const CHECK_MINUTES = 15;

async function dueWork() {
	// The nightly backup comes first, so a copy exists before anything new is fetched.
	// (One household for now: copies are named tanuki-<date>.db.)
	try {
		const dir = backupDir(dbPath());
		const made = backUpIfDue(householdDb(firstHouseholdFile()), dir);
		if (made) {
			copyDatabase(getServerDb(), join(dir, 'server-latest.db'));
			console.log(`Backup made: ${made.file}`);
		}
	} catch (e) {
		console.error('Backup failed:', e);
	}
	for (const file of allHouseholdFiles()) {
		try {
			await dailyFetch(householdDb(file));
		} catch (e) {
			console.error(`Daily bank fetch failed (${file}):`, e);
		}
	}
}

export const init: ServerInit = () => {
	if (!process.env.ORIGIN)
		console.warn(
			'ORIGIN is not set: every form will be refused as "Cross-site POST form submissions are ' +
				'forbidden". Set ORIGIN to the address you type in the browser (see .env.example).'
		);
	// Once per server, even when the dev server reloads this file.
	const g = globalThis as { tanukiBankTimer?: ReturnType<typeof setInterval> };
	if (g.tanukiBankTimer) clearInterval(g.tanukiBankTimer);
	g.tanukiBankTimer = setInterval(dueWork, CHECK_MINUTES * 60_000);
	setTimeout(dueWork, 30_000);
};

/** Pages open without signing in (/help holds instructions only, no budget data). */
const OPEN = ['/signin', '/setup', '/reset', '/help'];
/** A page and its data requests (/signin/__data.json). */
const under = (path: string, page: string) => path === page || path.startsWith(page + '/');
const isOpen = (path: string) => OPEN.some((p) => under(path, p));

/** Undo and redo themselves aren't steps, nor are settings and signing in and out. */
const NOT_RECORDED = new Set(['/undo', '/settings', '/settings/account', '/signout']);

/** Where to go after signing in: only a path on this site. */
function signInFor(event: RequestEvent): never {
	const to = event.url.pathname + event.url.search;
	redirect(303, to === '/' ? '/signin' : `/signin?to=${encodeURIComponent(to)}`);
}

/**
 * What every answer tells the browser: no other site may show Tanuki in a frame, don't
 * guess a file's type, don't send the address on to other sites, and don't keep a copy of
 * a page (it holds money details). The built files in /_app are served before this and
 * keep their own long caching.
 */
const SAFE_HEADERS: Record<string, string> = {
	'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
	'X-Frame-Options': 'DENY',
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'same-origin',
	'Cache-Control': 'no-store'
};

export const handle: Handle = async (input) => {
	const response = await respond(input);
	for (const [name, value] of Object.entries(SAFE_HEADERS)) response.headers.set(name, value);
	return response;
};

const respond: Handle = async ({ event, resolve: resolvePage }) => {
	const sdb = getServerDb();
	const path = event.url.pathname;

	if (needsSetup(sdb)) {
		// Help stays readable before setup: that is when someone may need it.
		if (!under(path, '/setup') && !under(path, '/help')) redirect(303, '/setup');
	} else if (under(path, '/setup')) {
		redirect(303, '/');
	}

	const who = sessionFor(sdb, event.cookies.get(SESSION_COOKIE));
	event.locals.user = who;

	if (!who && !isOpen(path)) signInFor(event);
	// Partner logins get their own page in piece 3; until then they can't reach anything.
	if (who && who.role !== 'owner' && !isOpen(path) && path !== '/signout') {
		return new Response('Not available yet.', { status: 403 });
	}

	const db = who ? householdDb(who.household.dbFile) : null;
	// The chosen theme and font go on <html> before the page is sent, so nothing flickers.
	const look = db ? getAppearance(db) : DEFAULT_APPEARANCE;
	const resolve = (e: typeof event) =>
		withHousehold(db, () =>
			resolvePage(e, {
				transformPageChunk: ({ html }) =>
					html.replace('%tanuki.theme%', look.theme).replace('%tanuki.font%', look.font)
			})
		);

	const action = [...event.url.searchParams.keys()].find((k) => k.startsWith('/'));
	if (!db || event.request.method !== 'POST' || !action || NOT_RECORDED.has(path))
		return resolve(event);
	const step = beginStep(db, actionLabel(path, action.slice(1)));
	try {
		return await resolve(event);
	} finally {
		endStep(db, step);
	}
};
