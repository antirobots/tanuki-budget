import { fail, redirect } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/client.ts';
import { NothingToUndo, redo, undo } from '#lib/server/undo.ts';
import type { Actions } from './$types';

/** Undo and redo, posted from the buttons in the sidebar (or Ctrl+Z / Ctrl+Shift+Z). */
export const actions: Actions = {
	undo: () => run(undo),
	redo: () => run(redo)
};

function run(what: typeof undo) {
	try {
		return { done: what(getDb()) };
	} catch (e) {
		if (e instanceof NothingToUndo) return fail(400, { message: e.message });
		throw e;
	}
}

export const load = () => redirect(303, '/');
