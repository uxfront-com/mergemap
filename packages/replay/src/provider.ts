import { InvalidDocumentError, readSnapshotManifest, validate } from "@mergemap/contracts";
import type {
	BehaviorChange,
	CheckRun,
	Commit,
	Evidence,
	FileChange,
	Pattern,
	PullRequest,
	RecordName,
	Records,
	ReviewMark,
	ReviewPath,
	SnapshotManifest,
} from "@mergemap/contracts";
import { memoryMarkStore } from "@mergemap/review";
import type { ChangeProvider, MarkStore, SourceProvider } from "@mergemap/review";

/** A recorded review, served as a live one is: through the interfaces the review logic reads. */
export interface FixtureProvider extends ChangeProvider, SourceProvider, MarkStore {
	/** The recorded documents, each accepted by the contract. */
	readonly review: {
		manifest: SnapshotManifest;
		evidence: Array<Evidence>;
		behaviorChanges: Array<BehaviorChange>;
		patterns: Array<Pattern>;
		paths: Array<ReviewPath>;
		/** The marks as recorded. `transaction` reads and writes the live ones. */
		marks: Array<ReviewMark>;
		pullRequest: PullRequest | undefined;
		/** From the first to the last, or null when only the combined patch is recorded. */
		commits: Array<Commit> | null;
		/** The manifest of each commit's own comparison. */
		commitManifests: Array<SnapshotManifest>;
		checks: Array<CheckRun>;
	};
}

/** Reads a file's text as a document. One that isn't JSON is read as nothing, which no record accepts. */
function readText<T>(text: string, read: (document: unknown) => T): T {
	let document: unknown;
	try {
		document = JSON.parse(text);
	} catch {
		document = undefined;
	}
	return read(document);
}

/** Every document of one record, which is each file in the folder with the record's name. */
function documentsOf<N extends RecordName>(
	files: Record<string, string>,
	record: N,
): Array<Records[N]> {
	return Object.entries(files)
		.filter(([path]) => path.startsWith(`${record}/`))
		.map(([, text]) => readText(text, (document) => accepted(record, document)));
}

/** A document its record accepts. */
function accepted<N extends RecordName>(record: N, document: unknown): Records[N] {
	const result = validate(record, document);
	if (!result.ok) {
		throw new InvalidDocumentError(record, result.issues);
	}
	return result.value;
}

type Identity = Pick<FileChange, "fileId" | "ownerIds">;

/** Which file each path is, at the two revisions of each comparison. */
function identitiesOf(manifests: Array<SnapshotManifest>) {
	const revisions = new Map<string, Map<string, Identity>>();
	for (const manifest of manifests) {
		const { base, head } = manifest.comparison;
		for (const revision of [base, head]) {
			revisions.set(revision, revisions.get(revision) ?? new Map());
		}
		addIdentities(manifest, revisions.get(base), revisions.get(head));
	}
	return revisions;
}

function addIdentities(
	{ files, unchangedFiles }: SnapshotManifest,
	base = new Map<string, Identity>(),
	head = new Map<string, Identity>(),
): void {
	for (const { path, fileId, ownerIds } of unchangedFiles) {
		base.set(path, { fileId, ownerIds });
		head.set(path, { fileId, ownerIds });
	}
	for (const { oldPath, newPath, fileId, ownerIds } of files) {
		if (oldPath !== null) {
			base.set(oldPath, { fileId, ownerIds });
		}
		if (newPath !== null) {
			head.set(newPath, { fileId, ownerIds });
		}
	}
}

/** The text of each blob the fixture has a file for, by blob ID. */
function textsOf(
	files: Record<string, string>,
	manifest: SnapshotManifest,
	commitManifests: Array<SnapshotManifest>,
): Map<string, string> {
	const texts = new Map<string, string>();
	const add = (blob: string | null, path: string): void => {
		const text = files[path];
		if (blob !== null && text !== undefined) {
			texts.set(blob, text);
		}
	};
	for (const { oldBlob, oldPath, newBlob, newPath } of manifest.files) {
		add(oldBlob, `source/base/${oldPath}`);
		add(newBlob, `source/head/${newPath}`);
	}
	for (const { blob, path } of manifest.unchangedFiles) {
		add(blob, `source/head/${path}`);
	}
	// Only a text that neither side of the whole pull request has is recorded with its commit.
	for (const { comparison, files: changed } of commitManifests) {
		for (const { newBlob, newPath } of changed) {
			add(newBlob, `source/commit/${comparison.id}/${newPath}`);
		}
	}
	return texts;
}

/**
 * Serves a recorded review from its files, by their paths in the fixture's folder. Each call has
 * marks of its own.
 *
 * @throws IncompatibleSchemaVersionError for a snapshot from another major version.
 * @throws InvalidDocumentError for any other document the contract refuses.
 */
export function fixtureProvider(files: Record<string, string>): FixtureProvider {
	const manifest = readText(files["snapshot-manifest.json"] ?? "", readSnapshotManifest);
	// The order commits were made in. An object's keys keep the order of the files' names.
	const commits = documentsOf(files, "commit").sort((a, b) =>
		a.committedAt < b.committedAt ? -1 : 1,
	);
	const pullRequest = files["pull-request.json"];
	const commitManifests = documentsOf(files, "snapshot-manifest");
	const manifests = [manifest, ...commitManifests];
	const review = {
		manifest,
		evidence: documentsOf(files, "evidence"),
		behaviorChanges: documentsOf(files, "behavior-change"),
		patterns: documentsOf(files, "pattern"),
		paths: documentsOf(files, "review-path"),
		marks: documentsOf(files, "review-mark"),
		pullRequest:
			pullRequest === undefined
				? undefined
				: readText(pullRequest, (document) => accepted("pull-request", document)),
		commits: commits.length === 0 ? null : commits,
		commitManifests,
		checks: documentsOf(files, "check-run"),
	};
	const identities = identitiesOf(manifests);
	const texts = textsOf(files, manifest, commitManifests);
	const store = memoryMarkStore(review.marks);
	return {
		review,
		changes: async ({ base, head }) => {
			const recorded = manifests.find(
				({ comparison }) => base === comparison.base && head === comparison.head,
			);
			if (recorded === undefined) {
				throw new Error(
					`This fixture records ${manifest.comparison.id}, and has no comparison of ${base} and ${head}.`,
				);
			}
			return recorded.files.map(({ fileId: _, ownerIds: __, ...change }) => change);
		},
		identify: async (revision, path) => {
			const identity = identities.get(revision)?.get(path);
			if (identity === undefined) {
				throw new Error(`This fixture has no file ${path} at revision ${revision}.`);
			}
			return identity;
		},
		text: async (blob) => texts.get(blob),
		transaction: (scope, work) => store.transaction(scope, work),
	};
}
