import { randomUUID } from "node:crypto";

import { INTERRUPTED } from "./ending";
import { CommandError } from "./error";
import type { ItemName, Keychain } from "./keychain";
import { connect, readAddress, ServiceError } from "./service";
import type { Account, DeviceCode, Failure, Grant, Service } from "./service";
import { claimSession, moveEarlierWork, readSession, replaceSession } from "./session";
import type { Session } from "./session";
import { untilWhen } from "./times";

const MS_PER_SECOND = 1000;
/** What `slow_down` adds to the interval: https://www.rfc-editor.org/rfc/rfc8628#section-3.5. */
const SLOWER_BY_S = 5;
/** The wait before the service has given an interval, as the same section says. */
const FIRST_WAIT_S = 5;

/** What a sign-in needs from outside, for a test to stand in for. */
export interface SignInTools {
	/** The folder with the command's data. */
	directory: string;
	/** `MERGEMAP_SERVICE`, as it was given. */
	address: string | undefined;
	findKeychain(): Promise<Keychain>;
	/** Opens a page in the browser. Nothing with `--no-open`. */
	open?: (page: string) => Promise<void>;
	/** Asks a yes or no question. Nothing with no terminal to ask in. */
	ask?: (question: string) => Promise<boolean>;
	say(line: string): void;
	now(): number;
	/** Waits, or fails once the signal is aborted. */
	wait(ms: number, signal: AbortSignal): Promise<void>;
	/** Aborted by Ctrl+C. */
	signal: AbortSignal;
}

const again = "Run `mergemap sign-in` to try again.";

/** What to tell a person about each failure that ends a sign-in. */
const sentences: Record<Failure, string> = {
	access_denied: `The sign-in was refused in the browser. ${again}`,
	expired_token: "The code ran out before it was approved. Run `mergemap sign-in` for a new one.",
	invalid_grant: `The service no longer knows this code, perhaps since it was used already. ${again}`,
	invalid_client:
		"The service doesn't accept this version of Mergemap. Update Mergemap, then sign in again.",
	invalid_request:
		"The service couldn't read the request. Check that MERGEMAP_SERVICE is a Mergemap service, and update Mergemap.",
	temporarily_unavailable:
		"The service has too many sign-ins waiting. Try `mergemap sign-in` again in a few minutes.",
	unreachable:
		"The service can't be reached. Check your connection and MERGEMAP_SERVICE, then run `mergemap sign-in` again.",
	unauthorized: `The service refused the new sign-in. ${again}`,
	unexpected: `The service had a problem and couldn't finish the sign-in. ${again}`,
	// The three that a poll waits for can still answer another request.
	rate_limited: "The service has too many requests. Run `mergemap sign-in` again in a minute.",
	authorization_pending: `The service had a problem and couldn't finish the sign-in. ${again}`,
	slow_down: "The service has too many requests. Run `mergemap sign-in` again in a minute.",
};

const failureOf = (error: unknown): Failure | undefined =>
	error instanceof ServiceError ? error.failure : undefined;

/** Asks for a code, for as long as the service says to wait. */
async function requestCode(service: Service, tools: SignInTools): Promise<DeviceCode> {
	for (;;) {
		try {
			return await service.requestCode(tools.signal);
		} catch (error) {
			if (!(error instanceof ServiceError && error.failure === "rate_limited")) {
				throw error;
			}
			const wait = error.retryAfter ?? FIRST_WAIT_S;
			tools.say(`The service is busy. Trying again in ${wait} seconds.`);
			await tools.wait(wait * MS_PER_SECOND, tools.signal);
		}
	}
}

/** Polls until the person has approved the code, and gives the credential. */
async function awaitApproval(
	service: Service,
	{ deviceCode, interval: first, lifetime }: DeviceCode,
	{ now, wait, signal }: SignInTools,
): Promise<Grant> {
	const deadline = now() + lifetime * MS_PER_SECOND;
	let interval = first;
	let next = interval;
	for (;;) {
		await wait(Math.min(next * MS_PER_SECOND, deadline - now()), signal);
		if (now() >= deadline) {
			throw new ServiceError("expired_token");
		}
		try {
			// Ctrl+C doesn't cut this short: the answer may hold a credential, which then has to end.
			return await service.exchange(deviceCode);
		} catch (error) {
			const failure = failureOf(error);
			if (failure === "slow_down") {
				interval += SLOWER_BY_S;
			} else if (failure !== "authorization_pending" && failure !== "rate_limited") {
				throw error;
			}
			next = (error instanceof ServiceError ? error.retryAfter : undefined) ?? interval;
		}
	}
}

/** Gets a credential that the person approved, with a new code when one runs out and they ask. */
async function getCredential(service: Service, tools: SignInTools): Promise<Grant> {
	const { say, open, ask } = tools;
	for (;;) {
		try {
			const code = await requestCode(service, tools);
			say(`Open ${code.page} and enter the code ${code.userCode}`);
			say("Waiting for you to approve it. Press Ctrl+C to stop.");
			await open?.(code.pageWithCode);
			return await awaitApproval(service, code, tools);
		} catch (error) {
			const canRetry = failureOf(error) === "expired_token" && ask !== undefined;
			if (!canRetry || !(await ask("The code ran out. Get a new one?"))) {
				throw error;
			}
		}
	}
}

