/** The signed-in device's cookie. */
import type { Cookies } from '@sveltejs/kit';
import { SESSION_DAYS } from './auth.ts';

export const SESSION_COOKIE = 'tanuki_session';

/** Secure only on HTTPS, so signing in still works over plain http on a home network. */
export function setSessionCookie(cookies: Cookies, url: URL, token: string) {
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		maxAge: SESSION_DAYS * 24 * 60 * 60
	});
}

export function clearSessionCookie(cookies: Cookies) {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}
