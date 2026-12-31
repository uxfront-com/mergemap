import { StoreError } from "@mergemap/sqlite";
import type { LocalStore } from "@mergemap/sqlite";

import { removeBindings } from "./bindings";
import { INTERRUPTED } from "./ending";
import { CommandError } from "./error";
import type { Keychain } from "./keychain";
import { connect, ServiceError } from "./service";
import { isCurrent, readSession, removeSession } from "./session";
import type { Session } from "./session";
import { counted } from "./share-words";
import { untilWhen } from "./times";
import { removeWithheld } from "./withheld-list";

/** What a sign-out needs from outside, for a test to stand in for. */
export interface SignOutTools {
	/** The folder with the command's data. */
	directory: string;
	/** Whether to discard what hasn't been sent without asking. */
	discardUnsent: boolean;
	findKeychain(): Promise<Keychain>;
	/** Opens the store of whoever is signed in, with no other run on it. */
	openStore(): Promise<{ store: LocalStore; session: Session | undefined }>;
	/** Asks a yes or no question. Nothing with no terminal to ask in. */
	ask?: (question: string) => Promise<boolean>;
	say(line: string): void;
	now(): number;
	/** Aborted by Ctrl+C. */
	signal: AbortSignal;
}

/** What signing out would lose, in words, or nothing. */
async function unsentWork({ pending, drafts }: LocalStore): Promise<string | undefined> {
	const { actions, unreadable } = await pending.list();
	const unsent = actions.length + unreadable.length;
	const drafted = await drafts.count();
	const parts = [
		...(unsent > 0 ? [counted(unsent, "unsent action")] : []),
		...(drafted > 0 ? [counted(drafted, "draft")] : []),
	];
	return parts.length === 0 ? undefined : parts.join(" and ");
}

/** Whether the service confirms that the credential has ended. */
async function endAtService(service: string, credential: string | undefined): Promise<boolean> {
	if (credential === undefined) {
		return false;
	}
	try {
		await connect(service).end(credential);
		return true;
	} catch (error) {
		if (error instanceof ServiceError) {
			return false;
		}
		throw error;
	}
}

/** For a sign-in that changed while this sign-out ran, which another terminal can do. */
const changedMeanwhile = (consequence: string): CommandError =>
	new CommandError(
		`The sign-in on this machine changed meanwhile, so the sign-out was stopped. ${consequence} Run \`mergemap sign-out\` again to sign out.`,
	);

async function signOutOf(
	session: Session,
	store: LocalStore,
	keychain: Keychain,
	{ directory, discardUnsent, ask, say, now, signal }: SignOutTools,
): Promise<number> {
	const { name, service, lifetime } = session;
	const unsent = discardUnsent ? undefined : await unsentWork(store);
	if (unsent !== undefined) {
		if (ask === undefined) {
			throw new CommandError(
				`${name} has ${unsent} on this machine, which signing out would delete. To delete them, run \`mergemap sign-out --discard-unsent\`.`,
			);
		}
		if (!(await ask(`${name} has ${unsent} on this machine. Sign out and delete them?`))) {
			say(`Nothing was changed. You're still signed in as ${name}.`);
			return 1;
		}
	}
	const credential = await keychain.read(session, signal);
	signal.throwIfAborted();
	// The question can stay open for long, and the store being held doesn't stop a new sign-in.
	if (!isCurrent(directory, session.credentialId)) {
		throw changedMeanwhile("Nothing was changed.");
	}

	// The session goes last, so after a failure at any step the same command finishes the rest.
	const hasEnded = await endAtService(service, credential);
	const asked = now();
	await keychain.remove(session, signal);
	if (!isCurrent(directory, session.credentialId)) {
		throw changedMeanwhile("Your work is still here.");
	}
	await store.erase({ discardUnsent: true });
	removeBindings(directory);
	removeWithheld(directory);
	if (!removeSession(directory, session)) {
		throw changedMeanwhile("You're still signed in, and the work is removed.");
	}
	if (hasEnded) {
		say(`Signed out. The work of ${name} is removed from this machine.`);
		return 0;
	}
	say(
		`Signed out on this machine, and the work of ${name} is removed from it. ${service} couldn't confirm that the sign-in has ended there, so it can last until ${untilWhen(asked, lifetime)}.`,
	);
	return 1;
}

/** Signs out whoever is signed in, and removes their work from the machine. Gives the exit code. */
export async function signOut(tools: SignOutTools): Promise<number> {
	const nobody = () => {
		tools.say("Nobody is signed in on this machine.");
		return 0;
	};
	if (readSession(tools.directory) === undefined) {
		return nobody();
	}
	const keychain = await tools.findKeychain();
	const { store, session } = await tools.openStore().catch((error: unknown) => {
		throw error instanceof StoreError && error.code === "busy"
			? new CommandError(
					"A review is still open. Close it, then run `mergemap sign-out` again. Nothing was changed.",
					{ cause: error },
				)
			: error;
	});
	try {
		return session === undefined ? nobody() : await signOutOf(session, store, keychain, tools);
	} catch (error) {
		if (tools.signal.aborted) {
			tools.say("The sign-out was stopped. Run `mergemap sign-out` again to finish it.");
			return INTERRUPTED;
		}
		throw error;
	} finally {
		await store.close();
	}
}
