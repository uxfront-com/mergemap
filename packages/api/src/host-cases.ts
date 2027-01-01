import { IncompatibleSchemaVersionError, SCHEMA_VERSION, validate } from "@mergemap/contracts";
import type {
	Anchor,
	ApiError,
	FileChange,
	Pattern,
	ReviewAction,
	ReviewEventRequest,
	SnapshotManifest,
} from "@mergemap/contracts";
import { checkAnchor, isActive, manifestDigest } from "@mergemap/review";
import type { HeldEarlier } from "@mergemap/review";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { expect, test } from "vitest";

import type {
	EarlierAnswer,
	EventAnswer,
	EventsAnswer,
	LinesAnswer,
	ReviewAnswer,
} from "./answers";
import type { ReviewHost } from "./host";
import { blobs, files, madeUpReview, movedOn, pushedOn } from "./made-up-review";
import type { MadeUpReview } from "./made-up-review";
import { reviewRoutes } from "./routes";

/** Someone who calls the host: the ID it knows them by, and the headers of their requests. */
export interface HostCaller {
	id: string;
	headers: Record<string, string>;
}

/** What a request goes to. A Hono app fits it. */
type Served = Pick<Hono, "request">;

/** A host that holds one made-up review, with nothing done on it yet. */
export interface HostSetup<V extends { id: string }> {
	host: ReviewHost<V>;
	/** The ID the host holds the review under. */
	reviewId: string;
	/**
	 * The app that serves a host's routes under `/api/v1`, for a program that puts more in front of
	 * them. It takes the host, since a case may replace some of its calls. By default, the routes
	 * alone.
	 */
	serve?(host: ReviewHost<V>): Served;
	/** Someone who may see the review. */
	reviewer: HostCaller;
	/** Makes another snapshot the review's current one. */
	move(manifest: SnapshotManifest): Promise<void>;
}

/** The same, on a host that keeps the comparisons a review had. */
export interface HistoryHostSetup<V extends { id: string }> extends HostSetup<V> {
	/** Loses a saved snapshot, as a cache that was cleared does. */
	lose(snapshotId: string): Promise<void>;
}

/** The same, on a host that more than one person calls. */
export interface SharedHostSetup<V extends { id: string }> extends HostSetup<V> {
	other: HostCaller;
}

const digest = `sha256:${"5".repeat(64)}`;
const anchor: Anchor = {
	comparisonId: "cmp_1",
	fileId: files.changed,
	blob: blobs.changedNew,
	state: "current",
	target: { kind: "file" },
};
const markChanged: ReviewAction = {
	kind: "mark-file",
	fileId: files.changed,
	contextDigest: digest,
};
const comment = (commentId: string, on = anchor, body = "Why three?"): ReviewAction => ({
	kind: "add-comment",
	commentId,
	anchor: on,
	body,
});
const firstLine = "&side=new&start=1&end=1";
const findingId = "ev_1";
const finding = (
	kind: "resolve-finding" | "reopen-finding",
	evidenceId = findingId,
): ReviewAction => ({ kind, evidenceId });
const requestOf = (
	operationId: string,
	action: ReviewAction,
	snapshotId = "snap_1",
): ReviewEventRequest => ({ operationId, snapshotId, action });

const decide = (body: string): string =>
	JSON.stringify(requestOf("op_1", { kind: "decide", decision: "comment", body }));

const served = <V extends { id: string }>(host: ReviewHost<V>): Served =>
	new Hono().route("/api/v1", reviewRoutes(host));

const pathOf = (reviewId: string) => `/reviews/${encodeURIComponent(reviewId)}`;

/** Calls the routes a host is served by as one person, on the review it holds. */
function callerOf<V extends { id: string }>(
	{ reviewId, serve = served }: Pick<HostSetup<V>, "reviewId" | "serve">,
	host: ReviewHost<V>,
	{ headers }: HostCaller,
) {
	const app = serve(host);
	const get = async (path: string) => app.request(`/api/v1${path}`, { headers });
	const post = async (body: string, init: Record<string, string> = {}, id = reviewId) =>
		app.request(`/api/v1${pathOf(id)}/events`, {
			method: "POST",
			headers: { "content-type": "application/json", ...headers, ...init },
			body,
		});
	const send = (request: ReviewEventRequest) => post(JSON.stringify(request));
	const read = async <T>(path: string): Promise<T> => {
		const response = await get(path);
		expect(response.status, path).toBe(200);
		return response.json();
	};
	/** Asks for a part of a file as its path has it, read through a review. */
	const getOf =
		(part: "patch" | "anchor" | "lines") =>
		async (fileId: string, { line = "", snapshotId = "snap_1", through = reviewId } = {}) =>
			get(
				`/snapshots/${snapshotId}/files/${fileId}/${part}?review=${encodeURIComponent(through)}${line}`,
			);
	return {
		get,
		post,
		send,
		/** Sends a request that has to be applied, and gives its answer. */
		apply: async (request: ReviewEventRequest): Promise<EventAnswer> => {
			const response = await send(request);
			expect(response.status, JSON.stringify(request)).toBe(201);
			return response.json();
		},
		review: () => read<ReviewAnswer>(pathOf(reviewId)),
		/** The review as a query asks for it, like `?comparison=cmp_1`. */
		reviewAt: (query: string) => read<ReviewAnswer>(pathOf(reviewId) + query),
		getReview: (query: string) => get(pathOf(reviewId) + query),
		earlier: () => read<EarlierAnswer>(`${pathOf(reviewId)}/earlier`),
		events: (after = 0) => read<EventsAnswer>(`${pathOf(reviewId)}/events?after=${after}`),
		getEvents: (query: string, id = reviewId) => get(`${pathOf(id)}/events${query}`),
		getPatch: getOf("patch"),
		/** `line` is the rest of the query, like `&side=new&line=1`. */
		getAnchor: getOf("anchor"),
		/** The same, like `&side=new&start=1&end=3`. */
		getLines: getOf("lines"),
		/** Each route once. */
		everyRoute: () =>
			Promise.all([
				get(pathOf(reviewId)),
				get(`${pathOf(reviewId)}/events?after=0`),
				getOf("patch")(files.changed),
				getOf("anchor")(files.changed),
				getOf("lines")(files.changed, { line: firstLine }),
				send(requestOf("op_every", markChanged)),
			]),
	};
}

/** Checks an error's status and code, and that its body is the contract's and gives nothing away. */
async function expectError(
	response: Response,
	status: number,
	code: ApiError["code"],
): Promise<string> {
	const text = await response.text();
	expect([response.status, JSON.parse(text).code], text).toEqual([status, code]);
	expect(validate("api-error", JSON.parse(text)).ok).toBe(true);
	expect(text).not.toMatch(/\/Users|\/home|\/private|\bat \w|\.ts\b/);
	return text;
}

/** What a failing disk says, with a path and a stack no caller may see. */
const failure = new Error("EACCES: permission denied, open '/Users/someone/project/log.sqlite'");

/** The host with some of its calls replaced. */
const withCalls = <V extends { id: string }>(
	host: ReviewHost<V>,
	calls: Partial<ReviewHost<V>>,
): ReviewHost<V> => ({
	viewer: (context) => host.viewer(context),
	review: (viewer, reviewId, asked) => host.review(viewer, reviewId, asked),
	events: (viewer, reviewId, after) => host.events(viewer, reviewId, after),
	snapshot: (viewer, reviewId, snapshotId, asked) =>
		host.snapshot(viewer, reviewId, snapshotId, asked),
	earlier: async (viewer, reviewId) => host.earlier?.(viewer, reviewId),
	transaction: (viewer, reviewId, work, request) =>
		host.transaction(viewer, reviewId, work, request),
	report: () => {},
	...calls,
});

