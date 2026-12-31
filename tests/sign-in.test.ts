import { spawn } from "node:child_process";
import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, expect, test } from "vitest";

import {
	ada,
	CODE_PATH,
	eve,
	makeKeychain,
	ME_PATH,
	refuseRealKeychain,
	SIGN_OUT_PATH,
	startService,
} from "../apps/cli/src/test-support";
import type { FakeKeychain, FakeService } from "../apps/cli/src/test-support";
import type { ReviewAnswer } from "../packages/api/src";
import {
	createRepository,
	temporaryFolder,
	useHome,
	writeProgram,
} from "../packages/git/src/test-support";
import type { TestRepository } from "../packages/git/src/test-support";
import { commandFolder, enter, follow, startCommand } from "./command";
import type { RunningCommand } from "./command";

// The built command signs in and out, against a service and a keychain that are both made up.

const TIME_LIMIT = 60_000;
const program = join(commandFolder, "main.mjs");
const isLinux = process.platform === "linux";
const tool = isLinux ? "secret-tool" : "security";

let data: string;
let keychain: FakeKeychain;
let service: FakeService;
let started: Array<RunningCommand>;

beforeEach(async () => {
	useHome();
	data = temporaryFolder();
	keychain = makeKeychain();
	service = await startService();
	started = [];
});
afterEach(() => {
	for (const { child } of started) {
		child.kill("SIGKILL");
	}
});

interface Setup {
	cwd?: string;
	env?: NodeJS.ProcessEnv;
	/** The folders the command finds programs in, after the made-up keychain's. */
	path?: string;
	/** Whether to leave the made-up keychain out of `path`. */
	bare?: boolean;
}

/** The only way these tests get an environment for the command, so none can reach a real keychain. */
function environment({ env, path = process.env.PATH ?? "", bare = false }: Setup) {
	const folders = bare ? path : [keychain.bin, path].join(delimiter);
	refuseRealKeychain(folders, keychain);
	return {
		...process.env,
		MERGEMAP_HOME: data,
		MERGEMAP_SERVICE: service.origin,
		...env,
		PATH: folders,
	};
}

function start(args: Array<string>, setup: Setup = {}): RunningCommand {
	const command = startCommand({
		cwd: setup.cwd ?? data,
		args,
		env: environment(setup),
	});
	started.push(command);
	return command;
}

const signIn = (setup?: Setup) => start(["sign-in", "--no-open"], setup);
const signOut = (...args: Array<string>) => start(["sign-out", ...args]).ended();

/** A checkout with one changed file, to review. */
function changed(): TestRepository {
	const repository = createRepository();
	const base = repository.commit({ "a.txt": "a\n" });
	const head = repository.commit({ "a.txt": "b\n" }, base);
	repository.git("update-ref", "refs/heads/main", base);
	repository.git("update-ref", "refs/heads/feature", head);
	return repository;
}

/** Opens the review of `changed`, in the command and in its page. */
async function review({ folder }: TestRepository, setup: Setup = {}) {
	const command = start(["--no-open", "--target", "main", "--head", "feature"], {
		...setup,
		cwd: folder,
	});
	const session = await enter(await command.link());
	const drafts = `/api/local/reviews/${session.reviewId}/drafts`;
	const path = `/api/v1/reviews/${session.reviewId}`;
	const read = async (): Promise<ReviewAnswer> => JSON.parse((await session.call(path)).text);
	const { manifest } = await read();
	const [file] = manifest.files;
	const anchorOf = `/api/v1/snapshots/${manifest.snapshotId}/files/${file?.fileId}/anchor?review=${session.reviewId}&side=new&line=1`;
	return {
		command,
		session,
		/** What the review holds of the reviewer. */
		async work() {
			const { marks, decision } = await read();
			const { events } = JSON.parse((await session.call(`${path}/events?after=0`)).text);
			const drafted = JSON.parse((await session.call(drafts)).text);
			return { marks, decision, events, drafts: drafted };
		},
		/** Marks the file, comments on it, decides and drafts. */
		async act() {
			const anchor = JSON.parse((await session.call(anchorOf)).text);
			const actions = [
				{ kind: "mark-file", fileId: file?.fileId, contextDigest: file?.patchDigest },
				{ kind: "add-comment", commentId: "comment_1", anchor, body: "A private comment." },
				{ kind: "decide", decision: "approve", body: "A private decision." },
			];
			for (const [index, action] of actions.entries()) {
				const answer = await session.call(`${path}/events`, "POST", {
					operationId: `op_${index}`,
					snapshotId: manifest.snapshotId,
					action,
				});
				expect(answer.status, answer.text).toBe(201);
			}
			const draft = { anchor, body: "A private draft." };
			expect((await session.call(drafts, "PUT", draft)).status).toBe(204);
		},
	};
}

