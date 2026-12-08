/** Small helpers the sign-in pages share. */
import { deviceName } from './device.ts';

/** Where to go after signing in: only a path on this site, never another address. */
export function safeReturn(to: string | null): string {
	return to && to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/\\') ? to : '/';
}

export const deviceOf = (request: Request) => deviceName(request.headers.get('user-agent'));

export const field = (form: FormData, name: string) => String(form.get(name) ?? '');