/** A host that fails as it saves an event, once the event's marks are written. */
const withFailingAppend = <V extends { id: string }>(host: ReviewHost<V>): ReviewHost<V> =>
	withCalls(host, {
		transaction: (viewer, id, work, request) =>
			host.transaction(
				viewer,
				id,
				(held) =>
					work({
						...held,
						append: async () => {
							throw failure;
						},
					}),
				request,
			),
	});

/** A host whose every read and write throws what `errorOf` makes. */
function throwing<V extends { id: string }>(host: ReviewHost<V>, errorOf: () => Error) {
	const reported: Array<unknown> = [];
	const fail = async () => {
		throw errorOf();
	};
	const failing = withCalls(host, {
		review: fail,
		events: fail,
		snapshot: fail,
		transaction: fail,
		report: (given) => void reported.push(given),
	});
	return { failing, reported };
}

/**
 * Registers the cases every host has to pass, for one person who calls it: what each route
 * answers, repeats, conflicts and errors.
 *
 * @param open Gives a host that holds this review, once for each case.
 */
export function hostCases<V extends { id: string }>(
	open: (review: MadeUpReview) => Promise<HostSetup<V>>,
): void {
	const opened = async () => {
		const review = await madeUpReview();
		const setup = await open(review);
		/** Calls a host in place of the one that was opened, as the reviewer. */
		const callerOn = (host: ReviewHost<V>) => callerOf(setup, host, setup.reviewer);
		return { ...setup, content: review, callerOn, caller: callerOn(setup.host) };
	};

	test("C11: a review answers its manifest, and nothing done on it yet", async () => {
		const { caller, content, reviewId, reviewer } = await opened();

		const { manifest, title, evidence } = content;
		const answer = await caller.review();
		expect(answer).toEqual({
			// What a host knows of the pull request, how the files compare with the provider's list, the
			// workspace it names and the comparisons it keeps are its own to test.
			pullRequest: answer.pullRequest,
			checks: answer.checks,
			commits: answer.commits,
			binding: answer.binding,
			providerCheck: answer.providerCheck,
			history: answer.history,
			id: reviewId,
			viewerId: reviewer.id,
			manifest,
			title,
			evidence,
			behaviorChanges: [],
			patterns: [],
			paths: [],
			marks: [],
			comments: [],
			resolvedFindings: [],
			cursor: 0,
		});
	});

	test("a finding that is resolved stays so until it's opened again", async () => {
		const { caller, content, move } = await opened();
		const resolve = requestOf("op_1", finding("resolve-finding"));

		const first = await caller.apply(resolve);
		expect(first).toMatchObject({ event: { action: finding("resolve-finding") }, marks: [] });
		expect(validate("review-event", first.event)).toEqual({ ok: true, value: first.event });
		expect((await caller.review()).resolvedFindings).toEqual([findingId]);

		await caller.apply(requestOf("op_2", finding("reopen-finding")));
		expect(await caller.review()).toMatchObject({ resolvedFindings: [], cursor: 2 });

		await caller.apply(requestOf("op_3", finding("resolve-finding")));
		await move(movedOn(content));
		expect((await caller.review()).resolvedFindings).toEqual([]);
	});

	test("a finding's action that is sent again gives the first event, and writes nothing", async () => {
		const { caller } = await opened();
		for (const [index, kind] of (["resolve-finding", "reopen-finding"] as const).entries()) {
			const request = requestOf(`op_${kind}`, finding(kind));
			const first = await caller.apply(request);
			const repeat = await caller.send(request);
			expect(repeat.status).toBe(200);
			expect(await repeat.json()).toEqual(first);
			expect((await caller.events()).events).toHaveLength(index + 1);
		}
		const used = requestOf("op_resolve-finding", finding("reopen-finding"));
		await expectError(await caller.send(used), 409, "conflict");
	});

	test("a finding that the review doesn't have is refused, and writes nothing", async () => {
		const { caller } = await opened();
		for (const kind of ["resolve-finding", "reopen-finding"] as const) {
			for (const id of ["ev_x", files.changed, "constructor"]) {
				const response = await caller.send(requestOf(`op_${kind}`, finding(kind, id)));
				await expectError(response, 400, "invalid_request");
			}
		}
		expect((await caller.events()).cursor).toBe(0);
	});

	test("some lines of a file are the text of that side, of an unchanged file too", async () => {
		const { caller, content } = await opened();
		const at = async (fileId: string, line: string): Promise<LinesAnswer> => {
			const response = await caller.getLines(fileId, { line });
			expect(response.status).toBe(200);
			return response.json();
		};
		const linesOf = (blob: string) => content.texts[blob]?.split(/(?<=\n)/) ?? [];

		expect(await at(files.changed, "&side=old&start=2&end=3")).toEqual({
			firstLine: 2,
			lines: linesOf(blobs.changedOld).slice(1, 3),
		});
		expect(await at(files.changed, "&side=new&start=2&end=99")).toEqual({
			firstLine: 2,
			lines: linesOf(blobs.changedNew).slice(1),
		});
		for (const side of ["old", "new"]) {
			expect(await at(files.unchanged, `&side=${side}&start=1&end=1`)).toEqual({
				firstLine: 1,
				lines: linesOf(blobs.unchanged),
			});
		}
	});

	test("the lines of a file whose text isn't there are unavailable, and past its end not found", async () => {
		const { caller } = await opened();
		const binary = await caller.getLines(files.binary, { line: firstLine });
		expect(JSON.parse(await expectError(binary, 404, "unavailable")).reason).toBe("missing");
		const past = await caller.getLines(files.changed, { line: "&side=old&start=4&end=5" });
		await expectError(past, 404, "not_found");
	});

	test("C11: a review answers the marks, comments and decision its events made", async () => {
		const { caller, reviewer } = await opened();

		const marked = await caller.apply(requestOf("op_1", markChanged));
		const added = await caller.apply(requestOf("op_2", comment("comment_1")));
		const decided = await caller.apply(
			requestOf("op_3", { kind: "decide", decision: "approve", body: "" }),
		);

		expect(marked.marks).toEqual([
			expect.objectContaining({ fileId: files.changed, reviewerId: reviewer.id }),
		]);
		expect(added.marks).toEqual([]);
		expect(await caller.review()).toMatchObject({
			marks: marked.marks,
			comments: [
				{
					id: "comment_1",
					actorId: reviewer.id,
					anchor,
					body: "Why three?",
					at: added.event.at,
				},
			],
			decision: { kind: "approve", body: "", at: decided.event.at },
			cursor: decided.event.sequence,
		});
		for (const { event } of [marked, added, decided]) {
			expect(validate("review-event", event)).toEqual({ ok: true, value: event });
		}
	});

	test("C11: taking a mark off answers the mark with both of its events", async () => {
		const { caller } = await opened();
		await caller.apply(requestOf("op_1", markChanged));

		const { marks } = await caller.apply(
			requestOf("op_2", { kind: "unmark-file", fileId: files.changed }),
		);

		expect(marks.map(({ history }) => history.map(({ kind }) => kind))).toEqual([
			["marked", "unmarked"],
		]);
		expect((await caller.review()).marks).toEqual(marks);
		// There is nothing left to take off, so the next one writes no mark.
		const again = requestOf("op_3", { kind: "unmark-file", fileId: files.changed });
		expect((await caller.apply(again)).marks).toEqual([]);
	});

	test("C11: a removed comment is gone, and a restored one keeps its first time", async () => {
		const { caller } = await opened();
		const { event } = await caller.apply(requestOf("op_1", comment("comment_1")));

		await caller.apply(requestOf("op_2", { kind: "remove-comment", commentId: "comment_1" }));
		expect((await caller.review()).comments).toEqual([]);

		await caller.apply(requestOf("op_3", { kind: "restore-comment", commentId: "comment_1" }));
		expect((await caller.review()).comments).toEqual([
			expect.objectContaining({ id: "comment_1", at: event.at }),
		]);
	});

	test("C11: a patch is its record, and a file with none says why", async () => {
		const { caller, content } = await opened();

		const complete = await caller.getPatch(files.changed);
		expect(complete.status).toBe(200);
		expect(await complete.json()).toEqual(content.patches[0]);

		const binary = await caller.getPatch(files.binary);
		expect(binary.status).toBe(200);
		const record = await binary.json();
		expect(validate("file-patch", record).ok).toBe(true);
		expect(record.content).toEqual({ kind: "unavailable", reason: "binary" });
	});

	test("C11: an anchor is on a line, or on the whole file", async () => {
		const { caller } = await opened();
		const at = async (fileId: string, line = "") => {
			const response = await caller.getAnchor(fileId, { line });
			expect(response.status).toBe(200);
			return response.json();
		};

		const line = await at(files.changed, "&side=old&line=3");
		expect(checkAnchor(line).ok).toBe(true);
		expect(line).toMatchObject({
			blob: blobs.changedOld,
			target: { kind: "lines", side: "old", startLine: 3, endLine: 3 },
		});
		expect(await at(files.changed)).toEqual(anchor);
		expect(await at(files.binary)).toMatchObject({ blob: blobs.binaryNew });
		expect(await at(files.unchanged, "&side=new&line=1")).toMatchObject({ blob: blobs.unchanged });
		// The line's anchor is one a comment can be on.
		await caller.apply(requestOf("op_1", comment("comment_1", line)));
	});

	test("C11: the events after a cursor come in order, with the cursor to go on from", async () => {
		const { caller } = await opened();
		expect(await caller.events()).toEqual({ events: [], cursor: 0 });
		const sent = [];
		for (const commentId of ["comment_1", "comment_2", "comment_3"]) {
			sent.push((await caller.apply(requestOf(`op_${commentId}`, comment(commentId)))).event);
		}

		const all = await caller.events();
		expect(all).toEqual({ events: sent, cursor: sent.at(-1)?.sequence });
		expect((await caller.events(sent[0]?.sequence)).events).toEqual(sent.slice(1));
		expect(await caller.events(all.cursor)).toEqual({ events: [], cursor: all.cursor });
	});

	test("C10: whatever the review doesn't have gets the bytes an unknown ID gets", async () => {
		const { caller } = await opened();
		const body = await expectError(await caller.get("/reviews/rev_x"), 404, "not_found");
		const request = JSON.stringify(requestOf("op_1", markChanged));

		for (const response of [
			await caller.getEvents("?after=0", "rev_x"),
			await caller.post(request, {}, "rev_x"),
			await caller.get(`/reviews/${encodeURIComponent("../../etc/passwd")}`),
			await caller.getPatch(files.changed, { snapshotId: "snap_x" }),
			await caller.getAnchor(files.changed, { snapshotId: "snap_x" }),
			await caller.getPatch(files.changed, { snapshotId: encodeURIComponent("../snap_1") }),
			...(await Promise.all(
				[
					"file_x",
					files.unchanged,
					blobs.changedNew,
					"src%2Fchanged.ts",
					encodeURIComponent("../src/changed.ts"),
					"%252e%252e%252fsrc",
					"%00",
					"%E0%A4%A",
				].map((fileId) => caller.getPatch(fileId)),
			)),
			await caller.getAnchor("file_x"),
			await caller.getLines("file_x", { line: firstLine }),
			await caller.getLines(blobs.changedNew, { line: firstLine }),
			await caller.getLines(files.changed, { snapshotId: "snap_x", line: firstLine }),
			await caller.getAnchor(blobs.changedNew, { line: "&side=new&line=1" }),
			await caller.getAnchor(files.changed, { line: "&side=new&line=99" }),
		]) {
			expect(await expectError(response, 404, "not_found")).toBe(body);
		}
	});

	test("C12: a repeat is applied once, and gets the first event back", async () => {
		const { caller } = await opened();
		const request = requestOf("op_1", markChanged);
		const first = await caller.apply(request);

		const repeat = await caller.send(request);

		expect(repeat.status).toBe(200);
		expect(await repeat.json()).toEqual(first);
		expect((await caller.events()).events).toEqual([first.event]);
		expect((await caller.review()).marks).toEqual(first.marks);
	});

	test("C12: two repeats at once are applied once", async () => {
		const { caller } = await opened();
		const request = requestOf("op_1", comment("comment_1"));

		const responses = await Promise.all([caller.send(request), caller.send(request)]);

		expect(responses.map(({ status }) => status).sort()).toEqual([200, 201]);
		const [a, b] = await Promise.all(responses.map((response) => response.json()));
		expect(a).toEqual(b);
		expect((await caller.events()).events).toHaveLength(1);
	});

	test("C12: a repeat after the snapshot moved still gets the first event", async () => {
		const { caller, content, move } = await opened();
		const request = requestOf("op_1", markChanged);
		const first = await caller.apply(request);

		await move(movedOn(content));
		const repeat = await caller.send(request);

		expect(repeat.status).toBe(200);
		expect(await repeat.json()).toEqual(first);
		expect((await caller.events()).events).toHaveLength(1);
	});

	test("C12: an operation ID used for something else is a conflict, and writes nothing", async () => {
		const { caller } = await opened();
		const { event } = await caller.apply(requestOf("op_1", comment("comment_1")));

		for (const request of [
			requestOf("op_1", markChanged),
			requestOf("op_1", comment("comment_1", anchor, "Why four?")),
			requestOf("op_1", comment("comment_1"), "snap_2"),
		]) {
			await expectError(await caller.send(request), 409, "conflict");
		}
		expect((await caller.events()).events).toEqual([event]);
		expect((await caller.review()).marks).toEqual([]);
	});

	test("C12: an event on an obsolete snapshot is a conflict, and writes nothing", async () => {
		const { caller, content, move } = await opened();
		await move(movedOn(content));

		await expectError(await caller.send(requestOf("op_1", markChanged)), 409, "conflict");

		expect(await caller.review()).toMatchObject({ marks: [], cursor: 0 });
		// The refusal used nothing up, so the same operation works on the current snapshot.
		await caller.apply(requestOf("op_1", markChanged, "snap_2"));
	});

	test("C12: a review that moved on shows only what is on its new comparison", async () => {
		const { caller, content, move } = await opened();
		await caller.apply(requestOf("op_1", markChanged));
		await caller.apply(requestOf("op_2", comment("comment_1")));
		const { cursor } = await caller.events();
		await move(movedOn(content));

		expect(await caller.review()).toMatchObject({ marks: [], comments: [], cursor });
		const remove = { kind: "remove-comment", commentId: "comment_1" } as const;
		await expectError(
			await caller.send(requestOf("op_3", remove, "snap_2")),
			400,
			"invalid_request",
		);
	});

	test("C12: the actor and the time come from the server, whatever the body says", async () => {
		const { caller, reviewId, reviewer } = await opened();
		const forged = { actorId: "someone", at: "2001-01-01T00:00:00Z", sequence: 99 };

		const response = await caller.post(
			JSON.stringify({
				operationId: "op_1",
				snapshotId: "snap_1",
				action: { ...markChanged, ...forged, reviewerId: "someone" },
				...forged,
				reviewId: "rev_x",
				comparisonId: "cmp_x",
			}),
		);

		expect(response.status).toBe(201);
		const { event, marks }: EventAnswer = await response.json();
		expect(event).toMatchObject({
			sequence: 1,
			actorId: reviewer.id,
			reviewId,
			comparisonId: "cmp_1",
			action: markChanged,
		});
		expect(event.at > "2026").toBe(true);
		expect(JSON.stringify([event, marks])).not.toMatch(/someone|2001-01-01|_x/);
	});

	test("C12: no action is saved with a field the contract doesn't name, wherever it is", async () => {
		const { caller } = await opened();
		const forged = { forged: "a value nobody checked" };
		const target = {
			kind: "lines",
			side: "new",
			startLine: 2,
			endLine: 3,
			contextDigest: digest,
		} as const;
		const onLines = comment("comment_1", { ...anchor, target });
		const cases: Array<{ sent: object; saved: ReviewAction }> = [
			{ sent: { ...markChanged, ...forged }, saved: markChanged },
			{
				sent: {
					...onLines,
					...forged,
					anchor: { ...anchor, ...forged, target: { ...target, ...forged } },
				},
				saved: onLines,
			},
			{
				sent: {
					...comment("comment_2"),
					anchor: { ...anchor, target: { kind: "file", ...forged } },
				},
				saved: comment("comment_2"),
			},
			...(
				[
					{ kind: "unmark-file", fileId: files.changed },
					{ kind: "remove-comment", commentId: "comment_1" },
					{ kind: "restore-comment", commentId: "comment_1" },
					finding("resolve-finding"),
					finding("reopen-finding"),
					{ kind: "decide", decision: "approve", body: "" },
				] satisfies Array<ReviewAction>
			).map((action) => ({ sent: { ...action, ...forged }, saved: action })),
		];

		for (const [index, { sent, saved }] of cases.entries()) {
			const body = { operationId: `op_${index}`, snapshotId: "snap_1", action: sent };
			const response = await caller.post(JSON.stringify(body));
			expect(response.status, saved.kind).toBe(201);
			const { event }: EventAnswer = await response.json();
			expect(event.action).toEqual(saved);
		}

		const { events } = await caller.events();
		expect(events.map(({ action }) => action)).toEqual(cases.map(({ saved }) => saved));
		expect((await caller.review()).comments.map((shown) => shown.anchor)).toEqual([
			{ ...anchor, target },
			anchor,
		]);
	});

	test("C12: an action that isn't on the snapshot is refused, and writes nothing", async () => {
		const { caller } = await opened();
		const lines = (startLine: number, endLine: number, side: "old" | "new" = "new"): Anchor => ({
			...anchor,
			target: { kind: "lines", side, startLine, endLine, contextDigest: digest },
		});
		const refused: Array<ReviewAction> = [
			{ kind: "mark-file", fileId: "file_x", contextDigest: digest },
			{ kind: "mark-file", fileId: files.unchanged, contextDigest: digest },
			{ kind: "unmark-file", fileId: "file_x" },
			comment("comment_1", { ...anchor, fileId: "file_x" }),
			comment("comment_1", { ...anchor, comparisonId: "cmp_2" }),
			comment("comment_1", { ...anchor, blob: blobs.unchanged }),
			comment("comment_1", lines(3, 2)),
			// The new side's blob, on the old side.
			comment("comment_1", lines(1, 1, "old")),
			{ kind: "remove-comment", commentId: "comment_1" },
			{ kind: "restore-comment", commentId: "comment_1" },
		];
		for (const [index, action] of refused.entries()) {
			const response = await caller.send(requestOf(`op_${index}`, action));
			await expectError(response, 400, "invalid_request");
		}
		expect(await caller.review()).toMatchObject({ marks: [], comments: [], cursor: 0 });

		await caller.apply(requestOf("op_a", comment("comment_1")));
		const twice = await caller.send(requestOf("op_b", comment("comment_1")));
		await expectError(twice, 400, "invalid_request");
	});

	test("C12: an event that can't be saved leaves no mark behind", async () => {
		const { caller, callerOn, host } = await opened();
		const request = requestOf("op_1", markChanged);

		const response = await callerOn(withFailingAppend(host)).send(request);

		await expectError(response, 500, "internal_error");
		expect(await caller.review()).toMatchObject({ marks: [], cursor: 0 });
		await caller.apply(request);
	});

	test("C13: a body that isn't an event request is refused", async () => {
		const { caller } = await opened();
		const valid = JSON.stringify(requestOf("op_1", markChanged));
		for (const body of [
			"",
			"{",
			"null",
			"[]",
			"[".repeat(100_000),
			"{}",
			JSON.stringify({ ...requestOf("op_1", markChanged), operationId: "" }),
			JSON.stringify({ ...requestOf("op_1", markChanged), action: { kind: "mark-group" } }),
		]) {
			await expectError(await caller.post(body), 400, "invalid_request");
		}
		for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp"]) {
			const response = await caller.post(valid, { "content-type": type });
			await expectError(response, 400, "invalid_request");
		}
		expect((await caller.events()).cursor).toBe(0);
		const charset = { "content-type": "Application/JSON; charset=utf-8" };
		expect((await caller.post(valid, charset)).status).toBe(201);
	});

	test("C13: a body over 256 KiB is refused, and one of exactly that is read", async () => {
		const { caller } = await opened();
		const limit = 256 * 1024;
		const room = limit - decide("").length;

		await expectError(await caller.post(decide("x".repeat(room + 1))), 413, "invalid_request");
		expect((await caller.post(decide("x".repeat(room)))).status).toBe(201);
	});

	test("C13: a cursor or a line that isn't one is refused", async () => {
		const { caller } = await opened();
		for (const query of ["", "?after=", "?after=-1", "?after=1.5", "?after=1e3", "?after=x"]) {
			const response = await caller.getEvents(query);
			await expectError(response, 400, "invalid_request");
		}
		for (const line of ["&side=new", "&line=1", "&side=both&line=1", "&side=new&line=0"]) {
			const response = await caller.getAnchor(files.changed, { line });
			await expectError(response, 400, "invalid_request");
		}
		for (const line of [
			"",
			"&side=new",
			"&side=new&start=1",
			"&side=new&end=1",
			"&start=1&end=1",
			"&side=both&start=1&end=1",
			"&side=new&start=0&end=1",
			"&side=new&start=2&end=1",
			"&side=new&start=1&end=1.5",
			"&side=new&start=-1&end=1",
		]) {
			const response = await caller.getLines(files.changed, { line });
			await expectError(response, 400, "invalid_request");
		}
	});

	test("C13: a cursor after the last event has expired", async () => {
		const { caller } = await opened();
		for (const after of ["1", "9".repeat(400)]) {
			const response = await caller.getEvents(`?after=${after}`);
			await expectError(response, 410, "cursor_expired");
		}
	});

	test("C13: a complete patch the host lost is unavailable, and says it's missing", async () => {
		const { caller } = await opened();
		const response = await caller.getPatch(files.lost);
		expect(JSON.parse(await expectError(response, 404, "unavailable")).reason).toBe("missing");
	});

	test("C13: with no viewer, every route is unauthenticated", async () => {
		const { callerOn, host } = await opened();
		const nobody = withCalls(host, { viewer: async () => undefined });
		for (const response of await callerOn(nobody).everyRoute()) {
			await expectError(response, 401, "unauthenticated");
		}
	});

	test("C13: a snapshot of another major version names both versions on every route", async () => {
		const { callerOn, host } = await opened();
		const { failing, reported } = throwing(
			host,
			() => new IncompatibleSchemaVersionError("99.0.0"),
		);
		for (const response of await callerOn(failing).everyRoute()) {
			const text = await expectError(response, 409, "incompatible_schema_version");
			expect(JSON.parse(text)).toMatchObject({ found: "99.0.0", supported: SCHEMA_VERSION });
		}
		expect(reported).toEqual([]);
	});

	test("C13: any other failure gets one same body on every route, and is reported", async () => {
		const { callerOn, host } = await opened();
		const { failing, reported } = throwing(host, () => failure);
		const bodies = new Set<string>();
		for (const response of await callerOn(failing).everyRoute()) {
			bodies.add(await expectError(response, 500, "internal_error"));
		}
		expect(bodies.size).toBe(1);
		expect(reported).toEqual(Array.from({ length: 6 }, () => failure));
	});

	test("C18 a bad body on an unknown review gets the bytes an unknown ID gets", async () => {
		const { caller } = await opened();
		const body = await expectError(await caller.get("/reviews/rev_x"), 404, "not_found");
		const valid = JSON.stringify(requestOf("op_1", markChanged));

		for (const response of [
			await caller.post("{", {}, "rev_x"),
			await caller.post("{}", {}, "rev_x"),
			await caller.post(valid, { "content-type": "text/plain" }, "rev_x"),
		]) {
			expect(await expectError(response, 404, "not_found")).toBe(body);
		}
		await expectError(await caller.post("{"), 400, "invalid_request");
	});

	test("C18 a snapshot is read only through a review that had it", async () => {
		const { caller } = await opened();
		const body = await expectError(await caller.get("/reviews/rev_x"), 404, "not_found");

		for (const [ask, line] of [
			[caller.getPatch, ""],
			[caller.getAnchor, ""],
			[caller.getLines, firstLine],
		] as const) {
			expect((await ask(files.changed, { line })).status).toBe(200);
			const elsewhere = await ask(files.changed, { line, through: "rev_x" });
			expect(await expectError(elsewhere, 404, "not_found")).toBe(body);
			await expectError(await ask(files.changed, { line, through: "" }), 400, "invalid_request");
		}
		for (const part of ["patch", "anchor", "lines"]) {
			const response = await caller.get(`/snapshots/snap_1/files/${files.changed}/${part}`);
			await expectError(response, 400, "invalid_request");
		}
	});

	test("C18 new events are read without the review", async () => {
		const { caller, callerOn, host } = await opened();
		const { event } = await caller.apply(requestOf("op_1", comment("comment_1")));
		const asked: Array<number> = [];
		const alone = callerOn(
			withCalls(host, {
				review: async () => {
					throw failure;
				},
				events: (viewer, id, after) => {
					asked.push(after);
					return host.events(viewer, id, after);
				},
			}),
		);

		expect(await alone.events()).toEqual({ events: [event], cursor: event.sequence });
		expect(await alone.events(event.sequence)).toEqual({ events: [], cursor: event.sequence });
		// However large a cursor is, the host gets a number that it can count with.
		const large = await alone.getEvents(`?after=${"9".repeat(400)}`);
		await expectError(large, 410, "cursor_expired");
		expect(asked).toEqual([0, event.sequence, Number.MAX_SAFE_INTEGER]);
	});

	test("C18 a host's own refusal reaches the caller on every route, and isn't reported", async () => {
		const { callerOn, host } = await opened();
		const refusal = { code: "unavailable", message: "GitHub doesn't answer.", reason: "missing" };
		const { failing, reported } = throwing(
			host,
			() =>
				new HTTPException(503, {
					res: Response.json(refusal, { headers: { "retry-after": "30" } }),
				}),
		);
		for (const response of await callerOn(failing).everyRoute()) {
			expect(response.status).toBe(503);
			expect(response.headers.get("retry-after")).toBe("30");
			expect(await response.json()).toEqual(refusal);
		}
		expect(reported).toEqual([]);
	});
}