const logs = (): Array<string> => globSync("*/log.sqlite", { cwd: data }).sort();

/** Every row of every store's log, by its table. */
function rows() {
	return logs().flatMap((path) => {
		const database = new DatabaseSync(join(data, path), { readOnly: true });
		const found = ["marks", "events", "drafts", "operations"].flatMap((table) =>
			database.prepare(`SELECT '${table}' AS name, * FROM ${table}`).all(),
		);
		database.close();
		return found;
	});
}

const hasSession = (): boolean => existsSync(join(data, "session.json"));

test(
	"C1: prints the page and the code, which are enough to finish",
	{ timeout: TIME_LIMIT },
	async () => {
		const command = signIn();
		const [, code = ""] = await command.printed(/enter the code (\S+)/);
		expect(command.output()).toContain(`Open ${service.origin}/device and`);
		service.approve(code, ada);
		expect((await command.ended()).code).toBe(0);
	},
);

test.runIf(isLinux)(
	"C1: opens the page with xdg-open, and finishes without one",
	{ timeout: TIME_LIMIT },
	async () => {
		service.approveAll(ada);
		const folder = temporaryFolder();
		expect((await start(["sign-in"], { path: folder }).ended()).code).toBe(0);
		await signOut();
		writeProgram(folder, "xdg-open", `echo "$1" > "${folder}/opened"`);
		expect((await start(["sign-in"], { path: folder }).ended()).code).toBe(0);
		await expect
			.poll(() => existsSync(`${folder}/opened`) && readFileSync(`${folder}/opened`, "utf8"))
			.toBe(`${service.origin}/device?user_code=CODE-2\n`);
	},
);

test(
	"C2: once the code is approved, prints the account's name and exits 0",
	{ timeout: TIME_LIMIT },
	async () => {
		service.approveAll(ada);
		const { code, output } = await signIn().ended();
		expect([code, output]).toEqual([0, expect.stringContaining("Signed in as Ada.\n")]);
		expect(service.paths()).toContain(ME_PATH);
	},
);

test(
	"C5: Ctrl+C ends the wait, and also a credential that was just given",
	{ timeout: TIME_LIMIT },
	async () => {
		const waiting = signIn();
		await waiting.printed(/enter the code/);
		const { code, output } = await waiting.ended("SIGINT");
		expect([code, output]).toEqual([130, expect.stringContaining("was stopped")]);
		expect([keychain.secrets(), hasSession()]).toEqual([[], false]);

		// Its first call to the keychain after the exchange never ends by itself.
		const command = signIn();
		const [, userCode = ""] = await command.printed(/enter the code (\S+)/);
		keychain.setMode("hang");
		service.approve(userCode, ada);
		await command.printed(/Waiting for the/);
		keychain.setMode("works");
		expect((await command.ended("SIGINT")).code).toBe(130);
		expect(service.issued.map(service.accepts)).toEqual([false]);
		expect([keychain.secrets(), hasSession()]).toEqual([[], false]);
	},
);

test(
	"C6: the credential is in the keychain, and nowhere else",
	{ timeout: TIME_LIMIT },
	async () => {
		service.approveAll(ada);
		const env = { MERGEMAP_DEBUG: "1" };
		const outputs = [(await signIn({ env }).ended()).output];
		const [credential = ""] = service.issued;
		expect(keychain.secrets()).toEqual([credential]);

		outputs.push((await signIn({ env }).ended()).output);
		const { command, session, work } = await review(changed(), { env });
		const answers = [JSON.stringify(await work())];
		for (const path of ["/api/local/launch", session.page]) {
			answers.push((await session.call(path)).text);
		}
		outputs.push((await command.ended("SIGINT")).output);

		const files = globSync("**/*", { cwd: data })
			.map((name) => join(data, name))
			.filter((path) => statSync(path).isFile());
		expect(files.length).toBeGreaterThan(2);
		expect(files.filter((path) => readFileSync(path).includes(credential))).toEqual([]);
		expect(statSync(join(data, "session.json")).mode & 0o777).toBe(0o600);
		expect(JSON.stringify(outputs)).not.toContain(credential);
		expect(JSON.stringify(answers)).not.toContain(credential);
		const calls = keychain.calls();
		expect(calls.length).toBeGreaterThan(4);
		expect(JSON.stringify(calls.map(({ args }) => args))).not.toContain(credential);

		// A tool that fails after the exchange repeats what it was given, and the command doesn't.
		await signOut();
		service.approveAll(undefined);
		const last = signIn({ env });
		const [, userCode = ""] = await last.printed(/enter the code (\S+)/);
		keychain.setMode("fail");
		service.approve(userCode, ada);
		const { code, output } = await last.ended();
		expect(code).toBe(1);
		expect(output).not.toContain("marked-credential");
	},
);

