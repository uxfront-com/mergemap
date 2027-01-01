import { globSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
	ada,
	CODE_PATH,
	makeKeychain,
	refuseRealKeychain,
	startService,
} from "../apps/cli/src/test-support";
import type { FakeKeychain, FakeService } from "../apps/cli/src/test-support";
import type { ReviewAnswer } from "../packages/api/src";
import type { ReviewAction } from "../packages/contracts/src";
import {
	createRepository,
	temporaryFolder,
	useHome,
	write,
	writeProgram,
} from "../packages/git/src/test-support";
import type { TestRepository } from "../packages/git/src/test-support";
import { behaviorAround, behaviorDigest } from "../packages/review/src";
import { connectTo, HOSTED_REVIEW, standIn } from "../packages/sync/src/test-support";
import type { StandIn } from "../packages/sync/src/test-support";
import { enter, startCommand, startInTerminal } from "./command";
import type { RunningCommand } from "./command";

// The built command shares a review, with a service, a keychain and a GitHub that are all made up.

const TIME_LIMIT = 60_000;
const PULL = 12;
const DRAFT = "MARKED-DRAFT";
const shareQuestion = /Share this review, and later ones from this checkout\? \[y\/N\] /;

let data: string;
let keychain: FakeKeychain;
let hosted: StandIn;
let service: FakeService;
let checkout: TestRepository;
/** The folder of an `ssh` that reaches a GitHub on this machine. */
let ssh: string;
let head: string;
let started: Array<RunningCommand>;

function commitAll(text: string): string {
	write(checkout.folder, "src/orders/refund.ts", text);
	checkout.git("add", "--all");
	checkout.git("commit", "--quiet", "-m", "change");
	return checkout.git("rev-parse", "HEAD");
}

beforeEach(async () => {
	useHome();
	started = [];
	data = temporaryFolder();
	keychain = makeKeychain();
	checkout = createRepository();
	checkout.git("remote", "add", "origin", "git@github.com:acme/widgets.git");
	const base = commitAll("export const a = 1;\n");
	checkout.git("update-ref", "refs/remotes/origin/main", base);
	checkout.git("checkout", "--quiet", "-b", "feature");
	head = commitAll("export const a = 2;\n");

	const gitHub = createRepository();
	gitHub.git("fetch", "--quiet", checkout.folder, `${head}:refs/pull/${PULL}/head`);
	ssh = temporaryFolder();
	writeProgram(ssh, "ssh", `exec git upload-pack "${gitHub.folder}"`);

	const pull = {
		repositoryId: "repo_there",
		targetTip: base,
		base,
		head,
		targetBranch: "release/2.x",
	};
	hosted = await standIn({ readPull: (number) => (number === PULL ? pull : "none") });
	service = await startService({ hosted });
	service.approveAll(ada);
});
afterEach(() => {
	for (const { child } of started) {
		child.kill("SIGKILL");
	}
});

/** Another pull request, whose head is checked out, on a service of its own. */
async function openPull(base: string, top: string): Promise<void> {
	const gitHub = createRepository();
	gitHub.git("fetch", "--quiet", checkout.folder, `${top}:refs/pull/13/head`);
	writeProgram(ssh, "ssh", `exec git upload-pack "${gitHub.folder}"`);
	const pull = { repositoryId: "repo_there", targetTip: base, base, head: top };
	hosted = await standIn({ readPull: (number) => (number === 13 ? pull : "none") });
	service = await startService({ hosted });
	service.approveAll(ada);
}

/** The only way these tests get an environment for the command, so none can reach a real keychain. */
function environment(env: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
	const path = [keychain.bin, ssh, process.env.PATH].join(delimiter);
	refuseRealKeychain(path, keychain);
	return {
		...process.env,
		MERGEMAP_HOME: data,
		MERGEMAP_SERVICE: service.origin,
		...env,
		PATH: path,
	};
}

/** Runs the command with nobody to answer it. */
function runSilent(env?: NodeJS.ProcessEnv, args = ["--no-open"]): RunningCommand {
	const command = startCommand({ cwd: checkout.folder, args, env: environment(env) });
	started.push(command);
	return command;
}

