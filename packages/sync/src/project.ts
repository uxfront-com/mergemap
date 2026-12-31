import { createHash } from "node:crypto";

import type {
	Anchor,
	Capabilities,
	Comparison,
	Coverage,
	DependencyEdge,
	FileChange,
	OwnershipSource,
	Producer,
	ReviewAction,
	ReviewEvent,
	ReviewEventRequest,
	SnapshotManifest,
} from "@mergemap/contracts";
import { behaviorDigest, patchDigest, standIns } from "@mergemap/review";
import { snapshotIdOf } from "@mergemap/snapshot";

import type { DataPolicy } from "./policy";
import { isPlainId, reviewerTextProblem, textProblem } from "./text";
import type { TextKind, TextProblem } from "./text";

// Everything that leaves the machine is built here from named fields, and no object is ever copied.
// So a field that isn't named below stays, one that a later contract adds included.

/** Goes up when a rule changes what is sent, so the same snapshot is sent again. */
export const PROJECTION_VERSION = 1;

/** 128 bits, which no two inputs share by chance. */
const ID_DIGITS = 32;

/** Stands for a reason, which is free text that can quote the source. */
const REASON_STAYS = "The reason stays on the reviewer's machine.";

/** One text or list that the sent snapshot lacks, and why. */
export interface Withheld {
	/** The record and its field, like `file.oldPath`. */
	field: string;
	/**
	 * The record. A file has its local ID. Any other one has a name for its place in the manifest,
	 * like `edge_2`, `withheld-system-1` or `withheld/root-1`, since its own can hold the text.
	 */
	id: string;
	reason: "policy" | "secret" | "shape" | "too-long";
}

/** Why a record can't be sent at all. */
export type Unsendable = "unusable-snapshot" | "unusable-id" | "file-not-in-snapshot";

export interface ProjectedSnapshot {
	manifest: SnapshotManifest;
	withheld: Array<Withheld>;
}

/** Ends a projection. It never leaves this file. */
class RefusalError extends Error {
	constructor(readonly reason: Unsendable) {
		super(reason);
	}
}

function plain(id: string): string {
	if (!isPlainId(id)) {
		throw new RefusalError("unusable-id");
	}
	return id;
}

/** The value of a key, or the end of the projection. */
function valueIn<T>(map: Map<string, T>, key: string, reason: Unsendable): T {
	const value = map.get(key);
	if (value === undefined) {
		throw new RefusalError(reason);
	}
	return value;
}

/** Each file's ID here and on the service, both ways. */
export interface FileIds {
	sent: Map<string, string>;
	local: Map<string, string>;
}

/**
 * The ID each file has on the service. The local one is a digest of the path, which a guess of the
 * path would confirm. This one is made from what is sent beside it, so everyone with the comparison
 * makes the same one, under any policy.
 */
export function fileIdsOf({
	comparison,
	files,
	unchangedFiles,
}: Pick<SnapshotManifest, "comparison" | "files" | "unchangedFiles">): FileIds {
	const counts = new Map<string, number>();
	const ids: FileIds = { sent: new Map(), local: new Map() };
	const add = (fileId: string, ...facts: Array<string | null>) => {
		const key = JSON.stringify([comparison.id, ...facts]);
		// Tells identical files apart.
		const count = (counts.get(key) ?? 0) + 1;
		counts.set(key, count);
		const digest = createHash("sha256")
			.update(JSON.stringify([key, count]))
			.digest("hex");
		const sent = `file_${digest.slice(0, ID_DIGITS)}`;
		ids.sent.set(fileId, sent);
		ids.local.set(sent, fileId);
	};
	for (const { fileId, oldBlob, newBlob, oldMode, newMode, status } of files) {
		add(fileId, "changed", oldBlob, newBlob, oldMode, newMode, status);
	}
	for (const { fileId, blob } of unchangedFiles) {
		add(fileId, "unchanged", blob);
	}
	return ids;
}

/** Whether a comparison is the pinned one, whose revisions the provider has. */
export const isPinned = (comparison: Comparison, pinned: Comparison): boolean =>
	comparison.id === pinned.id &&
	comparison.repositoryId === pinned.repositoryId &&
	comparison.base === pinned.base &&
	comparison.head === pinned.head;

