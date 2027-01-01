import { createHash } from "node:crypto";

import type {
	Anchor,
	BehaviorChange,
	BehaviorEntity,
	Capabilities,
	Comparison,
	Coverage,
	DependencyEdge,
	Evidence,
	FileChange,
	OwnershipSource,
	Pattern,
	Producer,
	ReviewAction,
	ReviewEvent,
	ReviewEventRequest,
	SnapshotManifest,
} from "@mergemap/contracts";
import { behaviorAround, behaviorDigest, patchDigest, standIns } from "@mergemap/review";
import { behaviorChangeIdOf, snapshotIdOf } from "@mergemap/snapshot";

import { projectGroup, sentGroupOf } from "./groups";
import type { DataPolicy } from "./policy";
import { isOwnReason } from "./reasons";
import { isPlainId, reviewerTextProblem, textProblem } from "./text";
import type { TextKind, TextProblem } from "./text";

// Everything that leaves the machine is built here from named fields, and no object is ever copied.
// So a field that isn't named below stays, one that a later contract adds included.

/** Goes up when a rule changes what is sent, so the same snapshot is sent again. */
export const PROJECTION_VERSION = 7;

/** The most bytes that the service takes in one file beside a snapshot. */
export const MAX_ARTIFACT_BYTES = 10 * 1024 * 1024;

/** What a mark carries when it was outdated here already. No behavior has this digest. */
const OUTDATED_DIGEST = `sha256:${"0".repeat(64)}`;

/** 128 bits, which no two inputs share by chance. */
const ID_DIGITS = 32;

/** Stands for a problem or a reason in words that aren't Mergemap's own, which can quote the source. */
const REASON_STAYS = "The reason stays on the reviewer's machine.";

/** One text or list that the sent snapshot lacks, and why. */
export interface Withheld {
	/** The record and its field, like `file.oldPath`. */
	field: string;
	/**
	 * The record. A file has its local ID. Any other one has a name for its place in the manifest,
	 * like `edge_2`, `behavior_1`, `finding_1`, `pattern_1`, `withheld-system-1` or `withheld/root-1`,
	 * since its own can hold the text.
	 */
	id: string;
	/** `not-in-snapshot` is for a record on a file that the snapshot doesn't list. */
	reason: "policy" | "secret" | "shape" | "too-long" | "not-in-snapshot";
}

/** Why a record can't be sent at all. */
export type Unsendable =
	| "unusable-snapshot"
	| "unusable-id"
	| "file-not-in-snapshot";

/** A snapshot, what changed in the descriptions of its behavior, its findings and its groups. */
export interface SnapshotContent {
	manifest: SnapshotManifest;
	behaviorChanges: Array<BehaviorChange>;
	/** The record of each ID in the manifest's `evidenceIds`. */
	evidence: Array<Evidence>;
	/** The groups of files with the same edit. */
	patterns: Array<Pattern>;
}

