import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { readSnapshotManifest, validate } from "@mergemap/contracts";
import type { BehaviorChange, ReviewAction, ReviewEvent } from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import { useHome, write } from "@mergemap/git/test-support";
import { behaviorDigest } from "@mergemap/review";
import type { LocalStore } from "@mergemap/sqlite";
import { pinPullRequest, previewSync } from "@mergemap/sync";
import type { LocalReview } from "@mergemap/sync";
import { connectTo, findingOn, standIn, withFindings } from "@mergemap/sync/test-support";
import { beforeEach, expect, test, vi } from "vitest";

import { removeBindings } from "./bindings";
import { findKeychain } from "./keychain";
import { chooseComparison } from "./revisions";
import { openCurrentStore, readSession } from "./session";
import { shareOpened } from "./share";
import { firstRun, PULL, REPOSITORY, setUp } from "./share-support";
import type { Run, SetUp } from "./share-support";
import { sharedLine } from "./share-words";
import { signOut } from "./sign-out";
import { ada, CODE_PATH, eve, ME_PATH, startService } from "./test-support";
import { withheldLines } from "./withheld-list";

beforeEach(() => {
	useHome();
});

const shareQuestion = "Share this review, and later ones from this checkout?";
const stays = "The review stays on this machine.";
const isShared = ({ sharing }: Run): boolean => "service" in sharing;

/** Places in what a run printed, in the order they came. */
const placesOf = ({ lines }: Run, ...texts: Array<string>): Array<number> =>
	texts.map((text) => lines.findIndex((line) => line.includes(text)));

const isInOrder = (places: Array<number>): boolean =>
	places.every((place, index) => place >= 0 && place > (places[index - 1] ?? -1));

/** Saves what the reviewer did on a review, as the page does. */
async function act(
	{ reviews }: Pick<LocalStore, "reviews">,
	{ reviewId, manifest }: LocalReview,
	actions: Array<ReviewAction>,
	fields: Partial<ReviewEvent> = {},
) {
	await reviews.transaction(reviewId, async (held) => {
		for (const [index, action] of actions.entries()) {
			await held.append({
				operationId: `op_${held.events.length + index + 1}_${fields.comparisonId ?? "here"}`,
				snapshotId: manifest.snapshotId,
				action,
				actorId: "local",
				reviewId,
				comparisonId: manifest.comparison.id,
				at: "2026-01-05T10:00:00Z",
				...fields,
			});
		}
	});
}

/** A mark, a comment and a decision on the review's first file. */
async function workOn({ manifest }: LocalReview): Promise<Array<ReviewAction>> {
	const [file] = manifest.files;
	if (file === undefined) {
		throw new Error("The review changes nothing.");
	}
	const { fileId, newBlob } = file;
	const anchor = {
		comparisonId: manifest.comparison.id,
		fileId,
		blob: newBlob ?? "",
		state: "current",
		target: { kind: "file" },
	} as const;
	return [
		{ kind: "mark-file", fileId, contextDigest: await behaviorDigest([]) },
		{ kind: "add-comment", commentId: "comment_1", anchor, body: "Is this rounded twice?" },
		{ kind: "decide", decision: "comment", body: "Looks right." },
	];
}

/** Lets a loop do its first sync, and ends it. */
async function syncOnce({ loop }: Pick<Awaited<ReturnType<SetUp["open"]>>, "loop">): Promise<void> {
	loop?.start();
	await loop?.stop();
}

test("C1: a yes signs in, and the same run goes on to the project", async () => {
	const { run, service, directory } = await setUp();
	const done = await run({ answers: firstRun });

	expect(isShared(done)).toBe(true);
	expect(done.questions[0]).toBe("Sign in to share this review?");
	expect(
		isInOrder(
			placesOf(
				done,
				"Sign in to share",
				"enter the code",
				"Signed in as Ada.",
				"Name the first one",
				shareQuestion,
			),
		),
	).toBe(true);
	expect(service.paths()).toContain(CODE_PATH);
	expect(readSession(directory)?.name).toBe("Ada");
});

test("C1: a no opens the local review, and asks the service nothing", async () => {
	const { run, service, directory } = await setUp();
	const done = await run({ answers: [false] });

	expect(done.sharing).toEqual({ signInNeeded: true });
	expect(done.output()).toContain(`You aren't signed in. ${stays}`);
	expect(service.requests).toEqual([]);
	expect(readSession(directory)).toBeUndefined();
});

test("C1: a sign-in that is refused in the browser keeps the review here", async () => {
	const { run, service } = await setUp();
	service.plan("/api/auth/device/token", {
		status: 400,
		body: { error: "access_denied" },
	});
	const done = await run({ answers: [true] });
	expect(isShared(done)).toBe(false);
	expect(done.output()).toContain("The sign-in was refused in the browser.");
	expect(done.lines.at(-1)).toBe(stays);
});