/** The comparison as it's sent: the pinned one, with the versions of the local analysis. */
const projectComparison = (local: Comparison, pinned: Comparison): Comparison => ({
	id: plain(local.id),
	repositoryId: plain(local.repositoryId),
	targetTip: pinned.targetTip,
	base: local.base,
	head: local.head,
	method: pinned.method,
	permissions: { base: pinned.permissions.base, head: pinned.permissions.head },
	engineVersion: plain(local.engineVersion),
	configurationVersion: plain(local.configurationVersion),
	schemaVersion: plain(local.schemaVersion),
});

const projectProducer = ({ id, version }: Producer): Producer => ({
	id: plain(id),
	version: plain(version),
});

function projectAnchor(
	{ blob, state, target }: Anchor,
	comparisonId: string,
	fileId: string,
): Anchor {
	const on = { comparisonId, fileId, blob, state };
	if (target.kind === "file") {
		return { ...on, target: { kind: "file" } };
	}
	const { side, startLine, endLine, contextDigest } = target;
	return { ...on, target: { kind: "lines", side, startLine, endLine, contextDigest } };
}

/** The ID the service knows a snapshot by. */
export function sentSnapshotIdOf(
	{ comparison, analyzers }: Pick<SnapshotManifest, "comparison" | "analyzers">,
	pinned: Comparison,
): string {
	const { targetTip, method, permissions } = pinned;
	return snapshotIdOf({ ...comparison, targetTip, method, permissions }, analyzers);
}

/** Keeps or replaces each text of one snapshot, and lists what was replaced. */
function keeperOf(policy: DataPolicy) {
	const withheld: Array<Withheld> = [];
	const isStrict = policy === "metadata-only";
	const withhold = (field: string, id: string, reason: Withheld["reason"]) =>
		void withheld.push({ field, id, reason });
	const problemOf = (kind: TextKind, text: string): Withheld["reason"] | undefined =>
		isStrict ? "policy" : textProblem(kind, text);
	return {
		withheld,
		withhold,
		problemOf,
		/** The text, or its stand-in. */
		text(kind: TextKind, text: string, standIn: string, field: string, id: string): string {
			const reason = problemOf(kind, text);
			if (reason === undefined) {
				return text;
			}
			withhold(field, id, reason);
			return standIn;
		},
		/** A list, which has no stand-in and is left empty. */
		list<T, S>(items: Array<T>, project: (item: T) => S, field: string, id: string): Array<S> {
			if (!isStrict) {
				return items.map(project);
			}
			if (items.length > 0) {
				withhold(field, id, "policy");
			}
			return [];
		},
	};
}

type Keeper = ReturnType<typeof keeperOf>;

/** Both paths of a file. One that can't be sent takes the other with it, as a rename can repeat it. */
function projectPaths(
	{ fileId, oldPath, newPath }: FileChange,
	position: number,
	{ problemOf, withhold }: Keeper,
): Pick<FileChange, "oldPath" | "newPath"> {
	const paths = [oldPath, newPath].filter((path) => path !== null);
	const reason = paths
		.map((path) => problemOf("path", path))
		.find((problem) => problem !== undefined);
	if (reason === undefined) {
		return { oldPath, newPath };
	}
	const standIn = standIns.file(position);
	const isMoved = oldPath !== null && newPath !== null && oldPath !== newPath;
	const replace = (path: string | null, field: string, by: string): string | null => {
		if (path === null) {
			return null;
		}
		withhold(field, fileId, reason);
		return by;
	};
	return {
		oldPath: replace(oldPath, "file.oldPath", isMoved ? standIns.file(position, "old") : standIn),
		newPath: replace(newPath, "file.newPath", standIn),
	};
}

function projectOwnership(
	{ source, problem }: OwnershipSource,
	revision: "base" | "head",
	{ withhold }: Keeper,
): OwnershipSource {
	if (problem === undefined) {
		return { source };
	}
	withhold("ownership.problem", revision, "policy");
	return { source, problem: REASON_STAYS };
}

