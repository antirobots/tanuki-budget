import { fail, redirect } from '@sveltejs/kit';
import { firstHouseholdFile, getServerDb, householdDb } from '#lib/server/db/client.ts';
import { AuthProblem, checkNewLogin, setUp, signIn } from '#lib/server/auth/auth.ts';
import { isFreshInstall, seedFirstRun } from '#lib/server/firstrun.ts';
import { todayIso } from '#lib/format.ts';
import { setSessionCookie } from '#lib/server/auth/cookie.ts';
import { deviceOf, field } from '#lib/server/auth/pages.ts';
import { MIN_PASSWORD } from '#lib/server/auth/password.ts';
import type { Actions, PageServerLoad } from './$types';

// hooks.server.ts only lets this page open while no login exists.
// `fresh`: nothing set up yet (a new install), so the welcome says so rather than
// promising that what's already entered stays.
export const load: PageServerLoad = () => ({
	minPassword: MIN_PASSWORD,
	fresh: isFreshInstall(householdDb(firstHouseholdFile()))
});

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
			// Check the form first, so a typo writes nothing. A new install is then set up
			// (seeding does nothing to one that has data), then the login is made.
			checkNewLogin({ name, email, password });
			seedFirstRun(householdDb(firstHouseholdFile()), name, todayIso());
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
