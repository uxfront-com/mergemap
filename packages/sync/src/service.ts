import { createHash } from "node:crypto";

import type { EventsAnswer } from "@mergemap/api";
import { requestsTo, reviewClient, waitOf } from "@mergemap/api/client";
import type { Fetch, ReviewClient } from "@mergemap/api/client";
import { validate } from "@mergemap/contracts";
import type {
	BehaviorChange,
	Comparison,
	Evidence,
	Pattern,
	ReviewEvent,
	ReviewEventRequest,
	ReviewMark,
	SnapshotManifest,
} from "@mergemap/contracts";

const API = "/api/v1";
/** How long one request may take. */
const TIME_LIMIT_MS = 10_000;
/** How long a request may take that carries a whole snapshot, which can be some megabytes. */
const SNAPSHOT_LIMIT_MS = 60_000;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER_ERROR = 500;

/** What a header takes, so a wrong credential is never quoted in an error of `fetch`. */
const plainCredential = /^[\w.~+/=-]{1,1024}$/;

/**
 * A request to the service that didn't get what it asked for. It holds the status and never the
 * service's own message.
 */
export class SyncServiceError extends Error {
	override readonly name = "SyncServiceError";

	constructor(
		/** The status of the answer. Nothing when none came, or one that Mergemap can't read. */
		readonly status?: number,
		/** The seconds the service asked to wait. */
		readonly retryAfter?: number,
		options?: ErrorOptions,
		/** Whether the service reads another major version of the contract than this Mergemap. */
		readonly isIncompatible = false,
	) {
		super(
			status === undefined
				? "The service can't be reached, or gave an answer Mergemap can't read."
				: `The service answered ${status}.`,
			options,
		);
	}

	/** Whether the credential has ended, so a person has to sign in again. */
	get signInNeeded(): boolean {
		return this.status === HTTP_UNAUTHORIZED;
	}

	get isConflict(): boolean {
		return this.status === HTTP_CONFLICT && !this.isIncompatible;
	}

	/** Whether the service found something wrong in the request itself. */
	get isInvalid(): boolean {
		return this.status === HTTP_BAD_REQUEST;
	}

	/** Whether the same request can work later, with nothing wrong in it. */
	get isPassing(): boolean {
		return (
			this.status === undefined || this.status === HTTP_TOO_MANY || this.status >= HTTP_SERVER_ERROR
		);
	}
}

/** What the service's own routes take, apart from those of the review API. */
type RequestBody =
	| { name: string }
	| { provider: "github"; repository: string }
	| { projectRepositoryId: string; pullNumber: number }
	| { operationId: string; runner: "personal"; model: null; profile: "standard" }
	| { lease: string; manifest: SnapshotManifest; artifacts?: Array<Artifact> };

type ArtifactKind = "behavior-change" | "evidence" | "pattern";

/** An upload that a completion names. */
interface Artifact {
	kind: ArtifactKind;
	digest: string;
	/** In bytes. */
	size: number;
}

/** What those routes can answer, none of it checked yet. */
interface Answer {
	projects?: unknown;
	id?: unknown;
	name?: unknown;
	reviewId?: unknown;
	comparison?: unknown;
	policy?: { data?: unknown } | null;
	runId?: unknown;
	status?: unknown;
	lease?: unknown;
	snapshotId?: unknown;
	digest?: unknown;
	manifest?: unknown;
	behaviorChanges?: unknown;
	evidence?: unknown;
	patterns?: unknown;
	marks?: unknown;
	marksGroups?: unknown;
	targetBranch?: unknown;
	code?: unknown;
}

/** The hosted service, as one signed-in account calls it. */
export interface SyncService {
	/** Posts a document, and gives the answer's. */
	post(path: Array<string>, body: RequestBody, timeLimit?: number): Promise<Answer>;
	/** Gets a document. */
	get(path: Array<string>, timeLimit?: number, query?: string): Promise<Answer>;
	/** Puts a file under a run's lease. */
	put(path: Array<string>, file: string, lease: string): Promise<Answer>;
	reviews: ReviewClient;
}

