import { createHash } from "node:crypto";

import type { EventsAnswer } from "@mergemap/api";
import { requestsTo, reviewClient } from "@mergemap/api/client";
import type { Fetch, ReviewClient } from "@mergemap/api/client";
import { validate } from "@mergemap/contracts";
import type {
	BehaviorChange,
	Comparison,
	ReviewEvent,
	ReviewEventRequest,
	SnapshotManifest,
} from "@mergemap/contracts";

const API = "/api/v1";
/** How long one request may take. */
const TIME_LIMIT_MS = 10_000;
/** How long a request may take that carries a whole snapshot, which can be some megabytes. */
const SNAPSHOT_LIMIT_MS = 60_000;
/** The longest wait the service can ask for, about 23 days. A timer takes no longer one. */
const LONGEST_WAIT_S = 2_000_000;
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
		return this.status === HTTP_CONFLICT;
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

/** An upload that a completion names. */
interface Artifact {
	kind: "behavior-change";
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
}

/** The hosted service, as one signed-in account calls it. */
export interface SyncService {
	/** Posts a document, and gives the answer's. */
	post(path: Array<string>, body: RequestBody, timeLimit?: number): Promise<Answer>;
	/** Gets a document. */
	get(path: Array<string>, timeLimit?: number): Promise<Answer>;
	/** Puts a file under a run's lease. */
	put(path: Array<string>, file: string, lease: string): Promise<Answer>;
	reviews: ReviewClient;
}

/** The wait an answer asks for, or nothing when it asks for none in seconds. */
function waitOf(response: Response): number | undefined {
	const wait = Number(response.headers.get("retry-after") ?? undefined);
	return Number.isInteger(wait) && wait > 0 && wait <= LONGEST_WAIT_S ? wait : undefined;
}

/** Whether a text is a JSON object or list, so its fields can be asked for. */
function isDocument(text: string): boolean {
	try {
		const document: unknown = JSON.parse(text);
		return typeof document === "object" && document !== null;
	} catch {
		// The parser's message quotes the text, so nobody gets it.
		return false;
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
				throw new SyncServiceError(response.status, waitOf(response));
			}
			// Something between here and the service can answer a page of its own.
			if (!isDocument(text)) {
				throw new SyncServiceError();
			}
			return new Response(text, { status: response.status });
		};
	const base = `${origin}${API}`;
	const call = async (
		path: Array<string>,
		timeLimit: number,
		init?: RequestInit,
	): Promise<Answer> => (await requestsTo(within(timeLimit), base)(path, "", init)).json();
	return {
		post: (path, body, timeLimit = TIME_LIMIT_MS) =>
			call(path, timeLimit, { method: "POST", body: JSON.stringify(body) }),
		get: (path, timeLimit = TIME_LIMIT_MS) => call(path, timeLimit),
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
	const { id, reviewId, comparison, policy } = await service.post(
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

/** Uploads the behavior changes of a run, for its completion to name. */
export async function uploadBehavior(
	service: SyncService,
	{ runId, lease }: { runId: string; lease: string },
	{ text, digest }: BehaviorFile,
): Promise<void> {
	const { digest: received } = await service.put(
		["runs", runId, "artifacts", "behavior-change", digest],
		text,
		lease,
	);
	if (received !== digest) {
		throw new SyncServiceError();
	}
}

/** The behavior changes of a snapshot as one file. */
export interface BehaviorFile {
	text: string;
	digest: string;
}

export function behaviorFileOf(changes: Array<BehaviorChange>): BehaviorFile {
	const text = JSON.stringify(changes);
	return { text, digest: `sha256:${createHash("sha256").update(text).digest("hex")}` };
}

/** What a review shows now, none of it checked. */
export async function readShown(
	service: SyncService,
	reviewId: string,
): Promise<{ manifest: unknown; behaviorChanges: unknown }> {
	const { manifest, behaviorChanges } = await service.get(["reviews", reviewId], SNAPSHOT_LIMIT_MS);
	return { manifest, behaviorChanges };
}

/**
 * Completes a run with its snapshot. Returning means that the service has it.
 *
 * @param behavior The file of its behavior changes, uploaded already. Nothing when it has none.
 */
export async function completeRun(
	service: SyncService,
	{ runId, lease }: { runId: string; lease: string },
	manifest: SnapshotManifest,
	behavior?: BehaviorFile,
): Promise<void> {
	const artifacts = behavior && [
		{
			kind: "behavior-change" as const,
			digest: behavior.digest,
			size: Buffer.byteLength(behavior.text),
		},
	];
	const { snapshotId } = await service.post(
		["runs", runId, "complete"],
		{ lease, manifest, ...(artifacts && { artifacts }) },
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
