import { fail, redirect } from '@sveltejs/kit';
import { firstHouseholdFile, getServerDb } from '#lib/server/db/client.ts';
import { AuthProblem, setUp, signIn } from '#lib/server/auth/auth.ts';
import { setSessionCookie } from '#lib/server/auth/cookie.ts';
import { deviceOf, field } from '#lib/server/auth/pages.ts';
import { MIN_PASSWORD } from '#lib/server/auth/password.ts';
import type { Actions, PageServerLoad } from './$types';

// hooks.server.ts only lets this page open while no login exists.
export const load: PageServerLoad = () => ({ minPassword: MIN_PASSWORD });

export const actions: Actions = {
	default: async ({ request, cookies, url }) => {
		const form = await request.formData();
		const name = field(form, 'name');
		const email = field(form, 'email');
		const password = field(form, 'password');
		if (password !== field(form, 'again'))
			return fail(400, { name, email, problem: "The two passwords aren't the same." });
		const sdb = getServerDb();
		try {
			await setUp(sdb, { name, email, password }, firstHouseholdFile());
			const { token } = await signIn(sdb, { email, password, device: deviceOf(request) });
			setSessionCookie(cookies, url, token);
		} catch (e) {
			if (e instanceof AuthProblem) return fail(400, { name, email, problem: e.message });
			throw e;
		}
		redirect(303, '/');
	}
};