/** A text as a JSON object or list, so its fields can be asked for. Nothing when it isn't one. */
function readAnswer(text: string): Answer | undefined {
	try {
		const document: unknown = JSON.parse(text);
		return typeof document === "object" && document !== null ? document : undefined;
	} catch {
		// The parser's message quotes the text, so nobody gets it.
		return undefined;
	}
}

/**
 * Connects to the service. Every call throws a `SyncServiceError` when it fails.
 *
 * @param origin The service's address, which the caller has checked: it takes the credential.
 */
export function connectSync({
	origin,
	credential,
	fetch = globalThis.fetch,
}: {
	origin: string;
	credential: string;
	fetch?: Fetch;
}): SyncService {
	if (!plainCredential.test(credential)) {
		throw new Error("The credential holds something that no credential of the service has.");
	}
	const within =
		(timeLimit: number): Fetch =>
		async (url, init) => {
			let response: Response;
			let text: string;
			try {
				response = await fetch(url, {
					...init,
					headers: {
						...Object.fromEntries(new Headers(init?.headers)),
						accept: "application/json",
						"content-type": "application/json",
						authorization: `Bearer ${credential}`,
					},
					credentials: "omit",
					// A redirect could take the credential to another origin.
					redirect: "error",
					signal: AbortSignal.timeout(timeLimit),
				});
				text = await response.text();
			} catch (error) {
				throw new SyncServiceError(undefined, undefined, { cause: error });
			}
			if (!response.ok) {
				const isIncompatible = readAnswer(text)?.code === "incompatible_schema_version";
				throw new SyncServiceError(response.status, waitOf(response), {}, isIncompatible);
			}
			// Something between here and the service can answer a page of its own.
			if (readAnswer(text) === undefined) {
				throw new SyncServiceError();
			}
			return new Response(text, { status: response.status });
		};
	const base = `${origin}${API}`;
	const call = async (
		path: Array<string>,
		timeLimit: number,
		init?: RequestInit,
		query?: string,
	): Promise<Answer> => (await requestsTo(within(timeLimit), base)(path, query, init)).json();
	return {
		post: (path, body, timeLimit = TIME_LIMIT_MS) =>
			call(path, timeLimit, { method: "POST", body: JSON.stringify(body) }),
		get: (path, timeLimit = TIME_LIMIT_MS, query) => call(path, timeLimit, undefined, query),
		put: (path, file, lease) =>
			call(path, SNAPSHOT_LIMIT_MS, {
				method: "PUT",
				headers: { "mergemap-lease": lease },
				body: file,
			}),
		reviews: reviewClient(within(TIME_LIMIT_MS), base),
	};
}

function textOf(value: unknown): string {
	if (typeof value !== "string" || value === "") {
		throw new SyncServiceError();
	}
	return value;
}

/** A project of a workspace. */
export interface Project {
	id: string;
	name: string;
}

const projectFrom = ({ id, name }: Answer): Project => ({ id: textOf(id), name: textOf(name) });

/** The projects of a workspace, oldest first. */
export async function listProjects(
	service: SyncService,
	workspaceId: string,
): Promise<Array<Project>> {
	const { projects } = await service.get(["workspaces", workspaceId, "projects"]);
	if (!Array.isArray(projects)) {
		throw new SyncServiceError();
	}
	return projects.map((project: Answer | null) => projectFrom(project ?? {}));
}

/** Creates a project, each time it's called. */
export const createProject = async (
	service: SyncService,
	workspaceId: string,
	name: string,
): Promise<Project> =>
	projectFrom(await service.post(["workspaces", workspaceId, "projects"], { name }));

/**
 * Binds a GitHub repository to a project, and gives the binding's ID. A repository that is bound
 * already keeps its binding.
 *
 * @param repository Its owner and name, like `acme/widgets`.
 */