export interface ProjectedSnapshot extends SnapshotContent {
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

/** The ID of each file, or of each finding, here and on the service, both ways. */
export interface SentIds {
	sent: Map<string, string>;
	local: Map<string, string>;
}

/** Makes IDs from what is sent beside them. */
function sentIdsOf(prefix: string, pinned: Pick<Comparison, "id">) {
	const counts = new Map<string, number>();
	const ids: SentIds = { sent: new Map(), local: new Map() };
	const add = (id: string, ...facts: Array<string | null>) => {
		const key = JSON.stringify([pinned.id, ...facts]);
		// Tells identical records apart.
		const count = (counts.get(key) ?? 0) + 1;
		counts.set(key, count);
		const digest = createHash("sha256")
			.update(JSON.stringify([key, count]))
			.digest("hex");
		const sent = `${prefix}_${digest.slice(0, ID_DIGITS)}`;
		ids.sent.set(id, sent);
		ids.local.set(sent, id);
	};
	return { ids, add };
}

/**
 * The ID each file has on the service. The local one is a digest of the path, which a guess of the
 * path would confirm. This one is made from what is sent beside it, so everyone with the comparison
 * makes the same one, under any policy.
 */
export function fileIdsOf(
	{ files, unchangedFiles }: Pick<SnapshotManifest, "files" | "unchangedFiles">,
	pinned: Pick<Comparison, "id">,
): SentIds {
	const { ids, add } = sentIdsOf("file", pinned);
	for (const { fileId, oldBlob, newBlob, oldMode, newMode, status } of files) {
		add(fileId, "changed", oldBlob, newBlob, oldMode, newMode, status);
	}
	for (const { fileId, blob } of unchangedFiles) {
		add(fileId, "unchanged", blob);
	}
	return ids;
}

/**
 * Whether a comparison is the pinned one, whose revisions the provider has. The two SHAs name the
 * exact content, so the same two are the same comparison, whatever this machine calls the
 * repository.
 */
export const isPinned = ({ base, head }: Comparison, pinned: Comparison): boolean =>
	base === pinned.base && head === pinned.head;

/** The comparison as it's sent: the pinned one, with the versions of the local analysis. */
const projectComparison = (local: Comparison, pinned: Comparison): Comparison => ({
	id: pinned.id,
	repositoryId: pinned.repositoryId,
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

/**
 * The ID each finding has on the service. The local one is a digest of names and of a path, which a
 * guess would confirm. This one is made from its places, over every finding here, so one that a
 * policy keeps here changes no other one's.
 */
export function evidenceIdsOf(
	evidence: Array<Evidence>,
	pinned: Pick<Comparison, "id">,
	fileIds: SentIds,
): SentIds {
	const { ids, add } = sentIdsOf("ev", pinned);
	for (const { id, anchors } of evidence) {
		add(
			id,
			...anchors.map((anchor) =>
				JSON.stringify(projectAnchor(anchor, pinned.id, fileIds.sent.get(anchor.fileId) ?? "")),
			),
		);
	}
	return ids;
}

/** The ID the service knows a snapshot by. */
export function sentSnapshotIdOf(
	{ comparison, analyzers }: Pick<SnapshotManifest, "comparison" | "analyzers">,
	pinned: Comparison,
): string {
	return snapshotIdOf(projectComparison(comparison, pinned), analyzers);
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
		if (isOwnReason(capability.reason)) {
			return { status: capability.status, reason: capability.reason };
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

/**
 * Stand-ins for the IDs of a list. One steps over every ID that is really there, by the length of
 * the list, so no two records share one.
 */
const standInsOf =
	(idAt: (position: number) => string, total: number, taken: Set<string>) =>
	(position: number): string => {
		let place = position;
		while (taken.has(idAt(place))) {
			place += total;
		}
		return idAt(place);
	};

/** What tells whether a behavior change can be sent, beside the rules for its texts. */
interface BehaviorScope {
	comparisonId: string;
	/** The sent ID of each file, system and subsystem of the manifest. */
	sentIds: Record<BehaviorEntity["kind"], Map<string, string>>;
	/** The sent ID of each finding here. */
	evidenceIds: Map<string, string>;
	/** The sent IDs of the findings that are sent. */
	sentEvidence: Set<string>;
}

/** A record as it's sent, or why it isn't. */
export type Projected<T> = { sent: T } | { problem: Withheld["reason"] };

/** The anchors as they're sent, or nothing when one is on a file that the snapshot doesn't list. */
function projectAnchors(
	anchors: Array<Anchor>,
	comparisonId: string,
	fileIds: Map<string, string>,
): Array<Anchor> | undefined {
	const on: Array<Anchor> = [];
	for (const anchor of anchors) {
		const fileId = fileIds.get(anchor.fileId);
		if (fileId === undefined) {
			return undefined;
		}
		on.push(projectAnchor(anchor, comparisonId, fileId));
	}
	return on;
}

/**
 * The records that may leave, in one file that the service takes. One that can't is left out whole,
 * and listed by its place.
 */
function projectRecords<R, T>(
	records: Array<R>,
	project: (record: R) => Projected<T>,
	{ withhold }: Keeper,
	[field, place]: [field: string, place: string],
): Array<T> {
	const sent: Array<T> = [];
	// The brackets of the list, then each record with its comma.
	let bytes = 2;
	for (const [index, record] of records.entries()) {
		const projected = project(record);
		const size = "sent" in projected ? Buffer.byteLength(JSON.stringify(projected.sent)) + 1 : 0;
		const isTooMuch = bytes + size > MAX_ARTIFACT_BYTES;
		if ("problem" in projected || isTooMuch) {
			const reason = "problem" in projected ? projected.problem : "too-long";
			withhold(field, `${place}_${index + 1}`, reason);
			continue;
		}
		bytes += size;
		sent.push(projected.sent);
	}
	return sent;
}

/** One finding as it's sent, or why it isn't. */
function projectEvidence(
	{ id, kind, revision, source, recordedAt, summary, anchors }: Evidence,
	{ comparison, fileIds, ids }: { comparison: Comparison; fileIds: SentIds; ids: SentIds },
	{ problemOf }: Keeper,
): Projected<Evidence> {
	if (kind !== "rule") {
		return { problem: "policy" };
	}
	const time = new Date(recordedAt);
	const isPlain =
		[comparison.base, comparison.head].includes(revision) && !Number.isNaN(time.getTime());
	const problem = problemOf("behavior", summary) ?? (isPlain ? undefined : "shape");
	if (problem !== undefined) {
		return { problem };
	}
	const on = projectAnchors(anchors, comparison.id, fileIds.sent);
	if (on === undefined) {
		return { problem: "not-in-snapshot" };
	}
	return {
		sent: {
			id: valueIn(ids.sent, id, "unusable-snapshot"),
			kind,
			revision,
			source,
			// Written again, so it's a time and nothing else.
			recordedAt: time.toISOString(),
			summary,
			anchors: on,
		},
	};
}

/** One behavior change as it's sent, or why it isn't. */
function projectBehavior(
	{ entity, sectionId, baseText, proposedText, ...rest }: BehaviorChange,
	{ comparisonId, sentIds, evidenceIds: sentEvidenceIds, sentEvidence }: BehaviorScope,
	{ problemOf }: Keeper,
): Projected<BehaviorChange> {
	const { origin, evidenceIds, verification, anchors } = rest;
	if (origin !== "authored") {
		return { problem: "policy" };
	}
	const known = sentIds[entity.kind].get(entity.id);
	if (known === undefined && entity.kind === "file") {
		return { problem: problemOf("section", sectionId) ?? "not-in-snapshot" };
	}
	const problem =
		// An owner that no file has isn't in the manifest, so its ID is checked here.
		(known === undefined ? problemOf("name", entity.id) : undefined) ??
		problemOf("section", sectionId) ??
		[baseText, proposedText]
			.map((text) => (text === null ? undefined : problemOf("behavior", text)))
			.find((it) => it !== undefined) ??
		(evidenceIds.every((id) => sentEvidenceIds.has(id)) ? undefined : "shape");
	if (problem !== undefined) {
		return { problem };
	}
	const on = projectAnchors(anchors, comparisonId, sentIds.file);
	if (on === undefined) {
		return { problem: "not-in-snapshot" };
	}
	const owner = { kind: entity.kind, id: known ?? entity.id };
	return {
		sent: {
			id: behaviorChangeIdOf(owner, sectionId),
			entity: owner,
			sectionId,
			baseText,
			proposedText,
			origin,
			evidenceIds: evidenceIds
				.map((id) => valueIn(sentEvidenceIds, id, "unusable-snapshot"))
				.filter((id) => sentEvidence.has(id)),
			verification,
			anchors: on,
		},
	};
}

async function buildSnapshot(
	{ manifest, behaviorChanges, evidence, patterns }: SnapshotContent,
	pinned: Comparison,
	policy: DataPolicy,
	fileIds: SentIds,
): Promise<ProjectedSnapshot> {
	const { sent } = fileIds;
	const recorded = new Set(evidence.map(({ id }) => id));
	if (!manifest.evidenceIds.every((id) => recorded.has(id))) {
		throw new RefusalError("unusable-snapshot");
	}
	const keeper = keeperOf(policy);
	const comparison = projectComparison(manifest.comparison, pinned);
	const analyzers = manifest.analyzers.map(projectProducer);
	const fileIdOf = (fileId: string) => valueIn(sent, fileId, "unusable-snapshot");

	/** Every ID of a kind that is really there, on an owner that no file has too. */
	const takenBy = (kind: BehaviorEntity["kind"], owners: Array<{ id: string }>) =>
		new Set([
			...owners.map(({ id }) => id),
			...behaviorChanges.flatMap(({ entity }) => (entity.kind === kind ? [entity.id] : [])),
		]);

	// An ID holds a folder or a name of `codespace.json`, so it's checked as a name is.
	const systemIds = new Map<string, string>();
	const systemStandIn = standInsOf(
		standIns.systemId,
		manifest.systems.length,
		takenBy("system", manifest.systems),
	);
	const systems = manifest.systems.map(({ id, name }, index) => {
		const standIn = systemStandIn(index + 1);
		const sentId = keeper.text("name", id, standIn, "system.id", standIn);
		systemIds.set(id, sentId);
		return {
			id: sentId,
			name: keeper.text("name", name, standIns.systemName(index + 1), "system.name", standIn),
		};
	});
	const subsystemIds = new Map<string, string>();
	const subsystemStandIn = standInsOf(
		standIns.subsystemId,
		manifest.subsystems.length,
		takenBy("subsystem", manifest.subsystems),
	);
	const subsystems = manifest.subsystems.map(({ id, name, systemId }, index) => {
		const standIn = subsystemStandIn(index + 1);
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

	const { ownership, patternSearch } = manifest;
	const ids = evidenceIdsOf(evidence, pinned, fileIds);
	const findings = projectRecords(
		evidence,
		(record) => projectEvidence(record, { comparison, fileIds, ids }, keeper),
		keeper,
		["evidence", "finding"],
	);
	const scope: BehaviorScope = {
		comparisonId: comparison.id,
		sentIds: { system: systemIds, subsystem: subsystemIds, file: sent },
		evidenceIds: ids.sent,
		sentEvidence: new Set(findings.map(({ id }) => id)),
	};
	const groups = await Promise.all(
		patterns.map((pattern, place) => projectGroup(pattern, place, { comparison, files }, fileIds)),
	);
	return {
		// With an empty text in place of a withheld one, it would read as undocumented.
		behaviorChanges: projectRecords(
			behaviorChanges,
			(change) => projectBehavior(change, scope, keeper),
			keeper,
			["behaviorChange", "behavior"],
		),
		evidence: findings,
		patterns: projectRecords(groups, (group) => group, keeper, ["pattern", "pattern"]),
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
			evidenceIds: findings.map(({ id }) => id),
			...(patternSearch && { patternSearch }),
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
	content: SnapshotContent,
	pinned: Comparison,
	policy: DataPolicy,
	fileIds: SentIds,
): Promise<ProjectedSnapshot | { failed: Unsendable }> {
	try {
		return await buildSnapshot(content, pinned, policy, fileIds);
	} catch (error) {
		if (error instanceof RefusalError) {
			return { failed: error.reason };
		}
		throw error;
	}
}

/** What an event is sent on: the review here, and what of it the service has. */
export interface EventScope {
	local: SnapshotContent;
	sent: SnapshotContent;
	fileIds: SentIds;
	evidenceIds: SentIds;
}

/** The digest of the behavior around a file, or nothing when the snapshot doesn't list it. */
async function behaviorDigestAt(
	content: SnapshotContent,
	fileId: string,
): Promise<string | undefined> {
	const { files, unchangedFiles } = content.manifest;
	const file = [files, unchangedFiles]
		.flatMap((list) => list.find((it) => it.fileId === fileId) ?? [])
		.at(0);
	return file && behaviorDigest(behaviorAround(content, file));
}

/**
 * A mark's digest on the service, where a reader finds only what was sent. It says there what the
 * mark's own says here: that the behavior is the one the reviewer saw, or that it isn't.
 */
async function sentContextDigest(
	{ fileId, contextDigest }: { fileId: string; contextDigest: string },
	{ local, sent, fileIds }: EventScope,
): Promise<string> {
	return contextDigest === (await behaviorDigestAt(local, fileId))
		? ((await behaviorDigestAt(sent, fileIds.sent.get(fileId) ?? "")) ?? OUTDATED_DIGEST)
		: OUTDATED_DIGEST;
}

/**
 * A mark's digest here, for one that was made on the service: this machine's own when the mark is on
 * the behavior that is sent now. Any other one reads as outdated.
 *
 * @param scope Nothing when the snapshot can't be sent, so no digest is one of it.
 */
export async function localContextDigest(
	{ fileId, contextDigest }: { fileId: string; contextDigest: string },
	scope: EventScope | undefined,
): Promise<string> {
	return scope !== undefined &&
		contextDigest === (await behaviorDigestAt(scope.sent, scope.fileIds.sent.get(fileId) ?? ""))
		? ((await behaviorDigestAt(scope.local, fileId)) ?? OUTDATED_DIGEST)
		: OUTDATED_DIGEST;
}

type FindingAction = Extract<ReviewAction, { evidenceId: string }>;
type GroupMark = Extract<ReviewAction, { kind: "mark-group" }>;

/** The ID the service has a finding under, or nothing for one that stays here. */
function sentFindingOf({ evidenceId }: FindingAction, scope: EventScope): string | undefined {
	const id = scope.evidenceIds.sent.get(evidenceId);
	return id !== undefined && scope.sent.manifest.evidenceIds.includes(id) ? id : undefined;
}

async function projectAction(
	action: Exclude<ReviewAction, FindingAction | GroupMark>,
	scope: EventScope,
): Promise<ReviewAction> {
	const fileIdOf = (fileId: string) => valueIn(scope.fileIds.sent, fileId, "file-not-in-snapshot");
	switch (action.kind) {
		case "mark-file":
			return {
				kind: action.kind,
				fileId: fileIdOf(action.fileId),
				contextDigest: await sentContextDigest(action, scope),
			};
		case "unmark-file":
			return { kind: action.kind, fileId: fileIdOf(action.fileId) };
		case "undo-group":
			// A batch goes by its operation, which is the same on both sides.
			return { kind: action.kind, batchId: plain(action.batchId) };
		case "add-comment":
			return {
				kind: action.kind,
				commentId: plain(action.commentId),
				anchor: projectAnchor(
					action.anchor,
					scope.sent.manifest.comparison.id,
					fileIdOf(action.anchor.fileId),
				),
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
	| { restricted: TextProblem | "finding-not-synced" | "group-not-in-snapshot" }
	| { failed: Unsendable };

/** An event as a request to the service, which sets who did it and when. */
export async function projectEvent(
	{ operationId, action }: ReviewEvent,
	scope: EventScope,
): Promise<ProjectedEvent> {
	const problem = "body" in action ? reviewerTextProblem(action.body) : undefined;
	if (problem !== undefined) {
		return { restricted: problem };
	}
	try {
		let sent: ReviewAction;
		if ("evidenceId" in action) {
			const evidenceId = sentFindingOf(action, scope);
			if (evidenceId === undefined) {
				return { restricted: "finding-not-synced" };
			}
			sent = { kind: action.kind, evidenceId };
		} else if (action.kind === "mark-group") {
			const group = sentGroupOf(action, scope.local.patterns, scope.sent.patterns);
			if (group === undefined) {
				return { restricted: "group-not-in-snapshot" };
			}
			sent = { kind: action.kind, ...group };
		} else {
			sent = await projectAction(action, scope);
		}
		return {
			request: {
				operationId: plain(operationId),
				snapshotId: scope.sent.manifest.snapshotId,
				action: sent,
			},
		};
	} catch (error) {
		if (error instanceof RefusalError) {
			return { failed: error.reason };
		}
		throw error;
	}
}
