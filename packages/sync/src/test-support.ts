import { createHash } from "node:crypto";

import { reviewRoutes } from "@mergemap/api";
import type { Fetch } from "@mergemap/api/client";
import { madeUpReview } from "@mergemap/api/made-up-review";
import { headersOf, memoryHost } from "@mergemap/api/memory-host";
import type { MemoryUser } from "@mergemap/api/memory-host";
import { readSnapshotManifest, SCHEMA_VERSION, validate } from "@mergemap/contracts";
import type {
	Anchor,
	BehaviorChange,
	Capabilities,
	Comparison,
	Evidence,
	FileChange,
	Pattern,
	ReviewAction,
	ReviewEvent,
	SnapshotManifest,
} from "@mergemap/contracts";
import { carryMarks, filesInLatest, patchDigest, ruleVersions } from "@mergemap/review";
import type { CarriedContent } from "@mergemap/review";
import type { LocalStore, StoreLocation } from "@mergemap/sqlite";
import { Hono } from "hono";

import { connectSync, pinPullRequest } from "./service";
import type { Pinned, SyncService } from "./service";
import { syncReview } from "./sync";
import type { Item, SentSnapshot } from "./sync";

// The part of the test support that needs no Vitest, so a child process can use it too.

export const ORIGIN = "https://service.test";
export const LOCAL_REVIEW = "rev_local";
export const HOSTED_REVIEW = "hosted_1";
export const credentials = { user_1: "credential.one", user_2: "credential.two" };
export const pull = { projectId: "project_1", projectRepositoryId: "binding_1", pullNumber: 1 };

/** The store of one account in a folder. */
export const locationIn = (directory: string): StoreLocation => ({
	directory,
	accountId: "user_1",
	workspaceId: "workspace_1",
});

const digits = (text: string): string =>
	createHash("sha256").update(text).digest("hex").slice(0, 32);
const sha = (name: string): string => createHash("sha1").update(name).digest("hex");

/** The ID of the file at a path, as `packages/snapshot` makes it. */
export const localFileId = (path: string): string => `file_${digits(path)}`;

/** A comparison's ID, which the service and the command both make like this. */
const comparisonIdOf = (repositoryId: string, base: string, head: string): string =>
	`cmp_${digits(JSON.stringify([repositoryId, base, head]))}`;

/** A pull request as the provider sees it. */
export interface PullRequest {
	repositoryId: string;
	targetTip: string;
	base: string;
	head: string;
	/** Anything, since it is text from outside. An older service gives none. */
	targetBranch?: unknown;
}

export const examplePull: PullRequest = {
	repositoryId: "repo_1",
	targetTip: sha("tip"),
	base: sha("base"),
	head: sha("head"),
};

const comparisonOf = ({ repositoryId, targetTip, base, head }: PullRequest): Comparison => ({
	id: comparisonIdOf(repositoryId, base, head),
	repositoryId,
	targetTip,
	base,
	head,
	method: "provider",
	permissions: { base: "full", head: "full" },
	engineVersion: "unpinned",
	configurationVersion: "unpinned",
	schemaVersion: SCHEMA_VERSION,
});

/** The texts of the example, each of which a test can replace. */
export const exampleTexts = {
	path: "src/orders/refund.ts",
	oldPath: "src/orders/return.ts",
	addedPath: "src/orders/added.ts",
	removedPath: "src/orders/removed.ts",
	unchangedPath: "src/orders/same.ts",
	rootPath: "src/orders",
	reference: "./chargeCard",
	systemId: "sys_orders",
	systemName: "Order Desk",
	subsystemId: "sub_refunds",
	subsystemName: "Refund Desk",
	reason: "Two imports point nowhere.",
	problem: "The codespace.json of the base revision isn't valid JSON.",
};
export type ExampleTexts = typeof exampleTexts;

const producer = { id: "typescript", version: "0.1.0" };