/**
 * Registers the cases for a host that more than one person calls.
 *
 * @param open Gives a host that holds this review, once for each case. The other person may see it
 * only when it's `shared`.
 */
export function sharedHostCases<V extends { id: string }>(
	open: (review: MadeUpReview, options: { shared: boolean }) => Promise<SharedHostSetup<V>>,
): void {
	const opened = async (shared: boolean) => {
		const setup = await open(await madeUpReview(), { shared });
		return {
			...setup,
			mine: callerOf(setup, setup.host, setup.reviewer),
			theirs: callerOf(setup, setup.host, setup.other),
		};
	};

	test("C10: a review someone may not see gets the bytes an unknown one gets", async () => {
		const { mine, theirs } = await opened(false);
		const body = await expectError(await theirs.get("/reviews/rev_x"), 404, "not_found");

		for (const response of [...(await theirs.everyRoute()), await theirs.post("{")]) {
			expect(await expectError(response, 404, "not_found")).toBe(body);
		}
		expect((await mine.review()).cursor).toBe(0);
	});

	test("C11: comments are everyone's, and marks and the decision each reviewer's own", async () => {
		const { mine, theirs, reviewer, other } = await opened(true);
		await mine.apply(requestOf("op_1", markChanged));
		await mine.apply(requestOf("op_2", { kind: "decide", decision: "approve", body: "" }));
		await theirs.apply(requestOf("op_3", comment("comment_1")));

		expect(await mine.review()).toMatchObject({
			viewerId: reviewer.id,
			marks: [{ reviewerId: reviewer.id }],
			comments: [{ actorId: other.id }],
			decision: { actorId: reviewer.id },
			cursor: 3,
		});
		const seen = await theirs.review();
		expect(seen).toMatchObject({
			viewerId: other.id,
			marks: [],
			comments: [{ actorId: other.id }],
		});
		expect(seen).not.toHaveProperty("decision");
	});

	test("a finding is resolved by each reviewer for themselves", async () => {
		const { mine, theirs } = await opened(true);
		await mine.apply(requestOf("op_1", finding("resolve-finding")));
		expect((await mine.review()).resolvedFindings).toEqual([findingId]);
		expect((await theirs.review()).resolvedFindings).toEqual([]);
	});

	test("C12: an operation ID is its actor's own, so two people may use the same one", async () => {
		const { mine, theirs, reviewer, other } = await opened(true);
		const request = requestOf("op_1", markChanged);

		await mine.apply(request);
		await theirs.apply(request);

		const { events } = await mine.events();
		expect(events.map(({ sequence, actorId }) => [sequence, actorId])).toEqual([
			[1, reviewer.id],
			[2, other.id],
		]);
	});

	test("C12: nobody removes or restores someone else's comment, or takes its ID", async () => {
		const { mine, theirs } = await opened(true);
		await mine.apply(requestOf("op_1", comment("comment_1")));

		for (const action of [
			{ kind: "remove-comment", commentId: "comment_1" },
			{ kind: "restore-comment", commentId: "comment_1" },
			comment("comment_1"),
		] satisfies Array<ReviewAction>) {
			const response = await theirs.send(requestOf("op_2", action));
			await expectError(response, 400, "invalid_request");
		}
		expect((await theirs.review()).comments).toHaveLength(1);
	});
}