/** Runs the command in a terminal of its own, and types into it. */
function runInTerminal(...args: Array<string>) {
	const command = startInTerminal({
		cwd: checkout.folder,
		args: ["--no-open", ...args],
		env: environment(),
	});
	started.push(command);
	return command;
}

/** The first run, which signs in, creates a project and says yes. */
async function shareFirst(...args: Array<string>) {
	const command = runInTerminal(...args);
	await command.answer(/Sign in to share this review\? \[y\/N\] /, "y");
	await command.answer(/Name the first one \[widgets\]: /, "Widgets");
	await command.answer(shareQuestion, "y");
	return { command, page: await openPage(command) };
}

/** Three files with one edit on a branch, which a pull request has. */
async function openRepeatedEdit(): Promise<void> {
	const saveAll = (clock: string) => {
		for (const name of ["a", "b", "c"]) {
			write(checkout.folder, `src/${name}.ts`, `use(${clock});\n`);
		}
		return commitAll("export const a = 3;\n");
	};
	checkout.git("checkout", "--quiet", "-b", "repeated");
	const base = saveAll("oldClock");
	checkout.git("update-ref", "refs/remotes/origin/main", base);
	await openPull(base, saveAll("newClock"));
	hosted.marksGroups = true;
}

/** Opens the review in its page, with what a reviewer does there. */
async function openPage(command: Pick<RunningCommand, "link">) {
	const session = await enter(await command.link());
	const path = `/api/v1/reviews/${session.reviewId}`;
	const read = async (): Promise<ReviewAnswer> => JSON.parse((await session.call(path)).text);
	const { manifest } = await read();
	const [file] = manifest.files;
	const anchorPath = `/api/v1/snapshots/${manifest.snapshotId}/files/${file?.fileId}/anchor?review=${session.reviewId}&side=new&line=1`;
	const anchor = JSON.parse((await session.call(anchorPath)).text);
	const submit = async (operationId: string, action: unknown) => {
		const body = { operationId, snapshotId: manifest.snapshotId, action };
		const { status, text } = await session.call(`${path}/events`, "POST", body);
		expect(status, text).toBe(201);
	};
	return {
		...session,
		read,
		submit,
		mark: (operationId = "op_mark") =>
			submit(operationId, {
				kind: "mark-file",
				fileId: file?.fileId,
				contextDigest: file?.patchDigest,
			}),
		comment: (body: string, commentId = "comment_1") =>
			submit(`op_${commentId}`, { kind: "add-comment", commentId, anchor, body }),
		removeComment: (commentId: string) =>
			submit(`op_remove_${commentId}`, { kind: "remove-comment", commentId }),
		decide: (body = "Fine.", operationId = "op_decide") =>
			submit(operationId, { kind: "decide", decision: "comment", body }),
		async draft(body: string) {
			const drafts = `/api/local/reviews/${session.reviewId}/drafts`;
			expect((await session.call(drafts, "PUT", { anchor, body })).status).toBe(204);
		},
		sync: async () => JSON.parse((await session.call("/api/local/sync")).text),
		syncNow: async () => JSON.parse((await session.call("/api/local/sync", "POST")).text),
	};
}

const kindsThere = async () => (await hosted.events()).map(({ action }) => action.kind);
const until = (check: () => Promise<void> | void) =>
	vi.waitFor(check, { timeout: 20_000, interval: 20 });
/** Whether anything of a review was sent. */
const sentAny = () =>
	service.paths().some((path) => /\/(comparisons|runs|artifacts|complete|events)\b/.test(path));
/** How many actions the logs on this machine hold that aren't on the service. */
function waiting(): number {
	return globSync(join(data, "*/log.sqlite")).reduce((sum, path) => {
		const log = new DatabaseSync(path, { readOnly: true });
		try {
			return sum + Number(log.prepare("SELECT count(*) AS count FROM operations").get()?.count);
		} finally {
			log.close();
		}
	}, 0);
}

