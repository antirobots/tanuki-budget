#!/usr/bin/env node
// Prints a one-time link to choose a new password, for whoever runs the server
// (DESIGN.md D1, Logins). In the container:
//   docker exec tanuki node bin/reset-link.mjs you@example.com
// The link works once, for an hour. Kept in step with src/lib/server/auth/auth.ts
// (createResetLink): the same table, token and hash.
import Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const email = (process.argv[2] ?? '').trim().toLowerCase();
const path =
	process.env.TANUKI_SERVER_DB ||
	join(dirname(process.env.TANUKI_DB || 'data/tanuki.db'), 'server.db');

if (!existsSync(path)) {
	console.error(`No server database at ${path}: nobody has set up a login yet.`);
	process.exit(1);
}
const db = new Database(path);
const logins = db.prepare('SELECT email FROM logins ORDER BY id').pluck().all();
const id = email && db.prepare('SELECT id FROM logins WHERE email = ?').pluck().get(email);
if (!id) {
	console.error(email ? `No login has the email ${email}.` : 'Say whose login: an email.');
	console.error(`Logins: ${logins.join(', ') || 'none'}`);
	process.exit(1);
}
const token = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(token).digest('hex');
const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
db.prepare('INSERT INTO reset_links (token_hash, login_id, expires_at) VALUES (?, ?, ?)').run(
	hash,
	id,
	expires
);
const base = (process.env.ORIGIN || `http://localhost:${process.env.PORT || 3000}`).replace(
	/\/$/,
	''
);
console.log(`Open this within an hour to choose a new password for ${email}:`);
console.log(`${base}/reset/${token}`);