/** A review whose host also has to give its groups. */
export interface GroupReview extends MadeUpReview {
	patterns: Array<Pattern>;
}

/** A group of some of a snapshot's files, with the digest a service makes from them. */
async function groupOf(
	{ comparison, files: changes }: SnapshotManifest,
	id: string,
	fileIds: Array<string>,
): Promise<Pattern> {
	const about = { id, ruleId: "replace-text", ruleVersion: "1", comparisonId: comparison.id };
	const candidates = changes.filter(({ fileId }) => fileIds.includes(fileId));
	return {
		...about,
		manifestDigest: await manifestDigest(about, candidates),
		transformation: { kind: "replace-text", from: "1", to: "2" },
		candidates: fileIds,
		matches: fileIds.map((fileId) => ({ fileId, occurrences: 1 })),
		exceptions: [],
	};
}

/** The groups of the made-up review: one that can be marked, and one with a file that has no patch. */
export const madeUpGroups = async ({ manifest }: MadeUpReview) => ({
	group: await groupOf(manifest, "cmp_1/replace-text/1", [files.changed, files.lost]),
	incompleteGroup: await groupOf(manifest, "cmp_1/replace-text/2", [files.changed, files.binary]),
});

const markGroup = (group: Pattern): ReviewAction => ({
	kind: "mark-group",
	patternId: group.id,
	manifestDigest: group.manifestDigest,
});