export async function bindRepository(
	service: SyncService,
	projectId: string,
	repository: string,
): Promise<string> {
	const { id } = await service.post(["projects", projectId, "repositories"], {
		provider: "github",
		repository,
	});
	return textOf(id);
}

/** A pull request's comparison as the service pinned it, from what the provider says. */
export interface Pinned {
	/** The service's own ID for the pinned comparison, which a run is started on. */
	id: string;
	/** The review's ID on the service. */
	reviewId: string;
	comparison: Comparison;
	/** The workspace's data policy as the service names it. Nothing from one that names none. */
	policy: unknown;
	/** The name of the branch it merges into, safe to print. Nothing from a service that names none. */
	targetBranch?: string;
}

/** The longest branch name that is believed, in characters. A provider takes none as long. */
const BRANCH_NAME_LIMIT = 255;

/**
 * A branch's name from the service, without the control and the invisible characters that could
 * change how a terminal shows it. Nothing when what is left can't be a branch's name.
 */
function branchFrom(value: unknown): string | undefined {
	if (typeof value !== "string" || value.length > BRANCH_NAME_LIMIT) {
		return undefined;
	}
	const name = value.replaceAll(/[\p{Cc}\p{Cf}]/gu, "");
	// Git allows no space in a name, which could pass for a column of the line it's printed on.
	return name === "" || /\s/.test(name) ? undefined : name;
}

/**
 * Pins a pull request: the service asks the provider for its base and head. Only a snapshot of
 * those two is ever sent, so unpushed work stays, whatever the checkout's remotes say.
 *
 * @throws SyncServiceError when the service or the provider can't be reached, too.
 */
export async function pinPullRequest(
	service: SyncService,
	{
		projectId,
		projectRepositoryId,
		pullNumber,
	}: { projectId: string; projectRepositoryId: string; pullNumber: number },
): Promise<Pinned> {
	const { id, reviewId, comparison, policy, targetBranch } = await service.post(
		["projects", projectId, "comparisons"],
		{ projectRepositoryId, pullNumber },
	);
	const result = validate("comparison", comparison);
	if (!result.ok) {
		throw new SyncServiceError();
	}
	return {
		id: textOf(id),
		reviewId: textOf(reviewId),
		comparison: result.value,
		policy: policy?.data,
		targetBranch: branchFrom(targetBranch),
	};
}

/** Starts a run on a pinned comparison. The same operation gives the same run. */
export async function startRun(
	service: SyncService,
	comparisonId: string,
	operationId: string,
): Promise<{ runId: string; lease: string } | "completed"> {
	const { runId, status, lease } = await service.post(["comparisons", comparisonId, "runs"], {
		operationId,
		runner: "personal",
		model: null,
		profile: "standard",
	});
	return status === "completed" ? status : { runId: textOf(runId), lease: textOf(lease) };
}

/** Uploads one file of a run, for its completion to name. */
export async function uploadArtifact(
	service: SyncService,
	{ runId, lease }: { runId: string; lease: string },
	{ kind, text, digest }: ArtifactFile,
): Promise<void> {
	const { digest: received } = await service.put(
		["runs", runId, "artifacts", kind, digest],
		text,
		lease,
	);
	if (received !== digest) {
		throw new SyncServiceError();
	}
}

/** All the records of one kind that go with a snapshot, as one file. */
export interface ArtifactFile {
	kind: ArtifactKind;
	text: string;
	digest: string;
}

export function artifactOf(
	kind: ArtifactKind,
	records: Array<BehaviorChange> | Array<Evidence> | Array<Pattern>,
): ArtifactFile {
	const text = JSON.stringify(records);
	return { kind, text, digest: `sha256:${createHash("sha256").update(text).digest("hex")}` };
}

/** What a review has, none of it checked yet. */
interface Shown {
	manifest: unknown;
	behaviorChanges: unknown;
	evidence: unknown;
	patterns: unknown;
	/** Those of the signed-in account. */
	marks: unknown;
}

