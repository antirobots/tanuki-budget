import { redirect } from '@sveltejs/kit';
import { getServerDb } from '#lib/server/db/client.ts';
import { signOut } from '#lib/server/auth/auth.ts';
import { clearSessionCookie, SESSION_COOKIE } from '#lib/server/auth/cookie.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => redirect(303, '/settings/account');

export const actions: Actions = {
	default: ({ cookies }) => {
		signOut(getServerDb(), cookies.get(SESSION_COOKIE));
		clearSessionCookie(cookies);
		redirect(303, '/signin');
	}
};