test(
	"C7: with no usable keychain, stops before it asks for a code",
	{ timeout: TIME_LIMIT },
	async () => {
		const none = await signIn({ path: temporaryFolder(), bare: true }).ended();
		keychain.setMode("fail");
		const failing = await signIn().ended();
		for (const { code, output } of [none, failing]) {
			expect([code, output]).toEqual([1, expect.stringContaining(`\`${tool}\``)]);
		}
		expect(service.requests).toEqual([]);
		expect(hasSession()).toBe(false);
	},
);

test(
	"C8: a new run knows the account, and of two sign-ins the first one stays",
	{ timeout: TIME_LIMIT },
	async () => {
		const [first, second] = [signIn(), signIn()];
		const [, firstCode = ""] = await first.printed(/enter the code (\S+)/);
		const [, secondCode = ""] = await second.printed(/enter the code (\S+)/);
		service.approve(firstCode, ada);
		expect((await first.ended()).code).toBe(0);
		service.approve(secondCode, eve);
		const lost = await second.ended();
		expect([lost.code, lost.output]).toEqual([1, expect.stringContaining("Ada signed in")]);
		expect(service.issued.map(service.accepts)).toEqual([true, false]);
		expect(keychain.secrets()).toEqual([service.issued[0]]);

		service.requests.length = 0;
		const again = await signIn().ended();
		expect([again.code, again.output]).toEqual([0, expect.stringContaining("signed in as Ada")]);
		expect(service.paths()).toEqual([ME_PATH]);
		expect(service.requests[0]?.headers.authorization).toBe(`Bearer ${service.issued[0]}`);
		const { command } = await review(changed());
		expect((await command.ended("SIGINT")).output).toContain("Signed in as Ada.\n");
		expect((await signOut()).code).toBe(0);
		expect(service.issued.map(service.accepts)).toEqual([false, false]);
	},
);

test(
	"C10: no request has a cookie or an Origin, and each names the client mergemap-cli",
	{ timeout: TIME_LIMIT },
	async () => {
		service.approveAll(ada);
		await signIn().ended();
		await signOut();
		expect(new Set(service.paths()).size).toBe(4);
		for (const { headers, body } of service.requests) {
			expect(headers.cookie).toBeUndefined();
			expect(headers.origin).toBeUndefined();
			if (body !== "") {
				expect(JSON.parse(body).client_id).toBe("mergemap-cli");
			}
		}
		expect(readFileSync(program, "utf8")).not.toMatch(/client_secret|AUTH_SECRET|GITHUB_APP/);
	},
);

test(
	"C11: work from before the first sign-in is there after it, and was sent nowhere",
	{ timeout: TIME_LIMIT },
	async () => {
		const repository = changed();
		const before = await review(repository);
		await before.act();
		const work = await before.work();
		await before.command.ended("SIGINT");
		expect([work.marks.length, work.events.length, work.drafts.length]).toEqual([1, 3, 1]);

		service.approveAll(ada);
		expect((await signIn().ended()).code).toBe(0);

		const after = await review(repository);
		expect(await after.work()).toEqual(work);
		expect(after.session.reviewId).toBe(before.session.reviewId);
		expect(JSON.stringify(service.requests)).not.toMatch(/private|a\.txt/);
	},
);

test(
	"C12: a second account sees none of the first one's work",
	{ timeout: TIME_LIMIT },
	async () => {
		const repository = changed();
		service.approveAll(ada);
		await signIn().ended();
		const adas = await review(repository);
		await adas.act();
		await adas.command.ended("SIGINT");
		const kept = rows();

		// Once Ada's sign-in has ended, nobody else can take its place.
		service.endAll();
		service.approveAll(eve);
		const refused = await signIn().ended();
		expect([refused.code, refused.output]).toEqual([1, expect.stringContaining("as Eve")]);
		expect(rows()).toEqual(kept);

		expect((await signOut("--discard-unsent")).code).toBe(0);
		expect((await signIn().ended()).output).toContain("Signed in as Eve.");
		const eves = await review(repository);
		expect(await eves.work()).toMatchObject({ marks: [], events: [], drafts: [] });
	},
);