test("C1: one run in a terminal signs in and shares", { timeout: TIME_LIMIT }, async () => {
	const { command, page } = await shareFirst();
	await command.printed(/The review is shared\./);
	expect(page.status).toBe(303);
	expect(service.paths()).toContain(CODE_PATH);
	expect(hosted.manifests()[0]?.comparison.head).toBe(head);
	expect(command.output()).toMatch(/Target {2}[0-9a-f]{40} {2}release\/2\.x\s/);

	const places = [
		"Sign in to share this review?",
		"Signed in as Ada.",
		"Name the first one",
		`Pull request  #${PULL}`,
		"Never sent: source files",
		"Share this review",
		"Open the review:",
		"Under structured-evidence, nothing of this review is withheld.",
		"The review is shared.",
	].map((text) => command.output().indexOf(text));
	expect(places, command.output()).toEqual([...places].sort((a, b) => a - b));
	expect(places).not.toContain(-1);
	await command.stop();
});

test(
	"C10: what is submitted arrives by itself, and nothing else does",
	{ timeout: TIME_LIMIT },
	async () => {
		const { command, page } = await shareFirst();
		await page.draft(DRAFT);
		await page.mark();
		await page.comment("Is this rounded twice?");
		await page.decide();
		await until(async () => {
			expect(await kindsThere()).toEqual(["mark-file", "add-comment", "decide"]);
		});
		await command.stop();

		const [credential = "none"] = service.issued;
		expect(keychain.secrets()).toEqual([credential]);
		const secret = credential.split(".")[1] ?? "none";
		const bodies = service.requests.map(({ body }) => body).join("\n");
		expect(bodies).toContain("Is this rounded twice?");
		expect(bodies).not.toContain(DRAFT);
		expect(bodies).not.toContain("export const");
		for (const { path, headers, body } of service.requests) {
			const { authorization = "", ...others } = headers;
			expect(JSON.stringify([path, others, body])).not.toContain(secret);
			expect([`Bearer ${credential}`, ""]).toContain(authorization);
		}
		expect(command.output()).not.toContain(DRAFT);
		expect(command.output()).not.toContain(secret);
		for (const path of globSync(join(data, "**/*"), { withFileTypes: true })) {
			if (path.isFile()) {
				const held = readFileSync(join(path.parentPath, path.name), "latin1");
				expect(held.includes(secret), path.name).toBe(false);
			}
		}
	},
);

test(
	"a comment and a decision that were held back stay, until they're written again",
	{ timeout: TIME_LIMIT },
	async () => {
		const secret = ["corvantedul", "mspire"].join("");
		const first = await shareFirst("--policy", "metadata-only");
		await first.command.printed(/Under metadata-only, \d+ items of this review are withheld:/);
		await first.page.comment(`the password is ${secret}`);
		await first.page.decide(`the password is ${secret}`);
		await first.command.printed(/2 actions stay on this machine: .* holds a password\./);
		await first.command.printed(/To share a comment that was held back, remove it in the review/);
		await first.command.printed(/To share a decision that was held back, update it/);
		expect(first.command.output()).not.toContain(secret);
		await first.command.stop();

		const next = runSilent();
		const page = await openPage(next);
		await next.printed(/2 actions stay on this machine: .* holds a password\./);
		const kept = await page.read();
		expect(kept).toMatchObject({
			comments: [{ body: `the password is ${secret}` }],
			decision: { body: `the password is ${secret}` },
		});
		expect(await kindsThere()).toEqual([]);

		await page.removeComment("comment_1");
		await page.comment("The password is in the vault.", "comment_2");
		await page.decide("Fine now.", "op_decide_again");
		await until(async () => expect(await kindsThere()).toEqual(["add-comment", "decide"]));
		const bodies = (await hosted.events()).map(({ action }) => "body" in action && action.body);
		expect(bodies).toEqual(["The password is in the vault.", "Fine now."]);
		expect(service.requests.map(({ body }) => body).join("\n")).not.toContain(secret);
		await next.ended("SIGINT");
	},
);

