import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const OWNER_ONLY_FOLDER = 0o700;
const OWNER_ONLY_FILE = 0o600;

/**
 * Writes a file that only its owner can read, beside its place and whole, so nobody ever finds a
 * part of one.
 *
 * @param place Puts it in its place in one step. It replaces what is there, by default.
 */
export function writeOwnerOnly(
	path: string,
	text: string,
	place: (written: string) => void = (written) => renameSync(written, path),
): void {
	mkdirSync(dirname(path), { recursive: true, mode: OWNER_ONLY_FOLDER });
	const written = `${path}.${randomUUID()}`;
	try {
		writeFileSync(written, text, { mode: OWNER_ONLY_FILE });
		place(written);
	} finally {
		rmSync(written, { force: true });
	}
}
