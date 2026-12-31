import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Anchor } from "@mergemap/contracts";
import { temporaryFolder } from "@mergemap/git/test-support";
import { openStore } from "@mergemap/sqlite";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { findKeychain } from "./keychain";
import { readSession, replaceSession, storeOf } from "./session";
import type { Session } from "./session";
import { signIn } from "./sign-in";
import type { SignInTools } from "./sign-in";
import {
	ada,
	CODE_PATH,
	eve,
	makeKeychain,
	ME_PATH,
	refusal,
	refuseRealKeychain,
	SIGN_OUT_PATH,
	startService,
	TOKEN_PATH,
} from "./test-support";
import type { FakeKeychain, FakeService } from "./test-support";

let directory: string;
let keychain: FakeKeychain;
let service: FakeService;
let said: Array<string>;
let waits: Array<number>;
let clock: number;
let stopping: AbortController;

beforeEach(async () => {
	directory = join(temporaryFolder(), "data");
	keychain = makeKeychain();
	service = await startService({ interval: 5 });
	[said, waits, clock] = [[], [], Date.UTC(2026, 0, 5)];
	stopping = new AbortController();
	refuseRealKeychain(keychain.bin, keychain);
	vi.stubEnv("PATH", keychain.bin);
});
afterEach(() => {
	vi.unstubAllEnvs();
});

/** Signs in with a clock that only its own waits move. */
const run = (more: Partial<SignInTools> = {}): Promise<number> =>
	signIn({
		directory,
		address: service.origin,
		findKeychain: () => findKeychain(() => {}, "darwin"),
		say: (line) => said.push(line),
		now: () => clock,
		async wait(ms, signal) {
			signal.throwIfAborted();
			waits.push(ms / 1000);
			clock += ms;
		},
		signal: stopping.signal,
		...more,
	});

const output = (): string => said.join("\n");
const expectNothingKept = () => {
	expect(keychain.secrets()).toEqual([]);
	expect(readSession(directory)).toBeUndefined();
};

test("C1: opens the page with the code once, and prints the page and the code", async () => {
	service.approveAll(ada);
	const opened: Array<string> = [];

	expect(await run({ open: async (page) => void opened.push(page) })).toBe(0);

	expect(opened).toEqual([`${service.origin}/device?user_code=CODE-1`]);
	expect(output()).toContain(`Open ${service.origin}/device and enter the code CODE-1`);
	expect(output()).toContain("Signed in as Ada.");
	service.endAll();
	expect(await run({ open: async (page) => void opened.push(page) })).toBe(0);
	expect(opened.slice(1)).toEqual([`${service.origin}/device?user_code=CODE-2`]);
});

test("C1: with nothing to open a page with, what is printed is enough", async () => {
	service.approveAll(ada);
	expect(await run()).toBe(0);
	expect(output()).toContain("CODE-1");
});

const busy = (wait: string) => ({
	...refusal("rate_limited", 429),
	headers: { "retry-after": wait },
});

test.each([
	["", "ada@example.test"],
	["Ada\r\n  Lovelace", "Ada Lovelace"],
])("C2: the name %j shows as %s", async (name, shown) => {
	service.approveAll(ada);
	const user = { id: ada.id, name, email: "ada@example.test" };
	service.plan(ME_PATH, { status: 200, body: { user, workspace: { id: "workspace_ada" } } });
	expect(await run()).toBe(0);
	expect(said).toContain(`Signed in as ${shown}.`);
});

test("C3: waits the interval, 5 seconds more after slow_down, and what Retry-After says", async () => {
	service.approveAll(ada);
	service.plan(TOKEN_PATH, refusal("slow_down"), busy("42"), refusal("authorization_pending"));

	expect(await run()).toBe(0);

	expect(waits).toEqual([5, 10, 42, 10]);
});

test("C3: a Retry-After that says nothing usable leaves the interval, also for the code", async () => {
	service.approveAll(ada);
	service.plan(CODE_PATH, busy("7"), busy("soon"), { status: 429 });
	service.plan(TOKEN_PATH, busy("-1"), busy("0"), busy("99999999999"), busy("1.5"));

	expect(await run()).toBe(0);

	expect(waits).toEqual([7, 5, 5, 5, 5, 5, 5, 5]);
});

test.each([
	["access_denied", "refused in the browser"],
	["expired_token", "ran out before it was approved"],
	["invalid_grant", "no longer knows this code"],
	["invalid_client", "Update Mergemap"],
	["invalid_request", "couldn't read the request"],
	["temporarily_unavailable", "in a few minutes"],
])("C4: %s ends the sign-in, says what to do and keeps nothing", async (error, sentence) => {
	service.plan(TOKEN_PATH, refusal(error));
	await expect(run()).rejects.toMatchObject({
		name: "CommandError",
		message: expect.stringContaining(sentence),
	});
	expectNothingKept();
});