const undoGroup = (batchId: string): ReviewAction => ({ kind: "undo-group", batchId });

/**
 * Registers the cases for a host that lets a reviewer mark a whole group, which has to give the
 * review's groups to `ReviewTransaction` too.
 *
 * @param open Gives a host that holds this review and its groups, once for each case.
 */
export function groupHostCases<V extends { id: string }>(
	open: (review: GroupReview) => Promise<HostSetup<V>>,
): void {
	const opened = async () => {
		const review = await madeUpReview();
		const groups = await madeUpGroups(review);
		const setup = await open({ ...review, patterns: Object.values(groups) });
		const callerOn = (host: ReviewHost<V>) => callerOf(setup, host, setup.reviewer);
		const caller = callerOn(setup.host);
		/** The files that are marked now, each with the batch that marked it, if one did. */
		const marked = async () =>
			(await caller.review()).marks
				.filter(isActive)
				.map(({ fileId, batchId }) => [fileId, batchId])
				.sort();
		return { ...setup, ...groups, content: review, callerOn, caller, marked };
	};

	test("a group marks only the files that aren't marked, and undoing it leaves the others", async () => {
		const { caller, marked, group, incompleteGroup } = await opened();
		expect((await caller.review()).patterns).toEqual([group, incompleteGroup]);
		await caller.apply(requestOf("op_1", markChanged));

		const { event, marks } = await caller.apply(requestOf("op_2", markGroup(group)));

		expect(event).toMatchObject({ action: markGroup(group), sequence: 2 });
		expect(marks).toMatchObject([{ fileId: files.lost, batchId: "op_2" }]);
		expect(await marked()).toEqual([
			[files.changed, undefined],
			[files.lost, "op_2"],
		]);

		const undone = await caller.apply(requestOf("op_3", undoGroup("op_2")));
		expect(undone.marks.map(({ fileId }) => fileId)).toEqual([files.lost]);
		expect(await marked()).toEqual([[files.changed, undefined]]);
	});

	test("a group's action that is sent again gives the first event, and writes nothing", async () => {
		const { caller, marked, group } = await opened();
		const mark = requestOf("op_1", markGroup(group));
		const undo = requestOf("op_2", undoGroup("op_1"));
		for (const request of [mark, undo]) {
			const first = await caller.apply(request);
			const response = await caller.send(request);
			expect(response.status).toBe(200);
			expect(((await response.json()) as EventAnswer).event).toEqual(first.event);
		}
		// The mark that was undone since isn't made again.
		expect((await caller.send(mark)).status).toBe(200);
		expect(await marked()).toEqual([]);
		expect((await caller.events()).cursor).toBe(2);

		const other = requestOf("op_1", markGroup({ ...group, manifestDigest: digest }));
		await expectError(await caller.send(other), 409, "conflict");
	});

	test("a group that changed since it was shown is a conflict, and writes nothing", async () => {
		const { caller, group } = await opened();
		const stale = markGroup({ ...group, manifestDigest: digest });
		await expectError(await caller.send(requestOf("op_1", stale)), 409, "conflict");
		expect(await caller.review()).toMatchObject({ marks: [], cursor: 0 });
	});

	test("a group the review doesn't have, or not whole, is refused, and writes nothing", async () => {
		const { caller, callerOn, host, group, incompleteGroup } = await opened();
		const withoutGroups = withCalls(host, {
			transaction: (viewer, id, work, request) =>
				host.transaction(viewer, id, ({ patterns: _, ...held }) => work(held), request),
		});
		const refused: Array<[typeof caller, ReviewAction]> = [
			[caller, markGroup({ ...group, id: "cmp_1/replace-text/3" })],
			[caller, markGroup(incompleteGroup)],
			[callerOn(withoutGroups), markGroup(group)],
		];
		for (const [index, [through, action]] of refused.entries()) {
			const response = await through.send(requestOf(`op_${index}`, action));
			await expectError(response, 400, "invalid_request");
		}
		expect(await caller.review()).toMatchObject({ marks: [], cursor: 0 });
	});

	test("only a group that was marked on this comparison can be undone", async () => {
		const { caller, content, marked, move, group } = await opened();
		await caller.apply(requestOf("op_1", markChanged));
		await caller.apply(requestOf("op_2", markGroup(group)));

		for (const batchId of ["op_x", "op_1", group.id]) {
			const response = await caller.send(requestOf("op_3", undoGroup(batchId)));
			await expectError(response, 400, "invalid_request");
		}
		expect(await marked()).toHaveLength(2);

		await move(movedOn(content));
		const later = await caller.send(requestOf("op_3", undoGroup("op_2"), "snap_2"));
		await expectError(later, 400, "invalid_request");
	});

	test("no group action is saved with a field the contract doesn't name", async () => {
		const { caller, group } = await opened();
		for (const [index, action] of [markGroup(group), undoGroup("op_0")].entries()) {
			const sent = { ...action, forged: "a value nobody checked" };
			const { event } = await caller.apply(requestOf(`op_${index}`, sent));
			expect(event.action).toEqual(action);
		}
	});

	test("a group whose event can't be saved leaves no mark behind", async () => {
		const { caller, callerOn, host, group } = await opened();
		const failing = callerOn(withFailingAppend(host));
		const request = requestOf("op_1", markGroup(group));

		await expectError(await failing.send(request), 500, "internal_error");
		expect(await caller.review()).toMatchObject({ marks: [], cursor: 0 });
		expect((await caller.apply(request)).marks).toHaveLength(2);
	});
}

