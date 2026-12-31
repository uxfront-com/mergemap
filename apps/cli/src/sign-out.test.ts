import { existsSync, globSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import type { Anchor } from "@mergemap/contracts";
import { temporaryFolder } from "@mergemap/git/test-support";
import { openStore } from "@mergemap/sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { saveBinding } from "./bindings";
import { findKeychain } from "./keychain";
import { LOCAL } from "./local-host";
import { openCurrentStore, readSession, storeOf } from "./session";
import { signIn } from "./sign-in";
import { signOut } from "./sign-out";
import type { SignOutTools } from "./sign-out";
import {
	ada,
	eve,
	makeKeychain,
	refusal,
	refuseRealKeychain,
	SIGN_OUT_PATH,
	startService,
} from "./test-support";
import type { FakeKeychain, FakeService } from "./test-support";
import { writeWithheld } from "./withheld-list";

/** Longer than a store waits for one that is in use. */
const TIME_LIMIT = 30_000;

let directory: string;
let keychain: FakeKeychain;
let service: FakeService;
let said: Array<string>;
let stopping: AbortController;
const now = Date.UTC(2026, 0, 5, 12);

beforeEach(async () => {
	directory = join(temporaryFolder(), "data");
	keychain = makeKeychain();
	service = await startService();
	said = [];
	stopping = new AbortController();
	refuseRealKeychain(keychain.bin, keychain);
	vi.stubEnv("PATH", keychain.bin);
	service.approveAll(ada);
	await enter();
	service.requests.length = 0;
	said = [];
});
afterEach(() => {
	vi.unstubAllEnvs();
});

const say = (line: string) => void said.push(line);
const output = () => said.join("\n");
const tools = () => ({
	directory,
	findKeychain: () => findKeychain(() => {}, "darwin"),
	say,
	now: () => now,
	signal: stopping.signal,
});
const enter = () => signIn({ ...tools(), address: service.origin, wait: async () => {} });
const leave = (more: Partial<SignOutTools> = {}) =>
	signOut({
		...tools(),
		discardUnsent: false,
		openStore: () => openCurrentStore(directory, say, { alone: true }),
		...more,
	});

const reviewId = "rev_1";
const comparisonId = "cmp_1";
const scope = { reviewId, comparisonId, reviewerId: LOCAL };
const anchor: Anchor = {
	comparisonId,
	fileId: "file_a",
	blob: "2".repeat(40),
	state: "current",
	target: { kind: "file" },
};

/** Decides a review once for each operation, and keeps a draft, as whoever is signed in now. */
async function work(...operationIds: Array<string>): Promise<void> {
	const { store } = await openCurrentStore(directory, say);
	for (const operationId of operationIds) {
		await store.reviews.transaction(reviewId, (held) =>
			held.append({
				operationId,
				snapshotId: "snap_1",
				action: { kind: "decide", decision: "approve", body: "" },
				actorId: LOCAL,
				reviewId,
				comparisonId,
				at: "2026-01-05T10:00:00Z",
			}),
		);
	}
	await store.drafts.keep(scope, { anchor, body: "Why?" });
	await store.close();
}

/** How much work a session's store holds, or the store of nobody. */
async function amount(session = readSession(directory)) {
	const store = await openStore(storeOf(directory, session));
	const [{ actions }, drafts] = [await store.pending.list(), await store.drafts.count()];
	await store.close();
	return { actions: actions.length, drafts };
}

test("C14: asks with the count, and a no changes nothing", async () => {
	await work("op_1", "op_2");
	const questions: Array<string> = [];
	const ask = async (question: string) => {
		questions.push(question);
		return false;
	};
	const before = readSession(directory);

	expect(await leave({ ask })).toBe(1);

	expect(questions).toEqual([
		"Ada has 2 unsent actions and 1 draft on this machine. Sign out and delete them?",
	]);
	expect(output()).toContain("still signed in as Ada");
	expect([service.requests, keychain.secrets()]).toEqual([[], service.issued]);
	expect(readSession(directory)).toEqual(before);
	expect(await amount()).toEqual({ actions: 2, drafts: 1 });
	expect(service.accepts(service.issued[0] ?? "")).toBe(true);
});

test("C14: with no terminal it refuses, and names the option that confirms", async () => {
	await work();
	await expect(leave()).rejects.toThrow("Ada has 1 draft on this machine");
	await expect(leave()).rejects.toThrow("`mergemap sign-out --discard-unsent`");
	expect(service.requests).toEqual([]);

	expect(await leave({ discardUnsent: true })).toBe(0);
	expect(readSession(directory)).toBeUndefined();
});

test("C13: with nothing unsent it asks nothing, and a second sign-out finds nobody", async () => {
	const ask = vi.fn(async () => false);
	expect(await leave({ ask })).toBe(0);
	expect(ask).not.toHaveBeenCalled();
	expect([service.accepts(service.issued[0] ?? ""), keychain.secrets()]).toEqual([false, []]);
	expect(await leave()).toBe(0);
	expect(output()).toContain("Nobody is signed in");
});

test("C15: a service that is gone or fails is never said to have ended the sign-in", async () => {
	const expectUnconfirmed = async () => {
		expect(await leave({ discardUnsent: true })).toBe(1);
		expect(output()).toContain("couldn't confirm that the sign-in has ended there");
		expect(output()).toMatch(/can last until January 1[123], 2026/);
		expect(output()).not.toContain("Signed out. ");
		expect([keychain.secrets(), readSession(directory)]).toEqual([[], undefined]);
	};
	service.plan(SIGN_OUT_PATH, { status: 500 });
	await expectUnconfirmed();

	await enter();
	said = [];
	keychain.empty();
	await expectUnconfirmed();

	await enter();
	said = [];
	await service.stop();
	await expectUnconfirmed();
});

test("C15: a credential the service refuses has ended there", async () => {
	service.plan(SIGN_OUT_PATH, { ...refusal("unauthorized", 401) });
	expect(await leave()).toBe(0);
	expect(output()).toContain("Signed out. ");
});

test("C13: a keychain that refuses keeps the work, and the same command finishes later", async () => {
	await work("op_1");
	keychain.setMode("fail-remove");

	await expect(leave({ discardUnsent: true })).rejects.toThrow("couldn't remove your sign-in");

	expect(service.accepts(service.issued[0] ?? "")).toBe(false);
	expect(readSession(directory)?.name).toBe("Ada");
	expect(await amount()).toEqual({ actions: 1, drafts: 1 });
	keychain.setMode("works");
	const session = readSession(directory);
	expect(await leave({ discardUnsent: true })).toBe(0);
	expect(await amount(session)).toEqual({ actions: 0, drafts: 0 });
});

const stopAtQuestion = async () => {
	stopping.abort();
	stopping.signal.throwIfAborted();
	return true;
};

test("C5: Ctrl+C at the question changes nothing", async () => {
	await work("op_1");
	expect(await leave({ ask: stopAtQuestion })).toBe(130);
	expect(service.requests).toEqual([]);
	expect(await amount()).toEqual({ actions: 1, drafts: 1 });
});

test("C13: an open review stops the sign-out", { timeout: TIME_LIMIT }, async () => {
	const { store } = await openCurrentStore(directory, say);
	await expect(leave()).rejects.toThrow("A review is still open. Close it");
	await store.close();
	expect(service.requests).toEqual([]);
	expect(await leave()).toBe(0);
});

test("C11: a review open during the sign-in delays the move", { timeout: 40_000 }, async () => {
	await leave();
	const { store } = await openCurrentStore(directory, say);
	await store.drafts.keep(scope, { anchor, body: "Why?" });
	said = [];

	expect(await enter()).toBe(0);
	expect(output()).toContain("Signed in as Ada.");
	expect(output()).toContain("still open. Close it");
	expect(readSession(directory)?.movesLocal).toBe(true);

	await store.close();
	await (await openCurrentStore(directory, say)).store.close();
	expect(readSession(directory)?.movesLocal).toBe(false);
	expect(await amount()).toEqual({ actions: 0, drafts: 1 });
});

test("C16: a damaged session file is named, and never replaced", async () => {
	const session = readSession(directory);
	for (const text of [
		"",
		"null",
		"{}",
		JSON.stringify({ ...session, service: "http://evil.test" }),
		JSON.stringify({ ...session, credentialId: '" -x' }),
		...Object.keys(session ?? {}).map((field) =>
			JSON.stringify({ ...session, [field]: undefined }),
		),
	]) {
		writeFileSync(join(directory, "session.json"), text);
		await expect(openCurrentStore(directory, say)).rejects.toThrow("session.json");
		await expect(leave()).rejects.toThrow("it's damaged");
		await expect(enter()).rejects.toThrow("it's damaged");
	}
	expect(service.requests).toEqual([]);
});

test("C12: the next account starts with none of the last one's work", async () => {
	await work("op_1");
	await leave({ discardUnsent: true });
	service.approveAll(eve);
	await enter();
	expect(readSession(directory)?.name).toBe("Eve");
	expect(await amount()).toEqual({ actions: 0, drafts: 0 });
});

test("C12: a run that waited for the store while someone signed out opens nobody's", async () => {
	const session = readSession(directory);
	const held = await openCurrentStore(directory, say, { alone: true });
	const waiting = openCurrentStore(directory, say);
	await sleep(100);
	rmSync(join(directory, "session.json"));
	await held.store.close();

	const opened = await waiting;
	await opened.store.close();

	expect(session?.name).toBe("Ada");
	expect(opened.session).toBeUndefined();
});

test("C14: an action that can't be read counts as unsent", async () => {
	await work("op_1", "op_2");
	const [path = ""] = globSync("*/log.sqlite", { cwd: directory });
	const database = new DatabaseSync(join(directory, path));
	database.exec("UPDATE events SET record = '{'; DELETE FROM drafts");
	database.close();

	await expect(leave()).rejects.toThrow("Ada has 2 unsent actions on this machine");

	expect(service.requests).toEqual([]);
});

/** Ends the sign-in at the service, and renews it as another terminal would. */
async function renew(): Promise<void> {
	service.endAll();
	expect(await enter()).toBe(0);
	said = [];
}

/** Expects the renewed sign-in to hold: at the service, in the keychain and on this machine. */
function expectRenewed(): void {
	expect(service.issued.map(service.accepts)).toEqual([false, true]);
	expect(keychain.secrets()).toEqual([service.issued[1]]);
	expect(readSession(directory)?.name).toBe("Ada");
	expect(output()).not.toContain("Signed out");
}

test("C13: a sign-in renewed during the question stops the sign-out, with nothing changed", async () => {
	await work("op_1");
	const ask = async () => {
		await renew();
		service.requests.length = 0;
		return true;
	};

	await expect(leave({ ask })).rejects.toThrow(
		"Nothing was changed. Run `mergemap sign-out` again",
	);

	expect(service.requests).toEqual([]);
	expectRenewed();
	expect(await amount()).toEqual({ actions: 1, drafts: 1 });
	expect(await leave({ discardUnsent: true })).toBe(0);
	expect(service.issued.map(service.accepts)).toEqual([false, false]);
});

/** A keychain that takes so long to remove an item that the sign-in is renewed first. */
const findSlowKeychain = async () => {
	const real = await tools().findKeychain();
	return {
		...real,
		async remove(...given: Parameters<typeof real.remove>) {
			await renew();
			await real.remove(...given);
		},
	};
};

test("C13: a sign-in renewed while the old one is ended keeps the work", async () => {
	await work("op_1");
	await expect(leave({ discardUnsent: true, findKeychain: findSlowKeychain })).rejects.toThrow(
		"Your work is still here. Run `mergemap sign-out` again",
	);

	expectRenewed();
	expect(await amount()).toEqual({ actions: 1, drafts: 1 });
});

/** A store that takes so long to erase that the sign-in is renewed first. */
const openSlowStore = async () => {
	const opened = await openCurrentStore(directory, say, { alone: true });
	const erase = async (options?: { discardUnsent: boolean }) => {
		await opened.store.erase(options);
		await renew();
	};
	return { ...opened, store: { ...opened.store, erase } };
};

test("C13: a sign-in renewed while the work is erased is never called signed out", async () => {
	await expect(leave({ openStore: openSlowStore })).rejects.toThrow("the work is removed");

	expectRenewed();
});

/** A keychain that is read just as Ctrl+C is pressed. */
const findStoppedKeychain = async () => {
	const real = await tools().findKeychain();
	return {
		...real,
		async read(...given: Parameters<typeof real.read>) {
			const credential = await real.read(...given);
			stopping.abort();
			return credential;
		},
	};
};

test("C5: Ctrl+C while the keychain is read tells the service nothing", async () => {
	expect(await leave({ findKeychain: findStoppedKeychain })).toBe(130);
	expect(service.requests).toEqual([]);
	expect(readSession(directory)?.name).toBe("Ada");
});

/** Where a checkout's reviews go, and what the policy withholds of one. */
function shareSomething(): Array<string> {
	saveBinding(directory, temporaryFolder(), {
		service: service.origin,
		accountId: ada.id,
		workspaceId: "workspace_1",
		remote: "github.com/acme/widgets",
		projectId: "project_1",
		projectName: "Widgets",
		workspaceName: "Personal",
		projectRepositoryId: "binding_1",
		repository: "acme/widgets",
		policy: "metadata-only",
		offered: "metadata-only",
		pulls: {},
	});
	writeWithheld(directory, reviewId, []);
	return ["bindings", "withheld"].map((name) => join(directory, name));
}

test("signing out removes the bindings and the lists of what was withheld", async () => {
	const folders = shareSomething();
	expect(folders.map(existsSync)).toEqual([true, true]);
	await leave();
	expect(folders.map(existsSync)).toEqual([false, false]);
});

test("a sign-out that is refused keeps the bindings", async () => {
	const folders = shareSomething();
	await work("op_1");
	await expect(leave()).rejects.toThrow("1 unsent action");
	expect(folders.map(existsSync)).toEqual([true, true]);
});