test("C4: a 500 and a service that is gone each end the sign-in and keep nothing", async () => {
	service.plan(TOKEN_PATH, { status: 500, body: { code: "internal_error", message: "No." } });
	await expect(run()).rejects.toThrow("The service had a problem");
	expectNothingKept();

	await service.stop();
	await expect(run()).rejects.toThrow("The service can't be reached. Check your connection");
	expectNothingKept();
});

test("C4: a code that ran out can be followed by a new one", async () => {
	service.plan(TOKEN_PATH, refusal("expired_token"), refusal("expired_token"));
	const answers = [true, false];
	const questions: Array<string> = [];
	const ask = async (question: string) => {
		questions.push(question);
		return answers.shift() ?? false;
	};

	await expect(run({ ask })).rejects.toThrow("ran out");

	expect(questions).toEqual([
		"The code ran out. Get a new one?",
		"The code ran out. Get a new one?",
	]);
	expect(output()).toContain("CODE-2");
	expectNothingKept();
	service.plan(TOKEN_PATH, refusal("expired_token"));
	service.approveAll(ada);
	answers.push(true);
	expect(await run({ ask })).toBe(0);
});

test("C4: a code runs out by the clock too, when the service never says so", async () => {
	await expect(run()).rejects.toThrow("ran out");
	expect(waits.reduce((sum, wait) => sum + wait)).toBe(600);
	expectNothingKept();
});

const good = {
	device_code: "a",
	user_code: "CODE",
	expires_in: 600,
	interval: 5,
};
test("C4: an answer of the wrong shape counts as a problem of the service", async () => {
	const pages = {
		verification_uri: `${service.origin}/device`,
		verification_uri_complete: `${service.origin}/device`,
	};
	const wrong = [
		"not JSON",
		"null",
		"[]",
		{},
		{ ...good, ...pages, user_code: "a\u001B[2J" },
		{ ...good, ...pages, device_code: undefined },
		{ ...good, ...pages, interval: 0 },
		{ ...good, ...pages, interval: 1e12 },
		{ ...good, ...pages, expires_in: "600" },
		{ ...good, ...pages, verification_uri: undefined },
		{ ...good, ...pages, verification_uri: "/device" },
	];
	for (const body of wrong) {
		service.plan(CODE_PATH, { status: 200, body });
		await expect(run(), JSON.stringify(body)).rejects.toThrow("The service had a problem");
	}
	for (const access_token of [undefined, "", 'a"b', "a\nb", "a b", "x".repeat(1025)]) {
		service.plan(TOKEN_PATH, { status: 200, body: { access_token, expires_in: 60 } });
		await expect(run(), access_token).rejects.toThrow("The service had a problem");
	}
	for (const expires_in of [undefined, 0, 1e12]) {
		service.plan(TOKEN_PATH, { status: 200, body: { access_token: "abc", expires_in } });
		await expect(run(), String(expires_in)).rejects.toThrow("The service had a problem");
	}
	const [user, workspace] = [{ id: "a", name: "Ada" }, { id: "w" }];
	service.approveAll(ada);
	for (const body of [
		{ user },
		{ user: { name: "Ada" }, workspace },
		{ user: { id: "a" }, workspace },
	]) {
		service.plan(ME_PATH, { status: 200, body });
		await expect(run(), JSON.stringify(body)).rejects.toThrow("The service had a problem");
	}
	expectNothingKept();
});

/** The address of a server that tells of each request and never answers one. */
async function silentService(asked = () => {}): Promise<string> {
	const server = createServer(asked);
	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", resolve);
	});
	onTestFinished(() => {
		server.closeAllConnections();
		server.close();
	});
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("C4: a request that gets no answer ends after 10 seconds", async () => {
	const address = await silentService();
	const limits: Array<number> = [];
	const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
		limits.push(ms);
		return AbortSignal.abort();
	});
	try {
		await expect(run({ address })).rejects.toThrow("can't be reached");
	} finally {
		timeout.mockRestore();
	}
	expect(limits).toEqual([10_000]);
});

test("C5: Ctrl+C doesn't wait for a service that is slow to give a code", async () => {
	const asked = vi.fn();
	const address = await silentService(asked);
	const running = run({ address });
	await vi.waitFor(() => expect(asked).toHaveBeenCalled(), 5000);
	stopping.abort();
	const slow = sleep(3000).then(() => "still waiting");
	expect(await Promise.race([running, slow])).toBe(130);
});

