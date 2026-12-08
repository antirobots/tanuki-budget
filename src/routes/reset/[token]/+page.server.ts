import { fail, redirect } from '@sveltejs/kit';
import { getServerDb } from '#lib/server/db/client.ts';
import { AuthProblem, resetLinkFor, useResetLink } from '#lib/server/auth/auth.ts';
import { setSessionCookie } from '#lib/server/auth/cookie.ts';
import { deviceOf, field } from '#lib/server/auth/pages.ts';
import { MIN_PASSWORD } from '#lib/server/auth/password.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const login = resetLinkFor(getServerDb(), params.token);
	return { name: login?.name ?? null, email: login?.email ?? null, minPassword: MIN_PASSWORD };
};

export const actions: Actions = {
	default: async ({ request, params, cookies, url }) => {
		const form = await request.formData();
		const password = field(form, 'password');
		if (password !== field(form, 'again'))
			return fail(400, { problem: "The two passwords aren't the same." });
		try {
			const { token } = await useResetLink(
				getServerDb(),
				params.token,
				password,
				deviceOf(request)
			);
			setSessionCookie(cookies, url, token);
		} catch (e) {
			if (e instanceof AuthProblem) return fail(400, { problem: e.message });
			throw e;
		}
		redirect(303, '/');
	}
};