/** A manifest with every field of the contract, and files that differ in every way a change can. */
export async function exampleManifest(
	given: Partial<ExampleTexts> = {},
	pullRequest = examplePull,
): Promise<SnapshotManifest> {
	const texts = { ...exampleTexts, ...given };
	const comparison: Comparison = {
		...comparisonOf(pullRequest),
		// The command asks no provider, so these three differ from the pinned comparison's.
		targetTip: sha("an older tip"),
		method: "merge-base",
		permissions: { base: "full", head: "metadata" },
		engineVersion: "0.1.0+1",
		configurationVersion: "cfg_1",
	};
	const changed = async (
		sides: Pick<FileChange, "oldPath" | "newPath" | "oldBlob" | "newBlob">,
		status: FileChange["status"],
	): Promise<FileChange> => {
		const all = {
			...sides,
			oldMode: sides.oldPath === null ? null : "100644",
			newMode: sides.newPath === null ? null : "100644",
		};
		return {
			fileId: localFileId(sides.newPath ?? sides.oldPath ?? ""),
			...all,
			status,
			patch: "complete",
			patchDigest: await patchDigest(all),
			ownerIds: [texts.subsystemId],
			coverage: "partial",
			changedLines: { added: 2, removed: 1 },
		};
	};
	const files = [
		await changed(
			{ oldPath: texts.path, newPath: texts.path, oldBlob: sha("a1"), newBlob: sha("a2") },
			"modified",
		),
		await changed(
			{
				oldPath: texts.oldPath,
				newPath: `${texts.oldPath}x`,
				oldBlob: sha("b1"),
				newBlob: sha("b1"),
			},
			"renamed",
		),
		await changed(
			{ oldPath: null, newPath: texts.addedPath, oldBlob: null, newBlob: sha("c") },
			"added",
		),
		await changed(
			{ oldPath: null, newPath: `${texts.addedPath}x`, oldBlob: null, newBlob: sha("c") },
			"added",
		),
		await changed(
			{ oldPath: texts.removedPath, newPath: null, oldBlob: sha("d"), newBlob: null },
			"removed",
		),
	];
	const [first] = files;
	const fileId = first?.fileId ?? "";
	const unchangedId = localFileId(texts.unchangedPath);
	const anchor: Anchor = {
		comparisonId: comparison.id,
		fileId,
		blob: sha("a2"),
		state: "current",
		target: {
			kind: "lines",
			side: "new",
			startLine: 3,
			endLine: 4,
			contextDigest: `sha256:${"3".repeat(64)}`,
		},
	};
	const capabilities: Capabilities = {
		repository: { status: "available" },
		syntax: { status: "available" },
		semantics: { status: "partial", reason: texts.reason },
		framework: { status: "unavailable", reason: texts.reason },
		verification: { status: "available" },
	};
	return readSnapshotManifest({
		schemaVersion: SCHEMA_VERSION,
		snapshotId: "snap_local",
		comparison,
		analyzers: [producer],
		systems: [{ id: texts.systemId, name: texts.systemName }],
		subsystems: [{ id: texts.subsystemId, name: texts.subsystemName, systemId: texts.systemId }],
		ownership: {
			base: { source: "directories", problem: texts.problem },
			head: { source: "codespace" },
		},
		files,
		unchangedFiles: [
			{
				fileId: unchangedId,
				path: texts.unchangedPath,
				blob: sha("e"),
				ownerIds: [texts.subsystemId],
			},
		],
		edges: [
			{
				id: JSON.stringify([fileId, unchangedId]),
				kind: "imports",
				sourceFileId: fileId,
				target: { kind: "file", fileId: unchangedId },
				status: "resolved",
				oldStatus: "candidate",
				producer,
				anchors: [anchor, { ...anchor, target: { kind: "file" } }],
			},
			{
				id: JSON.stringify([fileId, texts.reference]),
				kind: "calls",
				sourceFileId: fileId,
				target: { kind: "unresolved", reference: texts.reference },
				status: "unresolved",
				producer,
				anchors: [],
			},
		],
		coverage: [
			{ scope: { kind: "file", fileId }, capabilities },
			{ scope: { kind: "root", path: texts.rootPath }, capabilities },
		],
		evidenceIds: [],
		patternSearch: "complete",
	} satisfies SnapshotManifest);
}

/** A comment on the first line of the first changed file, or of another one. */
export const commentOn = (
	{ comparison, files }: SnapshotManifest,
	body: string,
	commentId = "comment_1",
	fileId = files[0]?.fileId ?? "",
): ReviewAction => ({
	kind: "add-comment",
	commentId,
	anchor: {
		comparisonId: comparison.id,
		fileId,
		blob: files[0]?.newBlob ?? "",
		state: "current",
		target: {
			kind: "lines",
			side: "new",
			startLine: 1,
			endLine: 1,
			contextDigest: `sha256:${"4".repeat(64)}`,
		},
	},
	body,
});