test(
	"C13: sign-out ends the credential, then empties the keychain and the store",
	{ timeout: TIME_LIMIT },
	async () => {
		service.approveAll(ada);
		await signIn().ended();
		const { act, command } = await review(changed());
		await act();
		await command.ended("SIGINT");
		expect(rows().length).toBeGreaterThan(4);
		const [credential = ""] = service.issued;

		// While the keychain refuses, the credential has ended and the work is still there.
		keychain.setMode("fail-remove");
		expect((await signOut("--discard-unsent")).code).toBe(1);
		const answer = await fetch(`${service.origin}${ME_PATH}`, {
			headers: { authorization: `Bearer ${credential}` },
		});
		expect(answer.status).toBe(401);
		expect(rows().length).toBeGreaterThan(4);
		expect(hasSession()).toBe(true);
		const ended = service.requests.find(({ path }) => path === SIGN_OUT_PATH);
		const removed = keychain.calls().at(-1);
		expect(removed?.at).toBeGreaterThanOrEqual(ended?.at ?? Infinity);

		keychain.setMode("works");
		const { code, output } = await signOut("--discard-unsent");
		expect([code, output]).toEqual([0, expect.stringContaining("Signed out.")]);
		expect([keychain.secrets(), rows(), hasSession()]).toEqual([[], [], false]);
	},
);

test(
	"C13: an open review keeps its work and its account from a sign-out",
	{ timeout: TIME_LIMIT },
	async () => {
		service.approveAll(ada);
		await signIn().ended();
		const { command } = await review(changed());

		const { code, output } = await signOut("--discard-unsent");

		expect([code, output]).toEqual([1, expect.stringContaining("A review is still open.")]);
		expect(service.issued.map(service.accepts)).toEqual([true]);
		await command.ended("SIGINT");
		expect((await signOut()).code).toBe(0);
	},
);

test("C14: asks in a terminal, and only a yes signs out", { timeout: TIME_LIMIT }, async () => {
	service.approveAll(ada);
	await signIn().ended();
	const { act, command } = await review(changed());
	await act();
	await command.ended("SIGINT");
	const refused = await signOut();
	expect([refused.code, refused.output]).toEqual([
		1,
		expect.stringContaining("3 unsent actions and 1 draft"),
	]);
	expect(refused.output).toContain("--discard-unsent");

	const line = [process.execPath, program, "sign-out"];
	// `script` gives the command a terminal of its own, and takes what is typed from a pipe.
	const args = isLinux
		? ["-qec", line.map((part) => `'${part}'`).join(" "), "/dev/null"]
		: ["-q", "/dev/null", ...line];
	for (const [typed, isSignedIn] of [
		["\n", true],
		["yes\n", false],
	] as const) {
		const child = spawn("/bin/sh", ["-c", `/bin/cat | exec script "$@"`, "sh", ...args], {
			cwd: data,
			env: environment({}),
			stdio: "pipe",
		});
		const asking = follow(child);
		started.push(asking);
		await asking.printed(/3 unsent actions and 1 draft .*\[y\/N\] /);
		child.stdin.write(typed);
		await asking.printed(isSignedIn ? /still signed in as Ada/ : /Signed out\./);
		child.stdin.end();
		await asking.ended();
		expect(hasSession()).toBe(isSignedIn);
	}
});

test(
	"C16: an ended credential asks for a new sign-in, and erases nothing",
	{ timeout: TIME_LIMIT },
	async () => {
		service.approveAll(ada);
		await signIn().ended();
		const { act, command } = await review(changed());
		await act();
		await command.ended("SIGINT");
		const before = rows();
		service.endAll();
		service.requests.length = 0;

		const { code, output } = await signIn().ended();

		expect([code, output]).toEqual([0, expect.stringContaining("sign-in as Ada has ended")]);
		expect(service.paths()).toContain(CODE_PATH);
		expect(rows()).toEqual(before);
	},
);

test(
	"C17: a review needs neither a sign-in, nor the service, nor the keychain",
	{ timeout: TIME_LIMIT },
	async () => {
		const repository = changed();
		const signedOut = await review(repository, { env: { MERGEMAP_SERVICE: "" } });
		expect((await signedOut.command.ended("SIGINT")).output).not.toContain("Signed in");
		service.approveAll(ada);
		await signIn().ended();
		await service.stop();
		const calls = keychain.calls().length;

		const { command, work } = await review(repository);

		expect((await work()).events).toEqual([]);
		expect((await command.ended("SIGINT")).output).toContain("Signed in as Ada.");
		expect(keychain.calls()).toHaveLength(calls);
	},
);
