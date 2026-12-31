import { randomUUID } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { moveStore, openStore, StoreError } from "@mergemap/sqlite";
import type { LocalStore, StoreLocation } from "@mergemap/sqlite";

import { CommandError } from "./error";
import { LOCAL } from "./local-host";
import { readAddress } from "./service";
import type { Account } from "./service";

/**
 * Who is signed in on this machine. It's a file of its own, so that a review needs neither the
 * service nor the keychain, and it never holds the credential.
 */
export interface Session extends Account {
	/** The origin of the service that issued the credential. */
	service: string;
	/** Names the credential's item in the keychain. Each sign-in has its own. */
	credentialId: string;
	/** How many seconds the credential lasts without being used. */
	lifetime: number;
	/** Whether the work from before the sign-in still has to move to the account. */
	movesLocal: boolean;
}

const OWNER_ONLY_FOLDER = 0o700;
const OWNER_ONLY_FILE = 0o600;
const uuid = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

const pathIn = (directory: string): string => join(directory, "session.json");

const isMissing = (error: unknown): boolean =>
	error instanceof Error && "code" in error && error.code === "ENOENT";

const isTaken = (error: unknown): boolean =>
	error instanceof Error && "code" in error && error.code === "EEXIST";

function isSession(value: Partial<Session> | null): value is Session {
	return (
		typeof value?.service === "string" &&
		readAddress(value.service) === value.service &&
		uuid.test(String(value.credentialId)) &&
		typeof value.accountId === "string" &&
		typeof value.workspaceId === "string" &&
		typeof value.name === "string" &&
		typeof value.lifetime === "number" &&
		typeof value.movesLocal === "boolean"
	);
}

/**
 * Who is signed in, or nothing when nobody is.
 *
 * @throws CommandError when the file isn't one that a sign-in wrote.
 */
export function readSession(directory: string): Session | undefined {
	const path = pathIn(directory);
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		if (isMissing(error)) {
			return undefined;
		}
		throw error;
	}
	try {
		const session: Partial<Session> | null = JSON.parse(text);
		if (isSession(session)) {
			return session;
		}
	} catch {
		// Text that isn't JSON, or has a wrong address, gets the same answer as any other wrong file.
	}
	throw new CommandError(
		`${path} says who is signed in, and it's damaged. Remove it, then run \`mergemap sign-in\`. Your work stays on this machine.`,
	);
}

/** Writes a session beside its place, whole, for `place` to put it there in one step. */
function writeThen(directory: string, session: Session, place: (written: string) => void): void {
	mkdirSync(directory, { recursive: true, mode: OWNER_ONLY_FOLDER });
	const written = `${pathIn(directory)}.${randomUUID()}`;
	try {
		writeFileSync(written, `${JSON.stringify(session)}\n`, { mode: OWNER_ONLY_FILE });
		place(written);
	} finally {
		rmSync(written, { force: true });
	}
}

/** Makes a session the machine's own. Says no, and changes nothing, when there is one already. */
export function claimSession(directory: string, session: Session): boolean {
	try {
		// A link fails when its name is taken, where a rename would replace the other sign-in.
		writeThen(directory, session, (written) => linkSync(written, pathIn(directory)));
		return true;
	} catch (error) {
		if (isTaken(error)) {
			return false;
		}
		throw error;
	}
}

/** Whether whoever has this credential is still the one signed in. */
export const isCurrent = (directory: string, credentialId: string): boolean =>
	readSession(directory)?.credentialId === credentialId;

/** Puts a session in the place of the one with this credential. Says no when that one is gone. */
export function replaceSession(directory: string, credentialId: string, session: Session): boolean {
	if (!isCurrent(directory, credentialId)) {
		return false;
	}
	writeThen(directory, session, (written) => renameSync(written, pathIn(directory)));
	return true;
}

/** Forgets who is signed in. Says no, and changes nothing, when that isn't this session any more. */
export function removeSession(directory: string, { credentialId }: Session): boolean {
	if (!isCurrent(directory, credentialId)) {
		return false;
	}
	rmSync(pathIn(directory));
	return true;
}

/** Where the work of whoever is signed in is, or of nobody. */
export const storeOf = (directory: string, session: Session | undefined): StoreLocation => ({
	directory,
	accountId: session?.accountId ?? LOCAL,
	workspaceId: session?.workspaceId ?? LOCAL,
});

/**
 * Gives the work from before the sign-in to the account, unless that is done.
 *
 * @throws CommandError while a review is still open on that work.
 */
export async function moveEarlierWork(
	directory: string,
	session: Session,
	say: (line: string) => void,
): Promise<void> {
	if (!session.movesLocal) {
		return;
	}
	let result;
	try {
		result = await moveStore(storeOf(directory, undefined), storeOf(directory, session));
	} catch (error) {
		if (error instanceof StoreError && error.code === "busy") {
			throw new CommandError(
				"A review from before you signed in is still open. Close it, then run `mergemap` again to move its work to your account.",
				{ cause: error },
			);
		}
		throw error;
	}
	if (result === "occupied") {
		say(
			`${session.name} already has work on this machine, so the work done while signed out stays apart. It shows again after you sign out.`,
		);
	}
	replaceSession(directory, session.credentialId, { ...session, movesLocal: false });
}

/** Opens the work of whoever is signed in, or of nobody, and says whose it is. */
export async function openCurrentStore(
	directory: string,
	say: (line: string) => void,
	options?: { alone: boolean },
): Promise<{ store: LocalStore; session: Session | undefined }> {
	for (;;) {
		const session = readSession(directory);
		if (session !== undefined) {
			await moveEarlierWork(directory, session, say);
		}
		const store = await openStore(storeOf(directory, session), options);
		// The store may have been awaited while someone signed in or out.
		if (readSession(directory)?.credentialId === session?.credentialId) {
			return { store, session };
		}
		await store.close();
	}
}
