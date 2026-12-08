/** Shared behaviour for the app's forms. */
import type { SubmitFunction } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import { page } from '$app/state';

/**
 * The address for page action `name` that keeps where you are ("?month=2026-12",
 * "?page=2"). A plain "?/name" drops it, and SvelteKit then takes you to the address
 * without it: back to this month, or to page 1.
 */
export function act(name: string): string {
	const q = new URLSearchParams(page.url.search);
	for (const k of [...q.keys()]) if (k.startsWith('/')) q.delete(k);
	const rest = q.toString();
	return `?${rest ? `${rest}&` : ''}/${name}`;
}

export interface FormState {
	busy: boolean;
	/** Shown when a submission didn't go through. */
	problem: string | null;
}

/**
 * Submit a form in the background and keep what's on screen (typed text, open menus).
 * If the request fails (the network dropped, or the server hit an error) say so on the
 * page instead of replacing it with an error page. `after` runs once the page is fresh.
 */
export function keepPage(
	state: FormState,
	after?: (action: URL, ok: boolean) => void
): SubmitFunction {
	return ({ action }) => {
		state.busy = true;
		state.problem = null;
		return async ({ result, update }) => {
			try {
				if (result.type === 'error') {
					console.error(result.error);
					state.problem =
						"That didn't go through: Tanuki couldn't be reached or hit a problem. Check what's shown and try again.";
					await invalidateAll().catch(() => {});
				} else
					// Stay on this page (this month, this page of an account) rather than
					// going to the address the form posted to.
					await update({ reset: false, navigate: false });
				after?.(action, result.type === 'success' || result.type === 'redirect');
			} finally {
				state.busy = false;
			}
		};
	};
}