test(
	"C12: work done while the service is stopped is sent by the next run, once",
	{ timeout: TIME_LIMIT },
	async () => {
		const first = await shareFirst();
		await first.command.printed(/The review is shared\./);
		await first.command.stop();
		await service.stop();

		const alone = runSilent();
		const page = await openPage(alone);
		await page.mark();
		await page.comment("Said while alone.");
		expect((await page.read()).marks).toHaveLength(1);
		const { output } = await alone.ended("SIGINT");
		expect(output).toContain("can't be reached");
		expect(output).toContain("2 actions wait on this machine for the next run.");
		expect([waiting(), await kindsThere()]).toEqual([2, []]);

		await service.restart();
		const back = runSilent();
		await until(async () => expect(await kindsThere()).toEqual(["mark-file", "add-comment"]));
		await until(() => expect(waiting()).toBe(0));
		await back.ended("SIGINT");
		const again = runSilent();
		await again.printed(/The review is shared\./);
		await again.ended("SIGINT");
		expect(await kindsThere()).toEqual(["mark-file", "add-comment"]);
	},
);

test(
	"C12: a kill between a send and its answer sends nothing twice",
	{ timeout: TIME_LIMIT },
	async () => {
		const first = await shareFirst();
		await first.command.printed(/The review is shared\./);
		await first.command.stop();

		const killed = runSilent();
		const page = await openPage(killed);
		hosted.after = async ({ method, path }, response) => {
			if (method === "POST" && path.endsWith("/events")) {
				killed.child.kill("SIGKILL");
			}
			return response;
		};
		await page.comment("Sent before the kill.");
		await killed.ended();
		expect(killed.child.signalCode).toBe("SIGKILL");
		expect([waiting(), await kindsThere()]).toEqual([1, ["add-comment"]]);

		hosted.after = async (_request, response) => response;
		const next = runSilent();
		await until(() => expect(waiting()).toBe(0));
		await next.ended("SIGINT");
		expect(await kindsThere()).toEqual(["add-comment"]);
	},
);

test.each([
	["no service address", { MERGEMAP_SERVICE: "" }, false],
	["nobody signed in", {}, false],
	["no terminal to confirm in", {}, true],
])(
	"C17: with %s the local review opens, and nothing is sent",
	{ timeout: TIME_LIMIT },
	async (_, env, signsIn) => {
		if (signsIn) {
			const { code } = await runSilent({}, ["sign-in", "--no-open"]).ended();
			expect(code).toBe(0);
		}
		service.requests.length = 0;
		const command = runSilent(env);
		const page = await openPage(command);
		expect(page.status).toBe(303);
		await page.mark();
		await page.comment("Kept here.");
		expect((await page.read()).marks).toHaveLength(1);
		expect(await page.sync()).toMatchObject({ isSharing: false, items: [] });
		await sleep(300);
		const { output } = await command.ended("SIGINT");
		expect(sentAny()).toBe(false);
		expect(output).toContain("Open the review:");
		expect(output).not.toMatch(/is shared|\[y\/N\]/);
		expect([waiting(), hosted.runs.size, hosted.projects]).toEqual([2, 0, []]);
	},
);

test(
	"C20: the local page is told where the review and each action stand",
	{ timeout: TIME_LIMIT },
	async () => {
		let open: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			open = resolve;
		});
		hosted.after = async ({ path }, response) => {
			if (path.endsWith("/complete")) {
				await gate;
			}
			return response;
		};
		const { command, page } = await shareFirst();
		await page.mark();
		const { manifest } = await page.read();
		const snapshot = { kind: "snapshot", id: manifest.snapshotId };
		const before = await page.sync();
		expect(before).toEqual({
			isSharing: true,
			signInNeeded: false,
			items: [
				{ ...snapshot, state: "pending" },
				{ kind: "event", id: "op_mark", state: "pending" },
			],
			latest: { snapshotId: manifest.snapshotId, isCurrent: true },
		});
		open?.();
		await until(async () =>
			expect(await page.sync()).toMatchObject({ items: [{ ...snapshot, state: "synced" }] }),
		);
		await until(async () => expect((await page.sync()).items).toHaveLength(1));
		const secret = service.issued[0]?.split(".")[1] ?? "none";
		expect(JSON.stringify([before, await page.sync()])).not.toContain(secret);
		await command.stop();

		const local = runSilent({ MERGEMAP_SERVICE: "" });
		const alone = await openPage(local);
		const { snapshotId } = (await alone.read()).manifest;
		expect(await alone.sync()).toEqual({
			isSharing: false,
			signInNeeded: false,
			items: [],
			latest: { snapshotId, isCurrent: true },
		});
		await local.ended("SIGINT");
	},
);