test("C5: when the account can't be read, the new credential is ended and removed", async () => {
	service.approveAll(ada);
	for (const reply of [{ status: 500 }, { status: 200, body: { user: null } }, { status: 429 }]) {
		service.plan(ME_PATH, reply);
		await expect(run()).rejects.toMatchObject({ name: "CommandError" });
		expect(service.accepts(service.issued.at(-1) ?? "")).toBe(false);
		expectNothingKept();
	}
	service.plan(ME_PATH, { status: 500 });
	service.plan(SIGN_OUT_PATH, { status: 500 });
	await expect(run()).rejects.toMatchObject({ name: "CommandError" });
	expect(output()).toMatch(/couldn't confirm .* until January 1\d, 2026/);
	expectNothingKept();
});

/** A keychain that is saved to just as Ctrl+C is pressed. */
const stopAtSave = async () => {
	const real = await findKeychain(() => {}, "darwin");
	return {
		...real,
		async save(...given: Parameters<typeof real.save>) {
			await real.save(...given);
			stopping.abort();
		},
	};
};

test("C5: Ctrl+C before the sign-in is done keeps nothing, and ends the credential", async () => {
	service.approveAll(ada);

	expect(await run({ findKeychain: stopAtSave })).toBe(130);

	expect(service.issued.map(service.accepts)).toEqual([false]);
	expectNothingKept();
});

test("C7: a keychain that takes nothing stops the sign-in before the service hears of it", async () => {
	keychain.setMode("fail");
	await expect(run()).rejects.toThrow("the macOS Keychain: `security` failed");
	expect(service.requests).toEqual([]);
});

test("C9: only an HTTPS origin, or this machine, is an address to sign in to", async () => {
	for (const address of [
		"http://example.test",
		"ftp://example.test",
		"https://example.test/path",
		"https://example.test/?a",
		"https://example.test/#a",
		"https://ada@example.test",
		"https://ada:secret@example.test",
		'https://a"b.test',
		"http://127.0.0.1.example.test",
		"example.test",
		"nothing",
	]) {
		await expect(run({ address }), address).rejects.toMatchObject({ name: "CommandError" });
	}
	for (const address of [undefined, ""]) {
		await expect(run({ address })).rejects.toThrow("Set MERGEMAP_SERVICE");
	}
	expect([service.requests, keychain.calls()]).toEqual([[], []]);
	service.approveAll(ada);
	// It's taken, and then its page is on what counts as another address.
	const localhost = service.origin.replace("127.0.0.1", "LOCALHOST");
	await expect(run({ address: localhost })).rejects.toThrow("on another address");
});

test("C9: a page on another address is never opened", async () => {
	const open = vi.fn(async () => {});
	const page = `${service.origin}/device`;
	for (const pages of [
		{ verification_uri: "https://evil.test/device", verification_uri_complete: page },
		{ verification_uri: page, verification_uri_complete: "https://evil.test/device" },
		{ verification_uri: page, verification_uri_complete: "javascript:alert(1)" },
	]) {
		service.plan(CODE_PATH, { status: 200, body: { ...good, ...pages } });
		await expect(run({ open })).rejects.toThrow("on another address");
	}
	expect(open).not.toHaveBeenCalled();
	expect(output()).not.toContain("evil");
	expectNothingKept();
});

test("C9: a redirect gets no credential", async () => {
	const other = await startService();
	service.approveAll(ada);
	service.plan(ME_PATH, { status: 307, headers: { location: `${other.origin}${ME_PATH}` } });

	await expect(run()).rejects.toThrow("can't be reached");

	expect(other.requests).toEqual([]);
	expectNothingKept();
});

test("C8: someone who is signed in is told so, and the service is asked with their credential", async () => {
	service.approveAll(ada);
	await run();
	said = [];
	service.requests.length = 0;

	expect(await run({ address: undefined })).toBe(0);

	expect(output()).toContain("already signed in as Ada");
	expect(service.paths()).toEqual([ME_PATH]);
	expect(service.requests[0]?.headers.authorization).toBe(`Bearer ${service.issued[0]}`);
	const other = await startService();
	await expect(run({ address: other.origin })).rejects.toThrow("`mergemap sign-out` first");
	expect(other.requests).toEqual([]);

	service.plan(ME_PATH, { status: 500 });
	expect(await run()).toBe(1);
	expect(output()).toContain("couldn't confirm it");
	expect(readSession(directory)?.name).toBe("Ada");
});

test("C16: an ended sign-in can be renewed by the same person only", async () => {
	service.approveAll(ada);
	await run();
	const before = readSession(directory);
	service.endAll();
	service.approveAll(eve);

	await expect(run()).rejects.toThrow("approved the code as Eve");

	expect(readSession(directory)).toEqual(before);
	expect(service.accepts(service.issued[1] ?? "")).toBe(false);
	expect(keychain.secrets()).toEqual([service.issued[0]]);

	service.approveAll(ada);
	expect(await run()).toBe(0);
	expect(output()).toContain("Your sign-in as Ada has ended");
	expect(keychain.secrets()).toEqual([service.issued[2]]);
	expect(readSession(directory)?.credentialId).not.toBe(before?.credentialId);

	keychain.empty();
	expect(await run()).toBe(0);
	expect(keychain.secrets()).toEqual([service.issued[3]]);
});

test("C8: of two sign-ins at once the second one ends only its own credential", async () => {
	service.approveAll(ada);
	let first: Promise<number> | undefined;
	// The second sign-in is approved while the first goes from its code to its end.
	const second = run({
		async wait() {
			first ??= run();
			await first;
			service.approveAll(eve);
		},
	});

	await expect(second).rejects.toThrow("Ada signed in on this machine meanwhile");

	expect(service.issued.map(service.accepts)).toEqual([true, false]);
	expect(keychain.secrets()).toEqual([service.issued[0]]);
	expect(readSession(directory)?.name).toBe("Ada");
	expect(readdirSync(directory).filter((name) => name.includes("session"))).toEqual([
		"session.json",
	]);
});

test("C16: a renewal gives way to another one, and to a sign-out, that came first", async () => {
	service.approveAll(ada);
	await run();
	service.endAll();
	let first: Promise<number> | undefined;
	const second = run({
		async wait() {
			first ??= run();
			await first;
		},
	});
	await expect(second).rejects.toThrow("Ada signed in on this machine meanwhile");
	expect(service.issued.map(service.accepts)).toEqual([false, true, false]);
	expect(keychain.secrets()).toEqual([service.issued[1]]);

	service.endAll();
	const third = run({ wait: async () => rmSync(join(directory, "session.json")) });
	await expect(third).rejects.toThrow("Someone signed out on this machine meanwhile");
	expect(readSession(directory)).toBeUndefined();
});

/** Keeps a draft in the store of a session, or of nobody. */
async function draftIn(session?: Session): Promise<void> {
	const store = await openStore(storeOf(directory, session));
	const anchor: Anchor = {
		comparisonId: "cmp_1",
		fileId: "file_a",
		blob: "2".repeat(40),
		state: "current",
		target: { kind: "file" },
	};
	const scope = { reviewId: "rev_1", reviewerId: "local", comparisonId: "cmp_1" };
	await store.drafts.keep(scope, { anchor, body: "Why?" });
	await store.close();
}

/** Signs in, with work from before that a review kept from moving. */
async function signInWithWaitingWork(): Promise<Session> {
	service.approveAll(ada);
	await run();
	const session = readSession(directory);
	if (session === undefined) {
		throw new Error("Nobody is signed in.");
	}
	replaceSession(directory, session.credentialId, { ...session, movesLocal: true });
	await draftIn();
	said = [];
	return session;
}

const draftsOf = async (session?: Session): Promise<number> => {
	const store = await openStore(storeOf(directory, session));
	const drafts = await store.drafts.count();
	await store.close();
	return drafts;
};

test("C11: signing in again moves the work that an earlier sign-in left waiting", async () => {
	const session = await signInWithWaitingWork();
	expect(await run()).toBe(0);
	expect(output()).toContain("already signed in");
	expect([await draftsOf(session), await draftsOf()]).toEqual([1, 0]);
});

test("C11: a renewal moves that work too, and takes the account's new name", async () => {
	const session = await signInWithWaitingWork();
	service.endAll();
	service.approveAll({ ...ada, name: "Ada Lovelace" });
	expect(await run()).toBe(0);
	expect(readSession(directory)).toMatchObject({ name: "Ada Lovelace", movesLocal: false });
	expect([await draftsOf(session), await draftsOf()]).toEqual([1, 0]);
});

test("C11: work of both stays apart, and the person is told", async () => {
	const session = await signInWithWaitingWork();
	await draftIn(session);
	expect(await run()).toBe(0);
	expect(output()).toContain("shows again after you sign out");
	expect([await draftsOf(session), await draftsOf()]).toEqual([1, 1]);
});

test("C6: who is signed in is in a file for its owner only, without the credential", async () => {
	service.approveAll(ada);
	await run();
	const path = join(directory, "session.json");
	expect(existsSync(path)).toBe(true);
	expect(statSync(path).mode & 0o777).toBe(0o600);
	expect(statSync(directory).mode & 0o777).toBe(0o700);
	expect(readFileSync(path, "utf8")).not.toContain(service.issued[0]);
	expect(output()).not.toContain(service.issued[0]);
});