export const markOn = ({ files }: SnapshotManifest): ReviewAction => ({
	kind: "mark-file",
	fileId: files[0]?.fileId ?? "",
	contextDigest: `sha256:${"5".repeat(64)}`,
});

export const decide = (body: string): ReviewAction => ({
	kind: "decide",
	decision: "comment",
	body,
});

/** Saves what the reviewer did, as `op_1`, `op_2` and so on after what's there. */
export async function act(
	{ reviews }: Pick<LocalStore, "reviews">,
	{ snapshotId, comparison }: SnapshotManifest,
	...actions: Array<ReviewAction>
): Promise<Array<ReviewEvent>> {
	return reviews.transaction(LOCAL_REVIEW, async (held) => {
		const added: Array<ReviewEvent> = [];
		for (const action of actions) {
			added.push(
				await held.append({
					operationId: `op_${held.events.length + added.length + 1}`,
					snapshotId,
					action,
					actorId: "local",
					reviewId: LOCAL_REVIEW,
					comparisonId: comparison.id,
					at: "2026-01-05T10:00:00Z",
				}),
			);
		}
		return added;
	});
}

/** A run as the stand-in keeps it. */
interface HeldRun {
	comparisonId: string;
	attempt: number;
	/** Each upload's records, by its digest. */
	uploads: Map<string, { kind: string; size: number; records: Array<unknown> }>;
	manifest?: SnapshotManifest;
	behaviorChanges?: Array<BehaviorChange>;
	evidence?: Array<Evidence>;
	patterns?: Array<Pattern>;
}

/** How many uploads the real service takes in one run. */
export const MAX_UPLOADS = 16;

/** A change of a description, on the example's first file. */
export const behaviorOn = (
	{ files }: SnapshotManifest,
	fields: Partial<BehaviorChange> = {},
): BehaviorChange => ({
	id: "bc_local",
	entity: { kind: "file", id: files[0]?.fileId ?? "" },
	sectionId: ":intro",
	baseText: "A refund is paid at once.",
	proposedText: "A refund is paid within a day.",
	origin: "authored",
	evidenceIds: [],
	verification: "unverified",
	anchors: [],
	...fields,
});

/** A finding on an old line of the example's first file. */
export const findingOn = (
	{ comparison, files }: SnapshotManifest,
	fields: Partial<Evidence> = {},
): Evidence => ({
	id: "ev_local",
	kind: "rule",
	revision: comparison.head,
	source: "personal-runner",
	recordedAt: "2026-01-05T09:00:00.000Z",
	summary:
		"The section `refunds` of the subsystem `orders` cites `refund`, which the head revision doesn't have.",
	anchors: [
		{
			comparisonId: comparison.id,
			fileId: files[0]?.fileId ?? "",
			blob: files[0]?.oldBlob ?? "",
			state: "current",
			target: {
				kind: "lines",
				side: "old",
				startLine: 5,
				endLine: 7,
				contextDigest: `sha256:${"6".repeat(64)}`,
			},
		},
	],
	...fields,
});

/** The manifest with these findings. */
export const withFindings = (
	manifest: SnapshotManifest,
	evidence: Array<Evidence>,
): SnapshotManifest => ({ ...manifest, evidenceIds: evidence.map(({ id }) => id) });

/** A request as the stand-in got it. */
export interface Received {
	method: string;
	path: string;
	headers: Record<string, string>;
	body: string;
}

const refusal = (status: 400 | 401 | 404 | 409 | 503, code: string): Response =>
	Response.json({ code, message: "SERVER WORDS" }, { status });

export const answer = (status: number, headers: Record<string, string> = {}): Response =>
	Response.json({ code: "internal_error", message: "SERVER WORDS" }, { status, headers });

/**
 * The hosted service, in memory: the review API on a host that deduplicates, with made-up routes
 * that create a project, bind, pin, start, upload and complete as the real ones do.
 */