const shownAs = (kind: "readable" | "unreadable", { comparison }: SnapshotManifest) => ({
	kind,
	comparisonId: comparison.id,
	base: comparison.base,
	head: comparison.head,
});

/**
 * Registers the cases for a host that keeps the comparisons a review had. Its `move` has to keep
 * the snapshot before.
 *
 * @param open Gives a host that holds this review, once for each case.
 */
export function historyHostCases<V extends { id: string }>(
	open: (review: MadeUpReview) => Promise<HistoryHostSetup<V>>,
): void {
	const opened = async () => {
		const review = await madeUpReview();
		const setup = await open(review);
		const caller = callerOf(setup, setup.host, setup.reviewer);
		const pushed = await pushedOn(review);
		return { ...setup, first: review.manifest, pushed, caller };
	};
	const earlier = "?comparison=cmp_1";
	const since = "?since=cmp_1";

	test("comparison: C3 a review with one comparison names it, and no review of the viewer's", async () => {
		const { caller, first } = await opened();
		const { history } = await caller.review();
		expect(history).toEqual({
			comparisons: [shownAs("readable", first)],
			opened: { comparisonId: "cmp_1" },
		});
	});

	test("comparison: C1 an earlier comparison opens with its own files and diffs", async () => {
		const { caller, first, pushed, move } = await opened();
		const before = await caller.review();
		await move(pushed);

		const latest = await caller.review();
		const comparisons = [shownAs("readable", first), shownAs("readable", pushed)];
		expect(latest.manifest).toEqual(pushed);
		expect(latest.history).toEqual({ comparisons, opened: { comparisonId: "cmp_2" } });
		expect(await caller.reviewAt("?comparison=cmp_2")).toEqual(latest);

		const { history, ...shown } = await caller.reviewAt(earlier);
		expect(history).toEqual({
			comparisons,
			opened: { comparisonId: "cmp_1" },
			// The binary file was put back, so the latest comparison has none for it.
			inLatest: { [files.changed]: files.changed, [files.lost]: files.lost },
		});
		expect(shown.manifest).toEqual(before.manifest);
		expect(shown.evidence).toEqual(before.evidence);

		const at = "&comparison=cmp_1";
		const patch = await caller.getPatch(files.changed, { line: at });
		expect(patch.status).toBe(200);
		expect(await patch.json()).toMatchObject({ comparisonId: "cmp_1", fileId: files.changed });
		const anchored = await caller.getAnchor(files.changed, { line: at });
		expect(await anchored.json()).toEqual(anchor);
		const lines = await caller.getLines(files.changed, { line: `${firstLine}${at}` });
		expect(await lines.json()).toEqual({ firstLine: 1, lines: ["export const limit = 1;\n"] });
	});

	test("comparison: C1 a return to an older head makes that comparison the latest, once", async () => {
		const { caller, first, pushed, move } = await opened();
		await move(pushed);
		await move(pushed);
		await move(first);
		const { manifest, history } = await caller.review();
		expect(manifest.comparison.id).toBe("cmp_1");
		expect(history).toEqual({
			comparisons: [shownAs("readable", pushed), shownAs("readable", first)],
			opened: { comparisonId: "cmp_1" },
		});
	});

	test("comparison: C3 the viewer's own review is where they decided last, or else marked", async () => {
		const { caller, pushed, move } = await opened();
		await caller.apply(requestOf("op_1", comment("comment_1")));
		expect((await caller.review()).history?.reviewedId).toBeUndefined();
		await caller.apply(requestOf("op_2", markChanged));
		expect((await caller.review()).history?.reviewedId).toBe("cmp_1");
		await caller.apply(requestOf("op_3", { kind: "decide", decision: "approve", body: "" }));
		await move(pushed);
		await caller.apply(requestOf("op_4", markChanged, "snap_2"));
		for (const query of ["", earlier]) {
			expect((await caller.reviewAt(query)).history?.reviewedId).toBe("cmp_1");
		}
	});

	test("comparison: C3 one the review never had isn't found, and one that was lost is unavailable", async () => {
		const { caller, first, pushed, move, lose } = await opened();
		await move(pushed);
		const body = await expectError(await caller.get("/reviews/rev_x"), 404, "not_found");
		for (const query of [
			"?comparison=cmp_x",
			"?since=cmp_x",
			"?comparison=cmp_x&since=cmp_1",
			"?comparison=cmp_1&since=cmp_x",
			"?comparison=",
			"?since=",
			"?comparison=constructor",
			`?comparison=${"x".repeat(5000)}`,
		]) {
			expect(await expectError(await caller.getReview(query), 404, "not_found")).toBe(body);
		}

		await lose("snap_1");
		const { history } = await caller.review();
		expect(history?.comparisons).toEqual([
			shownAs("unreadable", first),
			shownAs("readable", pushed),
		]);
		const line = `${firstLine}&comparison=cmp_1`;
		for (const response of [
			await caller.getReview(earlier),
			await caller.getPatch(files.changed, { line }),
			await caller.getAnchor(files.changed, { line: "&comparison=cmp_1" }),
			await caller.getLines(files.changed, { line }),
		]) {
			expect(JSON.parse(await expectError(response, 404, "unavailable")).reason).toBe("missing");
		}
	});

	test("comparison: C5 C6 the work is that of the comparison asked for, and moving changes none", async () => {
		const { caller, pushed, move } = await opened();
		const { marks } = await caller.apply(requestOf("op_1", markChanged));
		await caller.apply(requestOf("op_2", comment("comment_1")));
		await caller.apply(requestOf("op_3", finding("resolve-finding")));
		await caller.apply(requestOf("op_4", { kind: "decide", decision: "approve", body: "" }));
		await move(pushed);
		const events = await caller.events();

		const nothing = { marks: [], comments: [], resolvedFindings: [], cursor: 4 };
		const latest = await caller.review();
		expect(latest).toMatchObject(nothing);
		expect(latest).not.toHaveProperty("decision");
		expect(await caller.reviewAt(earlier)).toMatchObject({
			marks,
			comments: [{ id: "comment_1" }],
			resolvedFindings: [findingId],
			decision: { kind: "approve" },
			cursor: 4,
		});
		const between = await caller.reviewAt(since);
		expect(between).toMatchObject(nothing);
		expect(between).not.toHaveProperty("decision");
		expect(between).not.toHaveProperty("providerCheck");
		expect(await caller.events()).toEqual(events);
	});

	test("earlier: C9 a file that was renamed since is the same one in the latest comparison", async () => {
		const { caller, pushed, move } = await opened();
		const [changed, ...others] = pushed.files;
		if (changed === undefined) {
			expect.fail("The made-up review has files.");
		}
		const renamed: FileChange = {
			...changed,
			fileId: "file_renamed",
			newPath: "src/renamed.ts",
			status: "renamed",
		};
		await move({ ...pushed, files: [renamed, ...others] });
		const { history } = await caller.reviewAt(earlier);
		expect(history?.inLatest).toEqual({
			[files.changed]: "file_renamed",
			[files.lost]: files.lost,
		});
	});

	test("comparison: C2 the changes since a comparison go from its head to the other one's", async () => {
		const { caller, first, pushed, move } = await opened();
		await move(pushed);

		const { manifest, history } = await caller.reviewAt(since);
		expect(manifest.comparison).toMatchObject({
			base: first.comparison.head,
			head: pushed.comparison.head,
		});
		expect(manifest.files.map(({ newPath, newBlob }) => [newPath, newBlob])).toEqual([
			["logo.png", blobs.binaryOld],
			["src/changed.ts", blobs.changedLater],
		]);
		expect(history?.opened).toEqual({ comparisonId: "cmp_2", since: "cmp_1" });
		const [logo, changed] = manifest.files.map(({ fileId }) => fileId);
		expect(history?.inLatest).toEqual({ [String(changed)]: files.changed });
		expect((await caller.reviewAt(`${since}&comparison=cmp_2`)).manifest).toEqual(manifest);

		const at = { snapshotId: manifest.snapshotId };
		const patch = await caller.getPatch(String(changed), { ...at, line: "&since=cmp_1" });
		expect(patch.status).toBe(200);
		expect(await patch.json()).toMatchObject({ comparisonId: manifest.comparison.id });
		const old = `&side=old&start=1&end=1&since=cmp_1`;
		const lines = await caller.getLines(String(changed), { ...at, line: old });
		expect(await lines.json()).toEqual({ firstLine: 1, lines: ["export const limit = 1;\n"] });
		const anchored = await caller.getAnchor(String(logo), { ...at, line: "&since=cmp_1" });
		expect(anchored.status).toBe(200);
	});

	test("comparison: C2 the changes since a comparison outlive its saved snapshot", async () => {
		const { caller, pushed, move, lose } = await opened();
		await move(pushed);
		const { manifest } = await caller.reviewAt(since);
		const back = `${earlier}&since=cmp_2`;
		const reversed = (await caller.reviewAt(back)).manifest;
		await lose("snap_1");

		const after = await caller.reviewAt(since);
		expect(after.manifest).toEqual(manifest);
		// Neither end needs what was saved, also when the lost one is the newer.
		expect((await caller.reviewAt(back)).manifest).toEqual(reversed);
		expect(after.history?.comparisons[0]).toMatchObject({ kind: "unreadable" });
		const [, changed] = manifest.files.map(({ fileId }) => fileId);
		const at = { snapshotId: manifest.snapshotId, line: "&since=cmp_1" };
		expect((await caller.getPatch(String(changed), at)).status).toBe(200);
	});

	test("comparison: C2 a snapshot isn't read as another comparison than its own", async () => {
		const { caller, pushed, move } = await opened();
		await move(pushed);
		const { snapshotId } = (await caller.reviewAt(since)).manifest;
		for (const [id, line] of [
			["snap_1", "&comparison=cmp_2"],
			["snap_2", "&comparison=cmp_1"],
			["snap_2", "&since=cmp_1"],
			[snapshotId, "&comparison=cmp_2"],
			[snapshotId, "&since=cmp_2"],
			[snapshotId, "&since=cmp_x"],
		] as const) {
			const response = await caller.getPatch(files.changed, { snapshotId: id, line });
			await expectError(response, 404, "not_found");
		}
	});

	test("comparison: C11 nothing is written on an earlier comparison, or on the changes since", async () => {
		const { caller, pushed, move } = await opened();
		await move(pushed);
		const { snapshotId } = (await caller.reviewAt(since)).manifest;
		const batch: ReviewAction = { kind: "mark-group", patternId: "p", manifestDigest: digest };
		for (const id of ["snap_1", snapshotId]) {
			for (const action of [batch, markChanged, comment("comment_1")]) {
				await expectError(await caller.send(requestOf("op_1", action, id)), 409, "conflict");
			}
		}
		expect((await caller.events()).cursor).toBe(0);
	});
}

