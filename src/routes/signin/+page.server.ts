import { fail, redirect } from '@sveltejs/kit';
import { getServerDb } from '#lib/server/db/client.ts';
import { AuthProblem, signIn } from '#lib/server/auth/auth.ts';
import { setSessionCookie } from '#lib/server/auth/cookie.ts';
import { deviceOf, field, safeReturn } from '#lib/server/auth/pages.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	if (locals.user) redirect(303, safeReturn(url.searchParams.get('to')));
};

export const actions: Actions = {
	default: async ({ request, cookies, url }) => {
		const form = await request.formData();
		const email = field(form, 'email');
		try {
			const { token } = await signIn(getServerDb(), {
				email,
				password: field(form, 'password'),
				device: deviceOf(request)
			});
			setSessionCookie(cookies, url, token);
		} catch (e) {
			if (e instanceof AuthProblem) return fail(400, { email, problem: e.message });
			throw e;
		}
		redirect(303, safeReturn(url.searchParams.get('to')));
	}
};