export async function standIn({
	policy = "structured-evidence",
	readPull = () => examplePull,
	repositories,
	isCarrying = false,
}: {
	policy?: unknown;
	/**
	 * A pull request as the provider sees it now. Nothing when the provider can't be reached, and
	 * `none` when it has no such pull request.
	 */
	readPull?: (pullNumber: number) => PullRequest | "none" | undefined;
	/** The repositories that the person and the GitHub App both reach. All of them, by default. */
	repositories?: Array<string>;
	/**
	 * Whether the review moves on with each reviewer's marks, also when the pull request returns to
	 * commits that it had. A service from before leaves them behind.
	 */
	isCarrying?: boolean;
} = {}) {
	const memory = memoryHost([{ ...(await madeUpReview(HOSTED_REVIEW)), title: "Hosted" }]);
	let behaviorChanges: Array<BehaviorChange> = [];
	let evidence: Array<Evidence> = [];
	let patterns: Array<Pattern> = [];
	const host: typeof memory = {
		...memory,
		review: async (...asked) => {
			const held = await memory.review(...asked);
			return held && { ...held, behaviorChanges, evidence, patterns };
		},
		transaction: (viewer, reviewId, work) =>
			memory.transaction(viewer, reviewId, (held) => work({ ...held, patterns })),
	};
	const comparisons = new Map<string, Comparison>();
	const runs = new Map<string, HeldRun>();
	const projects: Array<{ id: string; name: string }> = [];
	/** The repository of each binding, by the binding's ID. */
	const bindings = new Map<string, string>();
	const requests: Array<Received> = [];

	/** Shows what a completed run sent, and carries the marks to it by the rules of every host. */
	async function show({
		manifest,
		behaviorChanges: changes = [],
		evidence: findings = [],
		patterns: groups = [],
	}: HeldRun): Promise<void> {
		if (manifest === undefined) {
			throw new Error("The run isn't completed.");
		}
		const before = await host.review({ id: "user_1" }, HOSTED_REVIEW);
		behaviorChanges = changes;
		evidence = findings;
		patterns = groups;
		const had = before?.history?.comparisons ?? [];
		host.move(HOSTED_REVIEW, manifest);
		const { id: comparisonId } = manifest.comparison;
		if (!isCarrying || before === undefined || before.manifest.comparison.id === comparisonId) {
			return;
		}
		const latest: CarriedContent = { manifest, behaviorChanges, patterns };
		for (const id of ["user_1", "user_2"] satisfies Array<MemoryUser["id"]>) {
			const sameIds = new Map<string, Record<string, string>>();
			const marks = [];
			for (const { comparisonId: asked } of had) {
				const held = await memory.review({ id }, HOSTED_REVIEW, { comparisonId: asked });
				if (held !== undefined && asked !== undefined) {
					sameIds.set(asked, filesInLatest(held.manifest, manifest));
					marks.push(...held.marks);
				}
			}
			const reviewer = { reviewId: HOSTED_REVIEW, reviewerId: id };
			const { events } = before;
			const latestFileId = (on: { comparisonId: string; fileId: string }) =>
				on.comparisonId === comparisonId ? on.fileId : sameIds.get(on.comparisonId)?.[on.fileId];
			const about = { marks, events, latestFileId };
			const carried = await carryMarks(reviewer, before, latest, about, ruleVersions);
			await memory.transaction({ id }, HOSTED_REVIEW, (held) =>
				held.marks.transaction({ ...reviewer, comparisonId }, (on) => on.put(carried.marks)),
			);
		}
	}

	const service = {
		requests,
		projects,
		bindings,
		/** The workspace's policy, which its owner can change at any time. */
		policy,
		/** Whether it says that it takes the marks of a group. A service from before says nothing. */
		marksGroups: undefined as unknown,
		/** Every body it got, put together. */
		bodies: (): string => requests.map(({ body }) => body).join("\n"),
		to: (path: RegExp): Array<Received> =>
			requests.filter((it) => it.method === "POST" && path.test(it.path)),
		/** The manifest of each completed run. */
		manifests: () => [...runs.values()].flatMap(({ manifest }) => manifest ?? []),
		runs,
		events: async () => (await host.events({ id: "user_1" }, HOSTED_REVIEW, 0))?.events ?? [],
		/** What the review shows now. */
		shown: async () => {
			const held = await host.review({ id: "user_1" }, HOSTED_REVIEW);
			if (held === undefined) {
				throw new Error("The stand-in has no review.");
			}
			return held;
		},
		/** Another snapshot becomes the review's current one. */
		move: (manifest: SnapshotManifest) => host.move(HOSTED_REVIEW, manifest),
		/** How many leases are expired by the time they're used. */
		expiredLeases: 0,
		/** Answers in place of the service, which then never sees the request. */
		before: (_request: Received): Response | undefined => undefined,
		/** Sees each answer before the caller does, and gives the one to send. */
		after: async (_request: Received, response: Response): Promise<Response> => response,
	};

	const app = new Hono();
	app.get("/api/v1/me", (c) =>
		c.json({ user: { id: c.req.header("x-user") }, marksGroups: service.marksGroups }),
	);
	app.get("/api/v1/workspaces/:workspaceId/projects", (c) => c.json({ projects }));
	app.post("/api/v1/workspaces/:workspaceId/projects", async (c) => {
		const { name } = await c.req.json<{ name: string }>();
		const project = { id: `project_${projects.length + 1}`, name };
		projects.push(project);
		return c.json(project, 201);
	});
	app.post("/api/v1/projects/:projectId/repositories", async (c) => {
		const { repository } = await c.req.json<{ repository: string }>();
		if (repositories?.includes(repository) === false) {
			return refusal(404, "not_found");
		}
		const id = `binding_${c.req.param("projectId")}_${repository}`;
		bindings.set(id, repository);
		return c.json({ id, repositoryId: "repo_1" });
	});
	app.post("/api/v1/projects/:projectId/comparisons", async (c) => {
		const { pullNumber } = await c.req.json<{ pullNumber: number }>();
		const seen = readPull(pullNumber);
		if (seen === "none") {
			return refusal(404, "not_found");
		}
		if (seen === undefined) {
			return refusal(503, "internal_error");
		}
		const comparison = comparisonOf(seen);
		const id = `row_${comparison.id}`;
		comparisons.set(id, comparison);
		const earlier = [...runs.values()]
			.filter((run) => run.comparisonId === id && run.manifest !== undefined)
			.at(-1);
		if (isCarrying && earlier !== undefined) {
			await show(earlier);
		}
		return c.json({
			id,
			reviewId: HOSTED_REVIEW,
			comparison,
			policy: { version: "1", data: service.policy },
			targetBranch: seen.targetBranch,
		});
	});
	app.post("/api/v1/comparisons/:id/runs", async (c) => {
		const comparisonId = c.req.param("id");
		if (!comparisons.has(comparisonId)) {
			return refusal(404, "not_found");
		}
		const { operationId } = await c.req.json<{ operationId: string }>();
		const run: HeldRun = runs.get(operationId) ?? { comparisonId, attempt: 1, uploads: new Map() };
		runs.set(operationId, run);
		return c.json(
			run.manifest === undefined
				? { runId: operationId, status: "running", lease: `lease_${run.attempt}` }
				: { runId: operationId, status: "completed", lease: null },
		);
	});
	app.put("/api/v1/runs/:id/artifacts/:kind/:digest", async (c) => {
		const run = runs.get(c.req.param("id"));
		if (run === undefined) {
			return refusal(404, "not_found");
		}
		if (c.req.header("mergemap-lease") !== `lease_${run.attempt}` || run.manifest !== undefined) {
			return refusal(409, "conflict");
		}
		const { digest, kind } = c.req.param();
		const text = await c.req.text();
		const isKnown = run.uploads.has(digest);
		if (
			!["behavior-change", "evidence", "pattern"].includes(kind) ||
			digest !== `sha256:${createHash("sha256").update(text).digest("hex")}` ||
			(!isKnown && run.uploads.size >= MAX_UPLOADS)
		) {
			return refusal(400, "invalid_request");
		}
		run.uploads.set(digest, { kind, size: Buffer.byteLength(text), records: JSON.parse(text) });
		return c.json({ kind, digest });
	});
	app.post("/api/v1/runs/:id/complete", async (c) => {
		const run = runs.get(c.req.param("id"));
		const pinned = comparisons.get(run?.comparisonId ?? "");
		if (run === undefined || pinned === undefined) {
			return refusal(404, "not_found");
		}
		const {
			lease,
			manifest: document,
			artifacts = [],
		} = await c.req.json<{
			lease: string;
			manifest: unknown;
			artifacts?: Array<{ kind: string; digest: string; size: number }>;
		}>();
		if (lease !== `lease_${run.attempt}`) {
			return refusal(409, "conflict");
		}
		if (service.expiredLeases > 0) {
			service.expiredLeases -= 1;
			run.attempt += 1;
			return refusal(409, "conflict");
		}
		const manifest = readSnapshotManifest(document);
		const { targetTip, method, permissions, id, base, head } = manifest.comparison;
		const sent = JSON.stringify([id, targetTip, base, head, method, permissions]);
		const { id: _id, ...own } = pinned;
		const fixed = [_id, own.targetTip, own.base, own.head, own.method, own.permissions];
		if (sent !== JSON.stringify(fixed)) {
			return refusal(400, "invalid_request");
		}
		const changes: Array<BehaviorChange> = [];
		const findings: Array<Evidence> = [];
		const groups: Array<Pattern> = [];
		for (const { kind, digest, size } of artifacts) {
			const upload = run.uploads.get(digest);
			if (upload?.kind !== kind || upload.size !== size) {
				return refusal(400, "invalid_request");
			}
			for (const record of upload.records) {
				const change = validate("behavior-change", record);
				const finding = validate("evidence", record);
				const group = validate("pattern", record);
				if (kind === "behavior-change" && change.ok) {
					changes.push(change.value);
				} else if (kind === "evidence" && finding.ok) {
					findings.push(finding.value);
				} else if (kind === "pattern" && group.ok) {
					groups.push(group.value);
				} else {
					return refusal(400, "invalid_request");
				}
			}
		}
		if (JSON.stringify(findings.map((it) => it.id)) !== JSON.stringify(manifest.evidenceIds)) {
			return refusal(400, "invalid_request");
		}
		run.manifest = manifest;
		run.behaviorChanges = changes;
		run.evidence = findings;
		run.patterns = groups;
		await show(run);
		return c.json({ runId: c.req.param("id"), snapshotId: manifest.snapshotId });
	});
	app.route("/api/v1", reviewRoutes(host));

	const fetch: Fetch = async (url, init) => {
		const headers = Object.fromEntries(new Headers(init?.headers));
		const request: Received = {
			method: init?.method ?? "GET",
			path: new URL(url).pathname,
			headers,
			body: typeof init?.body === "string" ? init.body : "",
		};
		requests.push(request);
		const early = service.before(request);
		if (early !== undefined) {
			return early;
		}
		const user = (["user_1", "user_2"] satisfies Array<MemoryUser["id"]>).find(
			(id) => headers.authorization === `Bearer ${credentials[id]}`,
		);
		if (user === undefined || headers.cookie !== undefined) {
			return refusal(401, "unauthenticated");
		}
		const response = await app.request(url, {
			method: request.method,
			headers: { ...headers, ...headersOf(user) },
			body: request.body || undefined,
		});
		return service.after(request, response);
	};
	return Object.assign(service, { fetch });
}