function projectCapabilities(
	{ repository, syntax, semantics, framework, verification }: Capabilities,
	id: string,
	{ withhold }: Keeper,
): Capabilities {
	const project = (name: keyof Capabilities, capability: Capabilities[keyof Capabilities]) => {
		if (capability.status === "available") {
			return { status: capability.status };
		}
		withhold(`coverage.${name}.reason`, id, "policy");
		return { status: capability.status, reason: REASON_STAYS };
	};
	return {
		repository: project("repository", repository),
		syntax: project("syntax", syntax),
		semantics: project("semantics", semantics),
		framework: project("framework", framework),
		verification: project("verification", verification),
	};
}

async function buildManifest(
	manifest: SnapshotManifest,
	pinned: Comparison,
	policy: DataPolicy,
	{ sent }: FileIds,
): Promise<ProjectedSnapshot> {
	const keeper = keeperOf(policy);
	const comparison = projectComparison(manifest.comparison, pinned);
	const analyzers = manifest.analyzers.map(projectProducer);
	const fileIdOf = (fileId: string) => valueIn(sent, fileId, "unusable-snapshot");

	// An ID holds a folder or a name of `codespace.json`, so it's checked as a name is.
	const systemIds = new Map<string, string>();
	const systems = manifest.systems.map(({ id, name }, index) => {
		const standIn = standIns.systemId(index + 1);
		const sentId = keeper.text("name", id, standIn, "system.id", standIn);
		systemIds.set(id, sentId);
		return {
			id: sentId,
			name: keeper.text("name", name, standIns.systemName(index + 1), "system.name", standIn),
		};
	});
	const subsystemIds = new Map<string, string>();
	const subsystems = manifest.subsystems.map(({ id, name, systemId }, index) => {
		const standIn = standIns.subsystemId(index + 1);
		const sentId = keeper.text("name", id, standIn, "subsystem.id", standIn);
		subsystemIds.set(id, sentId);
		return {
			id: sentId,
			name: keeper.text("name", name, standIns.subsystemName(index + 1), "subsystem.name", standIn),
			systemId: valueIn(systemIds, systemId, "unusable-snapshot"),
		};
	});
	const ownersOf = (ownerIds: Array<string>) =>
		ownerIds.map((id) => valueIn(subsystemIds, id, "unusable-snapshot"));

	const files = await Promise.all(
		manifest.files.map(async (file, index): Promise<FileChange> => {
			const { oldBlob, newBlob, oldMode, newMode, status, patch, coverage, changedLines } = file;
			const sides = {
				...projectPaths(file, index + 1, keeper),
				oldBlob,
				newBlob,
				oldMode,
				newMode,
			};
			return {
				fileId: fileIdOf(file.fileId),
				...sides,
				status,
				patch,
				// Made from what is sent, since the local one would confirm a guess of a path.
				patchDigest: await patchDigest(sides),
				ownerIds: ownersOf(file.ownerIds),
				coverage,
				...(changedLines && {
					changedLines: { added: changedLines.added, removed: changedLines.removed },
				}),
			};
		}),
	);
	const unchangedFiles = manifest.unchangedFiles.map(({ fileId, path, blob, ownerIds }, index) => ({
		fileId: fileIdOf(fileId),
		path: keeper.text(
			"path",
			path,
			standIns.file(files.length + index + 1),
			"unchangedFile.path",
			fileId,
		),
		blob,
		ownerIds: ownersOf(ownerIds),
	}));

	const edges = manifest.edges.map((edge, index): DependencyEdge => {
		const { kind, sourceFileId, target, status, oldStatus, producer, anchors } = edge;
		// The local ID can hold the reference.
		const id = `edge_${index + 1}`;
		return {
			id,
			kind,
			sourceFileId: fileIdOf(sourceFileId),
			target:
				target.kind === "file"
					? { kind: "file", fileId: fileIdOf(target.fileId) }
					: {
							kind: "unresolved",
							reference: keeper.text(
								"reference",
								target.reference,
								standIns.reference,
								"edge.target.reference",
								id,
							),
						},
			status,
			...(oldStatus && { oldStatus }),
			producer: projectProducer(producer),
			anchors: keeper.list(
				anchors,
				(anchor) => projectAnchor(anchor, comparison.id, fileIdOf(anchor.fileId)),
				"edge.anchors",
				id,
			),
		};
	});

	let roots = 0;
	const coverage = manifest.coverage.map(({ scope, capabilities }): Coverage => {
		if (scope.kind === "file") {
			return {
				scope: { kind: "file", fileId: fileIdOf(scope.fileId) },
				capabilities: projectCapabilities(capabilities, scope.fileId, keeper),
			};
		}
		roots += 1;
		const standIn = standIns.root(roots);
		return {
			scope: {
				kind: "root",
				path: keeper.text("path", scope.path, standIn, "coverage.scope.path", standIn),
			},
			capabilities: projectCapabilities(capabilities, standIn, keeper),
		};
	});

	const { ownership } = manifest;
	return {
		manifest: {
			schemaVersion: plain(manifest.schemaVersion),
			snapshotId: snapshotIdOf(comparison, analyzers),
			comparison,
			analyzers,
			systems,
			subsystems,
			...(ownership && {
				ownership: {
					base: projectOwnership(ownership.base, "base", keeper),
					head: projectOwnership(ownership.head, "head", keeper),
				},
			}),
			files,
			unchangedFiles,
			edges,
			coverage,
			evidenceIds: keeper.list(manifest.evidenceIds, plain, "evidenceIds", "snapshot"),
		},
		withheld: keeper.withheld,
	};
}