/** The comparison of a manifest that isn't checked yet. */
export function shownComparisonId(manifest: unknown): string {
	const { comparison } = (manifest ?? {}) as { comparison?: { id?: unknown } | null };
	return textOf(comparison?.id);
}

/** What a review shows now. */
export async function readShown(service: SyncService, reviewId: string): Promise<Shown> {
	const { manifest, behaviorChanges, evidence, patterns, marks } = await service.get(
		["reviews", reviewId],
		SNAPSHOT_LIMIT_MS,
	);
	return { manifest, behaviorChanges, evidence, patterns, marks };
}

/**
 * The manifest of a comparison that a review had, or nothing when the service can't give it any more.
 */
export async function readEarlier(
	service: SyncService,
	reviewId: string,
	comparisonId: string,
): Promise<SnapshotManifest | undefined> {
	let manifest: unknown;
	try {
		const query = `?comparison=${encodeURIComponent(comparisonId)}`;
		({ manifest } = await service.get(["reviews", reviewId], SNAPSHOT_LIMIT_MS, query));
	} catch (error) {
		if (error instanceof SyncServiceError && !error.signInNeeded && !error.isPassing) {
			return undefined;
		}
		throw error;
	}
	const result = validate("snapshot-manifest", manifest);
	if (!result.ok) {
		throw new SyncServiceError();
	}
	// A service from before the parameter answers the latest comparison, whatever is asked.
	return result.value.comparison.id === comparisonId ? result.value : undefined;
}

/** The signed-in account's marks on a comparison, or nothing when the review shows another one. */
export async function readMarks(
	service: SyncService,
	reviewId: string,
	comparisonId: string,
): Promise<Array<ReviewMark> | undefined> {
	const { manifest, marks } = await readShown(service, reviewId);
	if (shownComparisonId(manifest) !== comparisonId) {
		return undefined;
	}
	if (!Array.isArray(marks)) {
		throw new SyncServiceError();
	}
	return marks.map((mark) => {
		const result = validate("review-mark", mark);
		if (!result.ok) {
			throw new SyncServiceError();
		}
		return result.value;
	});
}

/** Whether the service takes the marks of a group. One that doesn't say so doesn't. */
export const takesGroupMarks = async (service: SyncService): Promise<boolean> =>
	(await service.get(["me"])).marksGroups === true;

/**
 * Completes a run with its snapshot. Returning means that the service has it.
 *
 * @param files Every file of its records, uploaded already.
 */
export async function completeRun(
	service: SyncService,
	{ runId, lease }: { runId: string; lease: string },
	manifest: SnapshotManifest,
	files: Array<ArtifactFile>,
): Promise<void> {
	const artifacts = files.map(({ kind, digest, text }) => ({
		kind,
		digest,
		size: Buffer.byteLength(text),
	}));
	const { snapshotId } = await service.post(
		["runs", runId, "complete"],
		{ lease, manifest, ...(artifacts.length > 0 && { artifacts }) },
		SNAPSHOT_LIMIT_MS,
	);
	if (snapshotId !== manifest.snapshotId) {
		throw new SyncServiceError();
	}
}

function readEvent(document: unknown): ReviewEvent {
	const result = validate("review-event", document);
	if (!result.ok) {
		throw new SyncServiceError();
	}
	return result.value;
}

/** Sends an event. Returning means that the service has it. */
export async function sendEvent(
	{ reviews }: SyncService,
	reviewId: string,
	request: ReviewEventRequest,
): Promise<void> {
	const { event } = await reviews.send(reviewId, request);
	if (readEvent(event).operationId !== request.operationId) {
		throw new SyncServiceError();
	}
}

/** Everybody's events on a review after a cursor, which starts at 0. */
export async function readEvents(
	{ reviews }: SyncService,
	reviewId: string,
	after: number,
): Promise<EventsAnswer> {
	const { events, cursor } = await reviews.events(reviewId, after);
	if (!Array.isArray(events) || !Number.isSafeInteger(cursor)) {
		throw new SyncServiceError();
	}
	return { events: events.map(readEvent), cursor };
}
