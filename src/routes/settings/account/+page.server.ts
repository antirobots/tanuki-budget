import { error, fail } from '@sveltejs/kit';
import { getServerDb } from '#lib/server/db/client.ts';
import { AuthProblem, changePassword, listDevices, removeDevice } from '#lib/server/auth/auth.ts';
import { field } from '#lib/server/auth/pages.ts';
import { MIN_PASSWORD } from '#lib/server/auth/password.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const me = locals.user!;
	return {
		login: me.login,
		devices: listDevices(getServerDb(), me.login.id).map((d) => ({
			...d,
			thisOne: d.id === me.sessionId
		})),
		minPassword: MIN_PASSWORD
	};
};

export const actions: Actions = {
	password: async ({ request, locals }) => {
		const me = locals.user!;
		const form = await request.formData();
		const next = field(form, 'next');
		if (next !== field(form, 'again'))
			return fail(400, { passwordProblem: "The two new passwords aren't the same." });
		try {
			await changePassword(getServerDb(), me.login.id, field(form, 'current'), next, me.sessionId);
		} catch (e) {
			if (e instanceof AuthProblem) return fail(400, { passwordProblem: e.message });
			throw e;
		}
		return { passwordSaved: true };
	},
	/** Sign out another device. */
	device: async ({ request, locals }) => {
		const me = locals.user!;
		const id = Number(field(await request.formData(), 'id'));
		if (!Number.isInteger(id) || id === me.sessionId) error(400, 'Not that one.');
		removeDevice(getServerDb(), me.login.id, id);
		return { deviceRemoved: true };
	}
};