test("C1: a credential that has ended gets the same offer, and its binding goes on", async () => {
	const { run, service } = await setUp();
	await run({ answers: firstRun });
	service.endAll();

	const declined = await run({ answers: [false] });
	expect(declined.sharing).toEqual({ signInNeeded: true });
	expect(declined.output()).toContain("Your sign-in as Ada has ended.");
	const silent = await run();
	expect(silent.sharing).toEqual({ signInNeeded: true });
	expect(silent.output()).toContain("Run `mergemap sign-in` for a new one.");

	const renewed = await run({ answers: [true] });
	expect(isShared(renewed)).toBe(true);
	expect(renewed.questions).toHaveLength(1);
});

test("C2: names all five before the question, and a no sends nothing", async () => {
	const { run, sentOf, hosted, open } = await setUp();
	const answers = [true, "Widgets", false];
	const done = await run({ answers });

	const named = [
		"Account       Ada",
		"Workspace     Personal",
		"Project       Widgets",
		`Repository    ${REPOSITORY}`,
		`Pull request  #${PULL}`,
		"Policy: structured-evidence",
		"  Sent: ",
		"Never sent: source files, comment drafts",
		shareQuestion,
	];
	expect(isInOrder(placesOf(done, ...named)), done.output()).toBe(true);
	expect(done.sharing).toEqual({ signInNeeded: false });
	expect(done.output()).toContain(stays);

	const { review, loop } = await open(done);
	expect(loop).toBeUndefined();
	expect(review.manifest.files).toHaveLength(1);
	expect([sentOf(), hosted.runs.size, await hosted.events()]).toEqual([[], 0, []]);
	expect(hosted.bodies()).not.toContain("refund");
	// Nothing was saved, so the next run asks again.
	expect((await run({ answers: [1, false] })).questions.at(-1)).toBe(shareQuestion);
});

test("C2: nothing of the review is sent before the yes either", async () => {
	const { run, sentOf } = await setUp();
	await run({ answers: firstRun });
	expect(sentOf()).toEqual([]);
});

test.each([
	["another account", { who: eve }],
	["another service", { elsewhere: true }],
	["another remote", { remote: "git@github.com:acme/gadgets.git" }],
])("C5: %s has no binding, so nothing is sent before a new yes", async (_, change) => {
	const there = await setUp();
	const { run, directory, service, checkout, sentOf, keychain } = there;
	await run({ answers: firstRun });
	expect(isShared(await run())).toBe(true);
	there.hosted.requests.length = 0;

	let address = service.origin;
	if ("who" in change || "elsewhere" in change) {
		await signOut({
			directory,
			discardUnsent: true,
			findKeychain: () => findKeychain(() => {}, "darwin"),
			openStore: () => openCurrentStore(directory, () => {}, { alone: true }),
			say: () => {},
			now: Date.now,
			signal: new AbortController().signal,
		});
	}
	if ("who" in change) {
		await there.signIn(eve);
	} else if ("elsewhere" in change) {
		const other = await startService({ hosted: there.hosted });
		other.approveAll(ada);
		address = other.origin;
	} else {
		checkout.git("remote", "set-url", "origin", change.remote);
	}
	const signsIn = "elsewhere" in change ? [true] : [];
	const refused = await run({ address, answers: [...signsIn, 1, false] });
	expect(refused.questions.at(-1), refused.output()).toBe(shareQuestion);
	expect(isShared(refused)).toBe(false);
	const silent = await run({ address });
	expect(isShared(silent)).toBe(false);
	expect(silent.output()).toContain("no confirmed destination");
	expect(sentOf()).toEqual([]);
	expect(keychain.secrets()).toHaveLength(1);
});

test("C5: MERGEMAP_SERVICE with another address than the sign-in's keeps the review here", async () => {
	const { run, service } = await setUp();
	await run({ answers: firstRun });
	const other = await startService();
	service.requests.length = 0;
	const done = await run({ address: other.origin, answers: [] });
	expect(done.output()).toContain(`You're signed in as Ada at ${service.origin}`);
	expect([...service.requests, ...other.requests]).toEqual([]);
});

const readRecord = (name: string) =>
	JSON.parse(
		readFileSync(join(import.meta.dirname, "../../../fixtures/pr-482", `${name}.json`), "utf8"),
	);