const markBinary: ReviewAction = {
	kind: "mark-file",
	fileId: files.binary,
	contextDigest: digest,
};

/** The anchor of the changed file's second line, which a push leaves with another line above it. */
const secondLineOf = async ({ getAnchor }: ReturnType<typeof callerOf>): Promise<Anchor> =>
	(await getAnchor(files.changed, { line: "&side=new&line=2" })).json();

/**
 * Registers the cases for a host that gives the work of the comparisons before the latest one. Its
 * `move` has to keep the snapshot before.
 *
 * @param open Gives a host that holds this review, once for each case, and someone else who may see
 * it. Where the host has only one person, another ID on the same calls stands for them.
 */
export function earlierHostCases<V extends { id: string }>(
	open: (review: MadeUpReview) => Promise<HistoryHostSetup<V> & { other?: HostCaller }>,
): void {
	const opened = async () => {
		const review = await madeUpReview();
		const setup = await open(review);
		const { host, reviewer, other } = setup;
		const as = (calls: Partial<ReviewHost<V>>) => callerOf(setup, withCalls(host, calls), reviewer);
		const someoneElse = async (...asked: Parameters<typeof host.viewer>) => {
			const viewer = await host.viewer(...asked);
			return viewer && { ...viewer, id: "someone_else" };
		};
		return {
			...setup,
			as,
			caller: callerOf(setup, host, reviewer),
			otherCaller: other ? callerOf(setup, host, other) : as({ viewer: someoneElse }),
			pushed: await pushedOn(review),
		};
	};
	const on = { comparisonId: "cmp_1", head: "c".repeat(40) };
	const nothing = {
		reopened: [],
		hasWithheld: false,
		unread: [],
		comments: [],
		findings: [],
		resolved: [],
		rechecked: [],
	};

	test("earlier: a review at its first comparison has no earlier work", async () => {
		const { caller } = await opened();
		await caller.apply(requestOf("op_1", markChanged));
		await caller.apply(requestOf("op_2", comment("comment_1")));
		expect(await caller.earlier()).toEqual({ comparisonId: "cmp_1", ...nothing });
	});

	test("earlier: once the head moved, the work before it is told, and none of it changes", async () => {
		const { caller, pushed, move } = await opened();
		await caller.apply(requestOf("op_1", markChanged));
		await caller.apply(requestOf("op_2", markBinary));
		await caller.apply(requestOf("op_3", comment("comment_1")));
		await caller.apply(requestOf("op_4", comment("comment_2", await secondLineOf(caller))));
		await caller.apply(requestOf("op_5", finding("resolve-finding")));
		await caller.apply(requestOf("op_6", { kind: "decide", decision: "approve", body: "Good." }));
		await move(pushed);
		const [latest, before] = [await caller.review(), await caller.reviewAt("?comparison=cmp_1")];

		const work = await caller.earlier();
		expect(work).toMatchObject({
			...nothing,
			comparisonId: "cmp_2",
			reopened: [
				{ path: "logo.png", reason: "not-listed", on },
				{ path: "src/changed.ts", fileId: files.changed, reason: "patch", on },
			],
			comments: [
				{ comment: { id: "comment_1" }, now: { comparisonId: "cmp_2", blob: blobs.changedLater } },
				{
					comment: { id: "comment_2", body: "Why three?" },
					on,
					path: "src/changed.ts",
					code: { firstLine: 2, lines: ["export const retries = 3;\n"] },
				},
			],
			resolved: [{ evidenceId: findingId, on }],
			decision: { kind: "approve", body: "Good.", on },
		});
		// The line above it is another one now, so nothing says that it's the same place.
		expect(work.comments[1]).not.toHaveProperty("now");
		expect(await caller.review()).toEqual(latest);
		expect(await caller.reviewAt("?comparison=cmp_1")).toEqual(before);
	});

	test("earlier: nobody gets someone else's comment, mark or decision", async () => {
		const { caller, otherCaller, pushed, move } = await opened();
		await caller.apply(requestOf("op_1", markChanged));
		await caller.apply(requestOf("op_2", comment("comment_1")));
		await caller.apply(requestOf("op_3", finding("resolve-finding")));
		await caller.apply(requestOf("op_4", { kind: "decide", decision: "approve", body: "" }));
		await move(pushed);
		expect(await otherCaller.earlier()).toEqual({ comparisonId: "cmp_2", ...nothing });
		expect((await caller.earlier()).comments).toHaveLength(1);
	});

	test("earlier: a comparison that was lost is named, and its comments keep their text", async () => {
		const { caller, pushed, move, lose } = await opened();
		await caller.apply(requestOf("op_1", markChanged));
		await caller.apply(requestOf("op_2", comment("comment_1")));
		await move(pushed);
		await lose("snap_1");
		const { comments, ...work } = await caller.earlier();
		expect(work).toMatchObject({ reopened: [], unread: [on] });
		expect(comments).toMatchObject([{ comment: { body: "Why three?" }, on }]);
		expect(comments[0]).not.toHaveProperty("code");
	});

	test("earlier: a host gives a text only of a blob that the comparison names", async () => {
		const { host, as, pushed, move } = await opened();
		await move(pushed);
		let held: HeldEarlier | undefined;
		await as({
			async earlier(viewer, reviewId) {
				held = await host.earlier?.(viewer, reviewId);
				return held;
			},
		}).earlier();
		const isThere = async (comparisonId: string, blob: string) =>
			(await held?.text(comparisonId, blob)) !== undefined;
		expect(await isThere("cmp_1", blobs.changedNew)).toBe(true);
		expect(await isThere("cmp_2", blobs.changedLater)).toBe(true);
		for (const [comparisonId, blob] of [
			["cmp_1", blobs.changedLater],
			["cmp_2", blobs.changedNew],
			["cmp_x", blobs.changedNew],
		] as const) {
			expect(await isThere(comparisonId, blob), `${comparisonId} ${blob}`).toBe(false);
		}
	});

	test("earlier: an unknown review, a failure and no session are answered as on every route", async () => {
		const { caller, as, reviewId } = await opened();
		const unknown = await expectError(await caller.get("/reviews/rev_x"), 404, "not_found");
		const response = await caller.get("/reviews/rev_x/earlier");
		expect(await expectError(response, 404, "not_found")).toBe(unknown);

		const path = `${pathOf(reviewId)}/earlier`;
		const reported: Array<unknown> = [];
		const fail = async () => {
			throw failure;
		};
		const failing = as({ earlier: fail, report: (error) => void reported.push(error) });
		await expectError(await failing.get(path), 500, "internal_error");
		expect(reported).toEqual([failure]);
		const nobody = as({ viewer: async () => undefined });
		await expectError(await nobody.get(path), 401, "unauthenticated");
	});
}
