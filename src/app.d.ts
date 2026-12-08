// See https://svelte.dev/docs/kit/types#app.d.ts
import type { Signedin } from '#lib/server/auth/auth.ts';

declare global {
	namespace App {
		interface Locals {
			/** Who is signed in on this device, or null (hooks.server.ts). */
			user: Signedin | null;
		}
	}
}

export {};