/** The recorded review, pinned by a service, with a store of its own. */
async function recordedReview(policy: string) {
	const manifest = readSnapshotManifest(readRecord("snapshot-manifest"));
	const evidence = manifest.evidenceIds.flatMap((id) => {
		const read = validate("evidence", readRecord(`evidence/${id}`));
		return read.ok ? [read.value] : [];
	});
	const hosted = await standIn({ policy, readPull: () => manifest.comparison });
	const there = await setUp();
	await there.signIn();
	const session = readSession(there.directory);
	if (session === undefined) {
		throw new Error("Nobody is signed in.");
	}
	const { store } = await openCurrentStore(there.directory, () => {});
	const review = {
		reviewId: "rev_recorded",
		manifest,
		behaviorChanges: [],
		evidence,
		patterns: [],
	};
	const service = connectTo(hosted);
	const pull = { projectId: "project_1", projectRepositoryId: "binding_1", pullNumber: 482 };
	const pinned = await pinPullRequest(service, pull);
	const lines: Array<string> = [];
	const loop = await shareOpened(
		{ service, session, pull, pinned, policy: "full-analysis" },
		review,
		store,
		{
			directory: there.directory,
			say: (line) => void lines.push(line),
			report: (error) => void lines.push(String(error)),
		},
		{ areMarksRuledOn: true },
	);
	const preview = await previewSync({ pinned, localPolicy: "full-analysis", review });
	return { hosted, loop, lines, preview, directory: there.directory, review, store };
}

const FULL_LIST = 91;

test("C6: the policy, the summary and the list's path are there before anything is sent", async () => {
	const { hosted, loop, lines, preview, directory, review, store } =
		await recordedReview("metadata-only");
	const path = join(directory, "withheld", `${review.reviewId}.txt`);
	let before: Array<string> | undefined;
	hosted.before = ({ path: asked }) => {
		if (asked.endsWith("/runs") && before === undefined) {
			before = [...lines, readFileSync(path, "utf8")];
		}
		return undefined;
	};
	loop.start();
	await loop.stop();
	await store.close();

	const withheld = "withheld" in preview ? preview.withheld : [];
	expect(withheld).toHaveLength(FULL_LIST);
	const said = before?.join("\n");
	expect(said).toContain(`Under metadata-only, ${FULL_LIST} items of this review are withheld:`);
	expect(said).toMatch(/ {2}\d+ file paths: the policy/);
	expect(said).toContain(`Each one with its reason: ${path}`);
	const list = readFileSync(path, "utf8").trimEnd().split("\n");
	expect(list).toHaveLength(FULL_LIST);
	expect(list.every((line) => /^[^,]+, .+: the policy$/.test(line))).toBe(true);
	const [file] = review.manifest.files;
	expect(list).toContain(`file path, ${file?.newPath}: the policy`);
	expect(statSync(path).mode & 0o777).toBe(0o600);
	for (const { name } of [...review.manifest.systems, ...review.manifest.subsystems]) {
		expect(list.join("\n")).not.toContain(name);
	}
	// Each run replaces it, and what the policy withholds has no line of its own in the terminal.
	expect(lines.filter((line) => line.endsWith(": the policy")).length).toBeLessThan(15);
});

test("C6: with the list unwritable, the terminal has every item", async () => {
	const { hosted, loop, lines, directory, store } = await recordedReview("metadata-only");
	mkdirSync(join(directory, "withheld"));
	chmodSync(join(directory, "withheld"), 0o500);
	loop.start();
	await loop.stop();
	await store.close();

	const from = lines.indexOf("The list couldn't be saved, so here is each one:");
	expect(from).toBeGreaterThan(0);
	expect(lines.slice(from + 1, from + 1 + FULL_LIST).every((line) => line.startsWith("  "))).toBe(
		true,
	);
	expect(lines[from + 1 + FULL_LIST]).toBe(
		"The review is shared. What you submit from now on is sent by itself.",
	);
	expect(hosted.manifests()).toHaveLength(1);
});

test("C6: an item that a check withholds has its own line in the terminal", async () => {
	const { run, open, reviewOf } = await setUp();
	const done = await run({ answers: firstRun });
	const review = await reviewOf(done);
	const [file] = review.manifest.files;
	const change: Omit<BehaviorChange, "entity" | "proposedText"> = {
		id: "bc_1",
		sectionId: ":intro",
		baseText: null,
		origin: "authored",
		evidenceIds: [],
		verification: "unverified",
		anchors: [],
	};
	const { loop } = await open(done, {
		...review,
		behaviorChanges: [
			{ ...change, entity: { kind: "file", id: file?.fileId ?? "" }, proposedText: "return total" },
			{
				...change,
				entity: { kind: "system", id: "sys_a" },
				proposedText: "The password is hunter2!",
			},
		],
	});
	loop?.start();
	await loop?.stop();
	expect(done.lines).toContain(
		"  description of behavior, behavior_1 in src/orders/refund.ts: it reads like source code",
	);
	expect(done.lines).toContain(
		"  description of behavior, behavior_2: it looks like it holds a secret",
	);
	expect(done.output()).not.toMatch(/hunter2|return total/);
});

