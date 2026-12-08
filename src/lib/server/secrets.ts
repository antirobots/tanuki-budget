/**
 * Encrypting a household's secrets (a bank connection's access link) before they go in its
 * database (DESIGN.md D1). The key belongs to the server, never to a household's data: from
 * TANUKI_SECRET if set, otherwise a key file created on first use (TANUKI_KEY_FILE, default
 * data/secret.key, readable only by its owner). A database copied without the key can't be
 * used to reach anyone's bank; lose the key and the household simply reconnects.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const VERSION = 'v1';

let cached: Buffer | undefined;

function serverKey(): Buffer {
	if (cached) return cached;
	const fromEnv = process.env.TANUKI_SECRET;
	if (fromEnv) return (cached = createHash('sha256').update(fromEnv).digest());
	const path = process.env.TANUKI_KEY_FILE || 'data/secret.key';
	if (!existsSync(path)) {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, randomBytes(32).toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
	}
	return (cached = createHash('sha256').update(readFileSync(path, 'utf8').trim()).digest());
}

/** For tests: use this key instead of the server's. */
export function useKeyForTests(secret: string) {
	cached = createHash('sha256').update(secret).digest();
}

export class SecretProblem extends Error {}

export function encrypt(text: string): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', serverKey(), iv);
	const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
	return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

export function decrypt(stored: string): string {
	const [version, data] = stored.split(':', 2);
	if (version !== VERSION || !data) throw new SecretProblem('Not something Tanuki encrypted.');
	const raw = Buffer.from(data, 'base64');
	try {
		const decipher = createDecipheriv('aes-256-gcm', serverKey(), raw.subarray(0, 12));
		decipher.setAuthTag(raw.subarray(12, 28));
		return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
	} catch {
		throw new SecretProblem(
			"Tanuki's key has changed since this was saved, so it can't be read. Connect again."
		);
	}
}