export type StandIn = Awaited<ReturnType<typeof standIn>>;

export const connectTo = (
	{ fetch }: Pick<StandIn, "fetch">,
	user: MemoryUser["id"] = "user_1",
): SyncService => connectSync({ origin: ORIGIN, credential: credentials[user], fetch });

/** One sync of the local review, as `user_1`. Pins the pull request first, unless it's given. */
export async function syncTo(
	hosted: Pick<StandIn, "fetch">,
	{ pending }: Pick<LocalStore, "pending">,
	manifest: SnapshotManifest,
	{
		localPolicy = "full-analysis",
		pinned,
		behaviorChanges = [],
		evidence = [],
		patterns = [],
		sent,
		onChange,
	}: {
		localPolicy?: unknown;
		pinned?: Pinned;
		behaviorChanges?: Array<BehaviorChange>;
		evidence?: Array<Evidence>;
		patterns?: Array<Pattern>;
		sent?: SentSnapshot;
		onChange?: (item: Item) => void;
	} = {},
) {
	const service = connectTo(hosted);
	return syncReview({
		service,
		pinned: pinned ?? (await pinPullRequest(service, pull)),
		localPolicy,
		accountId: "user_1",
		review: { reviewId: LOCAL_REVIEW, manifest, behaviorChanges, evidence, patterns },
		pending,
		sent,
		onChange,
	});
}

/** Where each item stands, like `op_1 restricted holds-a-password`. */
export const summaryOf = (items: Array<Item>): Array<string> =>
	items.map(({ id, state, reason }) => [id, state, reason].filter(Boolean).join(" "));