test("a finding that is withheld is counted, and has its own line when a check withholds it", async () => {
	const { run, open, reviewOf } = await setUp();
	const done = await run({ answers: firstRun });
	const review = await reviewOf(done);
	const evidence = [
		findingOn(review.manifest),
		findingOn(review.manifest, { id: "ev_2", summary: "return total" }),
		findingOn(review.manifest, { id: "ev_3", kind: "hypothesis" }),
		findingOn(review.manifest, { id: "ev_4", kind: "hypothesis" }),
	];
	const { loop } = await open(done, {
		...review,
		manifest: withFindings(review.manifest, evidence),
		evidence,
	});
	loop?.start();
	await loop?.stop();
	expect(done.lines).toContain(
		"  finding, finding_2 in src/orders/refund.ts: it reads like source code",
	);
	expect(done.lines).toContain("  2 findings: the policy");
	expect(done.output()).not.toContain("return total");
});

test("C6: a path with a line end in it stays one line of the list", async () => {
	const { run, reviewOf } = await setUp();
	const review = await reviewOf(await run({ answers: firstRun }));
	const [file] = review.manifest.files;
	if (file === undefined) {
		throw new Error("The review changes nothing.");
	}
	file.newPath = "a\nfile path, b\u001B[2J";
	expect(
		withheldLines([{ field: "file.newPath", id: file.fileId, reason: "policy" }], review),
	).toEqual(["file path, a�file path, b�[2J: the policy"]);
});

/** A binding that was confirmed while the workspace allowed `metadata-only`, and allows more now. */
async function widened() {
	const there = await setUp({ policy: "metadata-only" });
	const first = await there.run({ answers: firstRun });
	expect(first.output()).toContain("Policy: metadata-only");
	there.hosted.policy = "structured-evidence";
	return there;
}
const widerQuestion = "Share under structured-evidence from now on?";

test("C7: a wider policy comes with its preview, and a yes sends the paths", async () => {
	const { run, open, hosted } = await widened();
	const done = await run({ answers: [true] });

	expect(done.questions).toEqual([widerQuestion]);
	expect(
		isInOrder(
			placesOf(
				done,
				"wider than the one you confirmed, metadata-only",
				"Policy: structured-evidence",
				widerQuestion,
			),
		),
	).toBe(true);
	await syncOnce(await open(done));
	expect(hosted.bodies()).toContain("src/orders/refund.ts");
	expect((await run({ answers: [] })).questions).toEqual([]);
});

test("C7: a no and a run with no terminal send no path, and --policy asks again", async () => {
	const { run, open, hosted } = await widened();
	const silent = await run();
	expect(isShared(silent)).toBe(true);
	await syncOnce(await open(silent));

	const refused = await run({ answers: [false] });
	expect(refused.questions).toEqual([widerQuestion]);
	expect(refused.output()).toContain("`mergemap --policy structured-evidence`");
	await syncOnce(await open(refused));
	expect(hosted.manifests()).toHaveLength(1);
	expect(hosted.bodies()).not.toContain("refund.ts");

	// The same width isn't asked about again by itself.
	expect((await run({ answers: [] })).questions).toEqual([]);
	const policy = "structured-evidence";
	expect((await run({ policy })).output()).toContain("A wider policy needs a yes in a terminal");
	const asked = await run({ policy, answers: [true] });
	expect(asked.questions).toEqual([widerQuestion]);
	await syncOnce(await open(asked));
	expect(hosted.bodies()).toContain("refund.ts");
});

test("C7: a stricter --policy applies at once, and stays", async () => {
	const { run, open, hosted } = await setUp();
	await run({ answers: firstRun });
	expect((await run({ policy: "metadata-only" })).sharing).toMatchObject({
		policy: "metadata-only",
	});
	const later = await run({ answers: [] });
	expect(later.sharing).toMatchObject({ policy: "metadata-only" });
	await syncOnce(await open(later));
	expect(hosted.bodies()).not.toContain("refund.ts");
});

test("C7: --policy is held to the workspace's own, on a first run too", async () => {
	const { run } = await setUp({ policy: "metadata-only" });
	const first = await run({ answers: firstRun, policy: "full-analysis" });
	expect(first.sharing).toMatchObject({ policy: "metadata-only" });
	expect(first.output()).toContain("The workspace allows metadata-only at most");
	const later = await run({ answers: [], policy: "structured-evidence" });
	expect(later.sharing).toMatchObject({ policy: "metadata-only" });
});