test(
	"C12: work done offline on a pull request into another branch is sent by the next run",
	{ timeout: TIME_LIMIT },
	async () => {
		await openPull(head, commitAll("export const a = 3;\n"));

		const first = await shareFirst();
		await first.command.printed(/The review is shared\./);
		await first.command.stop();
		await service.stop();

		const alone = runSilent();
		await (await openPage(alone)).comment("Said while alone.");
		const { output } = await alone.ended("SIGINT");
		expect(output).toContain("1 action waits on this machine for the next run.");

		await service.restart();
		const back = runSilent();
		await back.printed(/The review is shared\./);
		await until(async () => expect(await kindsThere()).toEqual(["add-comment"]));
		await back.ended("SIGINT");
	},
);

test(
	"back: C21 what the reviewer does on the service is in the local review after a sync",
	{ timeout: TIME_LIMIT },
	async () => {
		const drop = "export function drop() {\n\treturn 9;\n}\n";
		write(
			checkout.folder,
			"codespace.json",
			JSON.stringify({
				version: 1,
				systems: [
					{
						id: "core",
						name: "Core",
						subsystems: [{ id: "orders", name: "Orders", paths: ["src/orders"] }],
					},
				],
			}),
		);
		write(
			checkout.folder,
			".mergemap/behavior/orders.md",
			"---\nscope: subsystem\nowner: orders\n---\n\nSee [it](../../src/orders/refund.ts#drop).\n",
		);
		const base = commitAll(`export const a = 3;\n${drop}`);
		await openPull(base, commitAll("export const a = 4;\n"));
		const { command, page } = await shareFirst();
		await command.printed(/The review is shared\./);
		const before = await page.read();
		const [finding] = before.evidence;
		expect(before).toMatchObject({ marks: [], comments: [], resolvedFindings: [] });
		await page.draft(DRAFT);

		const there = await hosted.shown();
		const [file] = there.manifest.files;
		const act = (operationId: string, action: ReviewAction) =>
			connectTo(hosted).reviews.send(HOSTED_REVIEW, {
				operationId,
				snapshotId: there.manifest.snapshotId,
				action,
			});
		const fileId = file?.fileId ?? "";
		const contextDigest = await behaviorDigest(
			behaviorAround(there, file ?? { fileId, ownerIds: [] }),
		);
		const comment = (commentId: string, body: string): ReviewAction => ({
			kind: "add-comment",
			commentId,
			anchor: {
				comparisonId: there.manifest.comparison.id,
				fileId,
				blob: file?.newBlob ?? "",
				state: "current",
				target: { kind: "file" },
			},
			body,
		});
		await act("op_mark", { kind: "mark-file", fileId, contextDigest });
		await act("op_comment", comment("comment_1", "From there."));
		await act("op_other", comment("comment_2", "Gone soon."));
		await act("op_decide", { kind: "decide", decision: "approve", body: "Ship it." });
		const evidenceId = there.evidence[0]?.id ?? "";
		await act("op_resolve", { kind: "resolve-finding", evidenceId });
		expect((await page.read()).comments).toEqual([]);

		const answer = await page.syncNow();

		expect(answer).toMatchObject({ isSharing: true, items: [{ state: "synced" }], takenIn: 5 });
		const [localFile] = before.manifest.files;
		const first = await page.read();
		expect(first).toMatchObject({
			marks: [{ fileId: localFile?.fileId, operationId: "op_mark" }],
			decision: { kind: "approve", body: "Ship it." },
			resolvedFindings: [finding?.id],
			cursor: 5,
		});
		expect(first.comments.map(({ body }) => body)).toEqual(["From there.", "Gone soon."]);
		// The mark is on the behavior that shows here, so it doesn't read as outdated.
		expect(first.marks[0]?.contextDigest).toBe(
			await behaviorDigest(behaviorAround(before, localFile ?? { fileId, ownerIds: [] })),
		);

		await act("op_unmark", { kind: "unmark-file", fileId });
		await act("op_remove", { kind: "remove-comment", commentId: "comment_2" });
		expect(await page.syncNow()).toMatchObject({ takenIn: 7 });
		const last = await page.read();
		expect(last.comments.map(({ body }) => body)).toEqual(["From there."]);
		expect(last.marks.map(({ history }) => history.at(-1)?.kind)).toEqual(["unmarked"]);
		expect(waiting()).toBe(0);
		expect(await hosted.events()).toHaveLength(7);
		await command.stop();

		// It's there for the next run too, which has nothing to take in.
		const next = runSilent();
		const again = await openPage(next);
		expect(await again.syncNow()).not.toHaveProperty("takenIn");
		expect((await again.read()).decision).toMatchObject({ body: "Ship it." });
		await next.ended("SIGINT");
	},
);