/**
 * A snapshot as the policy lets it leave the machine. A withheld text gives way to a stand-in, so
 * the result is a manifest of the same contract, with every file of the local one.
 *
 * @param pinned The comparison the service pinned, which `isPinned` says this one is.
 */
export async function projectSnapshot(
	manifest: SnapshotManifest,
	pinned: Comparison,
	policy: DataPolicy,
	fileIds: FileIds,
): Promise<ProjectedSnapshot | { failed: Unsendable }> {
	try {
		return await buildManifest(manifest, pinned, policy, fileIds);
	} catch (error) {
		if (error instanceof RefusalError) {
			return { failed: error.reason };
		}
		throw error;
	}
}

async function projectAction(
	action: ReviewAction,
	comparisonId: string,
	{ sent }: FileIds,
): Promise<ReviewAction> {
	const fileIdOf = (fileId: string) => valueIn(sent, fileId, "file-not-in-snapshot");
	switch (action.kind) {
		case "mark-file":
			return {
				kind: action.kind,
				fileId: fileIdOf(action.fileId),
				// The service has no behavior changes yet. With the local digest, a reader there would
				// find another behavior than the one marked, and call the mark outdated.
				contextDigest: await behaviorDigest([]),
			};
		case "unmark-file":
			return { kind: action.kind, fileId: fileIdOf(action.fileId) };
		case "add-comment":
			return {
				kind: action.kind,
				commentId: plain(action.commentId),
				anchor: projectAnchor(action.anchor, comparisonId, fileIdOf(action.anchor.fileId)),
				body: action.body,
			};
		case "remove-comment":
		case "restore-comment":
			return { kind: action.kind, commentId: plain(action.commentId) };
		case "decide":
			return { kind: action.kind, decision: action.decision, body: action.body };
	}
}

/** An event as a request, or why it stays: its text may not leave, or it can't be sent at all. */
export type ProjectedEvent =
	| { request: ReviewEventRequest }
	| { restricted: TextProblem }
	| { failed: Unsendable };

/** An event as a request to the service, which sets who did it and when. */
export async function projectEvent(
	{ operationId, comparisonId, action }: ReviewEvent,
	snapshotId: string,
	fileIds: FileIds,
): Promise<ProjectedEvent> {
	const problem = "body" in action ? reviewerTextProblem(action.body) : undefined;
	if (problem !== undefined) {
		return { restricted: problem };
	}
	try {
		return {
			request: {
				operationId: plain(operationId),
				snapshotId,
				action: await projectAction(action, comparisonId, fileIds),
			},
		};
	} catch (error) {
		if (error instanceof RefusalError) {
			return { failed: error.reason };
		}
		throw error;
	}
}