/** What the command prints of the commits it compares, a line each. */
async function printedRevisions({ sharing, described }: Run, folder: string) {
	const shared = "service" in sharing ? sharing : undefined;
	const printed: Array<string> = [];
	const write = vi.spyOn(process.stdout, "write").mockImplementation((text) => {
		printed.push(String(text));
		return true;
	});
	const chosen = await chooseComparison(
		await openRepository(folder),
		{ head: "HEAD" },
		{
			review: described,
			pinned: shared?.revisions,
			targetBranch: shared?.pinned?.targetBranch,
		},
	);
	write.mockRestore();
	return { printed, ...chosen };
}

test("C8: the printed SHAs are the pinned ones, though the local origin/main is older", async () => {
	const { run, open, checkout, base, head, older, hosted } = await setUp();
	const done = await run({ answers: firstRun });
	if (!("revisions" in done.sharing) || done.sharing.revisions === undefined) {
		throw new Error("The pull request isn't pinned.");
	}
	const { printed, revisions, isPushed } = await printedRevisions(done, checkout.folder);

	expect(base).not.toBe(older);
	expect(revisions).toEqual({ targetTip: base, base, head, method: "provider" });
	expect(isPushed).toBe(true);
	expect(printed.map((line) => line.split(/\s+/).slice(0, 2))).toEqual([
		["Target", base],
		["Base", base],
		["Head", head],
	]);
	await syncOnce(await open(done));
	expect(hosted.manifests()[0]?.comparison).toMatchObject({ base, head });
});

test("target branch: the name that the service gives is beside the pinned commit", async () => {
	const { run, checkout, base, pulls, head } = await setUp();
	const pull = { repositoryId: "repo_there", targetTip: base, base, head };
	pulls.set(PULL, { ...pull, targetBranch: "release/2.x" });

	for (const answers of [firstRun, []]) {
		const { printed } = await printedRevisions(await run({ answers }), checkout.folder);
		expect(printed[0]).toBe(`Target  ${base}  release/2.x\n`);
	}
});

test("target branch: with no name from the service, the line names no branch of this checkout", async () => {
	const { run, checkout, base, service } = await setUp();
	const unnamed = `Target  ${base}  the pull request's target\n`;
	const first = await printedRevisions(await run({ answers: firstRun }), checkout.folder);
	expect(first.printed[0]).toBe(unnamed);

	await service.stop();
	const alone = await printedRevisions(await run({ answers: [] }), checkout.folder);
	expect(alone.printed[0]).toBe(unnamed);
});

test("target branch: a review that isn't shared names the branch it compares with", async () => {
	const { run, checkout, older } = await setUp();
	const { printed } = await printedRevisions(await run({ answers: [false] }), checkout.folder);
	expect(printed[0]).toBe(`Target  ${older}  origin/main\n`);
});

test("C9: an uncommitted edit changes no request", async () => {
	const there = await setUp();
	const { run, open, hosted, checkout } = there;
	const done = await run({ answers: firstRun });
	await syncOnce(await open(done));
	const before = hosted.requests.map(({ path, body }) => [path, body]);

	hosted.requests.length = 0;
	write(checkout.folder, "src/orders/refund.ts", "export const EDITED = 3;\n");
	write(checkout.folder, "src/EDITED.ts", "EDITED\n");
	const again = await run();
	await syncOnce(await open(again));
	expect(isShared(again)).toBe(true);
	const pinAndStart = (requests: typeof before) =>
		requests.filter(([path = ""]) => /comparisons$|runs$/.test(path));
	expect(pinAndStart(hosted.requests.map(({ path, body }) => [path, body]))).toEqual(
		pinAndStart(before),
	);
	expect(hosted.bodies()).not.toContain("EDITED");
});

test("C9: an unpushed commit sends nothing, creates no project and says why", async () => {
	const { run, commit, hosted, sentOf } = await setUp();
	const head = commit("export const a = 3;\n");
	const done = await run({ answers: [true] });

	expect(isShared(done)).toBe(false);
	expect(done.output()).toContain(
		`No pull request of ${REPOSITORY} has ${head.slice(0, 7)} as its head. Push your commits`,
	);
	expect([hosted.projects, sentOf()]).toEqual([[], []]);

	const named = await run({ answers: ["Widgets"], pull: PULL });
	expect(named.output()).toContain(`Pull request #${PULL} is at`);
	expect(named.questions).not.toContain(shareQuestion);
	expect(sentOf()).toEqual([]);
});

test("C9: a head that no pull request has sends nothing, also with a saved binding", async () => {
	const { run, commit, checkout, hosted, sentOf } = await setUp();
	await run({ answers: firstRun });
	const projects = hosted.projects.length;
	commit("export const a = 4;\n");
	const moved = await run();
	expect(moved.output()).toContain(`Pull request #${PULL} is at`);
	expect(moved.output()).toContain(stays);

	checkout.git("checkout", "--quiet", "-b", "other");
	const other = await run();
	expect(other.output()).toContain("No pull request of");
	expect([hosted.projects.length, sentOf()]).toEqual([projects, []]);
});

