import type { UploadedFile } from './importer.ts';

/** The files from an upload form's `files` field, read into memory. */
export function uploadedFiles(form: FormData): File[] {
	return form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
}

export function readUploads(files: File[]): Promise<UploadedFile[]> {
	return Promise.all(
		files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))
	);
}