test(
	"back: C21 a review that isn't shared answers a sync, and asks the service nothing",
	{ timeout: TIME_LIMIT },
	async () => {
		const command = runSilent({ MERGEMAP_SERVICE: "" });
		const page = await openPage(command);
		const { snapshotId } = (await page.read()).manifest;
		expect(await page.syncNow()).toEqual({
			isSharing: false,
			signInNeeded: false,
			items: [],
			latest: { snapshotId, isCurrent: true },
		});
		expect(service.requests).toEqual([]);
		const unsigned = await fetch(`${new URL(await command.link()).origin}/api/local/sync`, {
			method: "POST",
		});
		expect(unsigned.status).toBe(403);
		await command.ended("SIGINT");
	},
);

test(
	"group: C13 a group confirmed and undone on either side reads the same on both",
	{ timeout: TIME_LIMIT },
	async () => {
		await openRepeatedEdit();
		service.marksGroups = true;
		const { command, page } = await shareFirst();
		await command.printed(/The review is shared\./);
		const local = await page.read();
		const [group] = local.patterns;
		const [shown] = (await hosted.shown()).patterns;
		expect([group?.matches.length, shown?.matches.length]).toEqual([3, 3]);
		await page.mark();
		await page.syncNow();

		const activeIn = (marks: ReviewAnswer["marks"]) =>
			marks.filter(({ history }) => history.at(-1)?.kind === "marked").length;
		const counts = async () => [
			activeIn((await page.read()).marks),
			activeIn((await hosted.shown()).marks),
		];
		const markOf = (on = group): ReviewAction => ({
			kind: "mark-group",
			patternId: on?.id ?? "",
			manifestDigest: on?.manifestDigest ?? "",
		});
		const there = async (operationId: string, action: ReviewAction) => {
			const { snapshotId } = (await hosted.shown()).manifest;
			await connectTo(hosted).reviews.send(HOSTED_REVIEW, { operationId, snapshotId, action });
			await page.syncNow();
		};
		const here = async (operationId: string, action: ReviewAction) => {
			await page.submit(operationId, action);
			await page.syncNow();
		};
		expect(await counts()).toEqual([1, 1]);

		await there("op_there", markOf(shown));
		expect(await counts()).toEqual([3, 3]);
		await there("op_there_back", { kind: "undo-group", batchId: "op_there" });
		expect(await counts()).toEqual([1, 1]);

		await here("op_here", markOf());
		expect(await counts()).toEqual([3, 3]);
		await here("op_here_back", { kind: "undo-group", batchId: "op_here" });
		expect(await counts()).toEqual([1, 1]);
		expect(waiting()).toBe(0);
		expect(service.requests.map(({ body }) => body).join("\n")).not.toContain("newClock");
		await command.stop();
	},
);