test("C9: a branch with a new pull request is found again", async () => {
	const { run, commit, pulls, base } = await setUp();
	await run({ answers: firstRun });
	const head = commit("export const a = 5;\n");
	pulls.set(13, { repositoryId: "repo_there", targetTip: base, base, head });
	expect((await run()).output()).toContain(`${REPOSITORY} #13.`);
	expect((await run({ findPulls: async () => undefined })).output()).toContain("#13.");
});

test("C9: another base than the pull request's keeps the review here", async () => {
	const { run, older, sentOf } = await setUp();
	await run({ answers: firstRun });
	for (const given of [{ base: older }, { target: "origin/main" }]) {
		const done = await run({ ...given, answers: [], pull: PULL });
		expect(done.output()).toContain("this review was given another base");
	}
	expect(isShared(await run({ target: "target", pull: PULL }))).toBe(true);
	expect(sentOf()).toEqual([]);
});

test("C9: a base that this clone doesn't have keeps the review here", async () => {
	const { run, pulls, head } = await setUp();
	pulls.set(PULL, { repositoryId: "r", targetTip: "e".repeat(40), base: "e".repeat(40), head });
	const done = await run({ answers: [true, "Widgets"] });
	expect(done.output()).toContain("This clone doesn't have eeeeeee");
	expect(done.output()).toContain(stays);
});

test.each(["signed out", "signed in with no binding"])(
	"C16: work done %s is all there after the binding, and as much arrives as was said",
	async (when) => {
		const there = await setUp();
		const { run, open, reviewOf, directory, hosted } = there;
		if (when !== "signed out") {
			await there.signIn();
		}
		const before = await run();
		expect(isShared(before)).toBe(false);
		const { store } = await openCurrentStore(directory, () => {});
		const review = await reviewOf(before);
		const [mark, comment, decision] = await workOn(review);
		if (mark === undefined || comment?.kind !== "add-comment" || decision === undefined) {
			throw new Error("The work isn't as expected.");
		}
		await act(store, review, [mark, comment, decision]);
		await act(store, review, [{ kind: "decide", decision: "comment", body: "On an older push." }], {
			comparisonId: "cmp_older",
		});
		const scope = {
			reviewId: review.reviewId,
			reviewerId: "local",
			comparisonId: review.manifest.comparison.id,
		};
		await store.drafts.keep(scope, { anchor: comment.anchor, body: "An unsent draft." });
		const read = async ({ reviews, drafts }: LocalStore) => ({
			events: await reviews.transaction(review.reviewId, async ({ events }) => events),
			drafts: await drafts.list(scope),
		});
		const work = await read(store);
		expect([work.events.length, work.drafts.length]).toEqual([4, 1]);
		await store.close();

		const done = await run({ answers: when === "signed out" ? firstRun : firstRun.slice(1) });
		const opened = await open(done, review);
		expect(await read(opened.store)).toEqual(work);
		expect(done.output()).toContain("3 earlier actions on these commits will be sent.");
		expect(done.output()).toContain("1 earlier action on other commits stays on this machine.");
		expect(done.output()).toContain("1 draft stays on this machine.");
		expect(await hosted.events()).toEqual([]);

		await syncOnce(opened);
		// The service calls the repository something else than this machine does.
		expect(hosted.manifests()[0]?.comparison.repositoryId).toBe("repo_there");
		expect(review.manifest.comparison.repositoryId).not.toBe("repo_there");
		expect((await hosted.events()).map(({ action }) => action.kind)).toEqual([
			"mark-file",
			"add-comment",
			"decide",
		]);
		expect(await read(opened.store)).toEqual(work);
		expect(hosted.bodies()).not.toContain("An unsent draft.");
	},
);

test("C18: a 404 to the binding names both causes, and the review stays here", async () => {
	const { run, sentOf } = await setUp({ repositories: [] });
	const done = await run({ answers: [true, "Widgets"] });
	expect(isShared(done)).toBe(false);
	expect(done.output()).toContain("your own GitHub account has no access to it");
	expect(done.output()).toContain("the Mergemap GitHub App isn't installed on it");
	expect(done.output()).toContain(stays);
	expect(sentOf()).toEqual([]);
});