/** Whether the machine's sign-in still holds. Finishes what an earlier run left. */
async function checkEarlier(
	earlier: Session,
	service: Service,
	keychain: Keychain,
	{ directory, say, signal }: SignInTools,
): Promise<"holds" | "unknown" | "ended"> {
	const credential = await keychain.read(earlier, signal);
	if (credential === undefined) {
		return "ended";
	}
	try {
		await service.account(credential, signal);
	} catch (error) {
		if (failureOf(error) === "unauthorized") {
			return "ended";
		}
		if (failureOf(error) === undefined || signal.aborted) {
			throw error;
		}
		say(
			`You're signed in as ${earlier.name} on this machine, but ${earlier.service} couldn't confirm it. Try again later.`,
		);
		return "unknown";
	}
	say(
		`You're already signed in as ${earlier.name}. To use another account, run \`mergemap sign-out\` first.`,
	);
	await moveEarlierWork(directory, earlier, say);
	return "holds";
}

/** Ends a credential that no sign-in came of, and removes it from the keychain. */
async function giveUp(
	service: Service,
	keychain: Keychain,
	item: ItemName,
	{ credential, lifetime }: Grant,
	{ say, now }: SignInTools,
): Promise<void> {
	try {
		await service.end(credential);
	} catch {
		say(
			`The service couldn't confirm that the unfinished sign-in has ended. It can last there until ${untilWhen(now(), lifetime)}.`,
		);
	}
	await keychain.remove(item);
}

const otherAccount = (earlier: Session, { name }: Account): CommandError =>
	new CommandError(
		`You approved the code as ${name}, and this machine has the work of ${earlier.name}. Run \`mergemap sign-out\` first to change accounts, or sign in as ${earlier.name}.`,
	);

function lost(directory: string): CommandError {
	const winner = readSession(directory);
	return new CommandError(
		winner === undefined
			? `Someone signed out on this machine meanwhile, so this sign-in was stopped. ${again}`
			: `${winner.name} signed in on this machine meanwhile, so this sign-in was stopped. Run \`mergemap sign-out\` first to change accounts.`,
	);
}

/** Saves a new credential and says whose it is. When anything fails, nothing of it stays. */
async function keep(
	grant: Grant,
	origin: string,
	earlier: Session | undefined,
	service: Service,
	keychain: Keychain,
	tools: SignInTools,
): Promise<Session> {
	const { directory, signal } = tools;
	const item = { service: origin, credentialId: randomUUID() };
	try {
		// The workspace's name can change, so the session has none.
		const { workspaceName: _, ...account } = await service.account(grant.credential, signal);
		if (earlier !== undefined && account.accountId !== earlier.accountId) {
			throw otherAccount(earlier, account);
		}
		await keychain.save(item, grant.credential, signal);
		signal.throwIfAborted();
		const { lifetime } = grant;
		const session: Session =
			earlier === undefined
				? { ...account, ...item, lifetime, movesLocal: true }
				: { ...earlier, ...item, lifetime, name: account.name };
		const isOurs =
			earlier === undefined
				? claimSession(directory, session)
				: replaceSession(directory, earlier.credentialId, session);
		if (!isOurs) {
			throw lost(directory);
		}
		return session;
	} catch (error) {
		await giveUp(service, keychain, item, grant, tools);
		throw error;
	}
}

async function run(tools: SignInTools): Promise<number> {
	const { directory, say, signal } = tools;
	const earlier = readSession(directory);
	const given = tools.address ? readAddress(tools.address) : undefined;
	if (earlier !== undefined && given !== undefined && given !== earlier.service) {
		throw new CommandError(
			`You're signed in as ${earlier.name} at ${earlier.service}. Run \`mergemap sign-out\` first to sign in at ${given}.`,
		);
	}
	const origin = given ?? earlier?.service;
	if (origin === undefined) {
		throw new CommandError(
			"Mergemap doesn't know which service to sign in to. Set MERGEMAP_SERVICE to its address, like https://mergemap.example.",
		);
	}
	const service = connect(origin);
	const keychain = await tools.findKeychain();
	if (earlier !== undefined) {
		const state = await checkEarlier(earlier, service, keychain, tools);
		if (state !== "ended") {
			return state === "holds" ? 0 : 1;
		}
		say(
			`Your sign-in as ${earlier.name} has ended. Sign in again to go on. Your work is still on this machine.`,
		);
	}
	await keychain.check(origin, signal);

	const grant = await getCredential(service, tools);
	const session = await keep(grant, origin, earlier, service, keychain, tools);
	say(`Signed in as ${session.name}.`);
	try {
		if (earlier !== undefined) {
			await keychain.remove(earlier);
		}
		await moveEarlierWork(directory, session, say);
	} catch (error) {
		// The sign-in is done all the same, and the next run moves the work.
		if (!(error instanceof CommandError)) {
			throw error;
		}
		say(error.message);
	}
	return 0;
}

/** Signs a person in, with a code they approve in the browser. Gives the exit code. */
export async function signIn(tools: SignInTools): Promise<number> {
	try {
		return await run(tools);
	} catch (error) {
		if (tools.signal.aborted) {
			tools.say("The sign-in was stopped.");
			return INTERRUPTED;
		}
		const failure = failureOf(error);
		throw failure === undefined ? error : new CommandError(sentences[failure], { cause: error });
	}
}