test("C18: a 404 to the pin names the number first, and the causes with a saved binding only", async () => {
	const { run, pulls } = await setUp();
	const wrong = await run({ answers: firstRun, pull: 99 });
	expect(wrong.output()).toContain(`The service finds no pull request #99 in ${REPOSITORY}.`);
	expect(wrong.output()).not.toContain("GitHub App");

	await run({ answers: [1, true] });
	pulls.clear();
	const later = await run();
	const said = later.lines.find((line) => line.includes("can't reach")) ?? "";
	expect(said).toMatch(/#12 .*Check the number\..*no access.*GitHub App/);
	expect(isShared(later)).toBe(false);
});

test("C18: a 401 with a working account says to sign in with GitHub in the browser", async () => {
	const { run, hosted, service } = await setUp();
	await run({ answers: firstRun });
	hosted.before = ({ path }) =>
		path.endsWith("/comparisons") ? Response.json({}, { status: 401 }) : undefined;
	service.requests.length = 0;
	const done = await run({ answers: [] });
	expect(done.output()).toContain(`Sign in with GitHub at ${service.origin} in the browser`);
	expect(done.output()).not.toContain("mergemap sign-in");
	expect(service.paths()).toContain(ME_PATH);
	expect(done.sharing).toEqual({ signInNeeded: false });
});

test("an unreachable service leaves a saved binding to wait, under no wider policy", async () => {
	const { run, service, open } = await setUp();
	await run({ answers: firstRun });
	await service.stop();
	const waiting = await run({ policy: "metadata-only" });
	expect(waiting.sharing).toMatchObject({ policy: "metadata-only", pull: { pullNumber: PULL } });
	expect(waiting.sharing).not.toHaveProperty("pinned");
	expect(waiting.output()).toContain("is shared once the service answers");
	const { loop } = await open(waiting);
	expect(await loop?.state()).toMatchObject({ isSharing: true, items: [{ state: "pending" }] });
	// Nobody can say yes to a wider one before the service has answered.
	const wider = await run({ policy: "full-analysis", answers: [] });
	expect(wider.sharing).toMatchObject({ policy: "metadata-only" });
});

test("an unreachable service shares nothing with no saved binding", async () => {
	const { run, service, signIn } = await setUp();
	await signIn();
	await service.stop();
	const done = await run({ answers: [] });
	expect(done.output()).toContain(`can't be reached. ${stays}`);
	expect(isShared(done)).toBe(false);
});

test("an unreachable service leaves the commits that were pinned on this head", async () => {
	const { run, service, pulls, older, base, head, commit } = await setUp();
	// Not what the local Git resolves, which is `older`.
	const revisions = { targetTip: head, base, head, method: "provider" };
	pulls.set(PULL, { repositoryId: "repo_there", targetTip: head, base, head });
	await run({ answers: firstRun });
	await service.stop();
	const known = await run();
	expect(known.sharing).toMatchObject({ revisions });
	expect(known.output()).toContain("is shared once the service answers.");

	const other = await run({ base: older });
	expect(isShared(other)).toBe(false);
	expect(other.output()).toContain("this review was given another base");
	expect(other.output()).not.toContain("once the service answers");

	const unknown = `Once the service answers, it's shared if pull request #${PULL} has the same base and head.`;
	commit("export const a = 3;\n");
	const moved = await run();
	expect(moved.sharing).toMatchObject({ pull: { pullNumber: PULL }, revisions: undefined });
	expect(moved.output()).toContain(unknown);
});

test("the commits of one head outlast a run on another, and never serve another pull request", async () => {
	const { run, service, checkout, base, head, commit } = await setUp();
	await run({ answers: firstRun });
	await service.stop();
	commit("export const a = 3;\n");
	await run();
	checkout.git("reset", "--quiet", "--hard", head);
	expect((await run()).sharing).toMatchObject({ revisions: { base, head } });

	const named = await run({ pull: 13 });
	expect(named.sharing).toMatchObject({ pull: { pullNumber: 13 }, revisions: undefined });
	expect(named.output()).toContain("it's shared if pull request #13 has the same base and head");
	// The number stays, with no commits, so the next run promises nothing either.
	expect((await run()).sharing).toMatchObject({ pull: { pullNumber: 13 }, revisions: undefined });
});

test("earlier work is promised only for commits that were pinned", async () => {
	const { run, open, reviewOf, service, commit } = await setUp();
	await run({ answers: firstRun });
	await service.stop();
	const known = await run();
	const review = await reviewOf(known);
	const { store } = await open(known);
	await act(store, review, await workOn(review));
	await open(known, review);
	expect(known.output()).toContain("3 earlier actions on these commits will be sent.");

	commit("export const a = 3;\n");
	const moved = await run();
	await open(moved, review);
	expect(moved.output()).toContain(
		"3 earlier actions on these commits will be sent if the pull request has the same base and head.",
	);
});

test("a pin that comes after the review opened is kept for the next run", async () => {
	const { run, open, service, pulls, base, commit } = await setUp();
	await run({ answers: firstRun });
	const head = commit("export const a = 3;\n");
	const pinned = { repositoryId: "repo_there", targetTip: base, base, head };
	pulls.set(PULL, pinned);
	await service.stop();
	const waiting = await run();
	expect(waiting.sharing).toMatchObject({ revisions: undefined });
	const { loop } = await open(waiting);
	// Another run has made the policy stricter meanwhile.
	await run({ policy: "metadata-only" });
	await service.restart();
	await syncOnce({ loop });
	await service.stop();
	const known = await run();
	expect(known.sharing).toMatchObject({ revisions: { base, head }, policy: "metadata-only" });

	// The pull request moves on, which says nothing new of this head.
	const { loop: later } = await open(known);
	pulls.set(PULL, { ...pinned, head: "e".repeat(40) });
	await service.restart();
	await syncOnce({ loop: later });
	await service.stop();
	expect((await run()).sharing).toMatchObject({ revisions: { base, head } });
});

test("a late pin doesn't bring back a binding that was removed", async () => {
	const { run, open, service, directory } = await setUp();
	await run({ answers: firstRun });
	await service.stop();
	const waiting = await run();
	const { loop } = await open(waiting);
	removeBindings(directory);
	await service.restart();
	await syncOnce({ loop });
	expect(waiting.lines).toContain(sharedLine);
	expect(existsSync(join(directory, "bindings"))).toBe(false);
});

test("an earlier review on other commits is promised nothing", async () => {
	const { run, open, reviewOf, service, older } = await setUp();
	await run({ answers: firstRun });
	await service.stop();
	const done = await run();
	const review = await reviewOf(done);
	const { manifest } = review;
	const earlier = {
		...review,
		manifest: { ...manifest, comparison: { ...manifest.comparison, base: older } },
	};
	const { store } = await open(done, earlier);
	await act(store, earlier, await workOn(earlier));
	const { loop } = await open(done, earlier);
	await loop?.stop();
	expect(done.output()).toContain(
		"3 earlier actions on these commits will be sent if the pull request has the same base and head.",
	);
	expect(done.lines.at(-1)).toContain("The next run sends them if the pull request has");
});

test("a slow service gets a reason for the wait", async () => {
	const { run, hosted } = await setUp();
	await run({ answers: firstRun });
	const quick = await run();
	expect(quick.output()).not.toContain("Waiting for");
	hosted.after = async ({ path }, response) => {
		if (path.endsWith("/comparisons")) {
			await new Promise((resolve) => {
				setTimeout(resolve, 1300);
			});
		}
		return response;
	};
	expect((await run()).output()).toMatch(/^Waiting for http/m);
});

test("a slow answer of the reviewer isn't a wait for the service", async () => {
	const { run, signIn } = await setUp();
	await signIn();
	const done = await run({ answers: firstRun.slice(1), thinkingMs: 1100 });
	expect(isShared(done)).toBe(true);
	expect(done.output()).not.toContain("Waiting for http");
});

test("Ctrl+C ends a run at a question and at a request, and nothing else does", async () => {
	const { run, hosted } = await setUp();
	await run({ answers: firstRun });
	const controller = new AbortController();
	hosted.after = async (_request, response) => {
		controller.abort(new Error("Stopped."));
		await new Promise((resolve) => {
			setTimeout(resolve, 300);
		});
		return response;
	};
	await expect(run({ signal: controller.signal })).rejects.toThrow("Stopped.");
});

test.each([
	["no remote", undefined],
	["a remote elsewhere", "git@gitlab.com:acme/widgets.git"],
	["an SSH alias", "git@github-work:acme/widgets.git"],
])("a checkout with %s says that it can't be shared, and asks nothing", async (_, address) => {
	const { run, checkout, service } = await setUp();
	if (address === undefined) {
		checkout.git("remote", "remove", "origin");
	} else {
		checkout.git("remote", "set-url", "origin", address);
	}
	const target = "target";
	const done = await run({ target, answers: [] });
	expect(done.output()).toContain("Only a repository with a remote on github.com");
	expect((await run({ target })).lines).toEqual([]);
	expect(service.requests).toEqual([]);
});

test("without MERGEMAP_SERVICE nothing is said, unless an option for sharing is given", async () => {
	const { run } = await setUp();
	expect((await run({ address: "", answers: [] })).lines).toEqual([]);
	expect((await run({ address: "", answers: [], pull: 3 })).output()).toContain(
		"needs MERGEMAP_SERVICE",
	);
});

test("an address that isn't safe is a sentence, and the review still opens", async () => {
	const { run } = await setUp();
	const done = await run({ address: "http://mergemap.example", answers: [] });
	expect(done.output()).toContain("isn't a safe address");
	expect(done.lines.at(-1)).toBe(stays);
});

const fails = () => Promise.reject(new Error("Unheard of."));

test("a problem that nobody expected keeps the review here too", async () => {
	const { run } = await setUp();
	const done = await run({ answers: [true], findPulls: fails });
	expect(done.output()).toContain("Unheard of.");
	expect(done.lines.at(-1)).toBe(stays);
});
