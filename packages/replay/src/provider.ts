import { InvalidDocumentError, readSnapshotManifest, validate } from "@mergemap/contracts";
import type {
	BehaviorChange,
	Evidence,
	FileChange,
	Pattern,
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
		.map(([, text]) =>
			readText(text, (document) => {
				const result = validate(record, document);
				if (!result.ok) {
					throw new InvalidDocumentError(record, result.issues);
				}
				return result.value;
			}),
		);
}

type Identity = Pick<FileChange, "fileId" | "ownerIds">;

/** Which file each path is, at the comparison's two revisions. */
function identitiesOf({ comparison, files, unchangedFiles }: SnapshotManifest) {
	const base = new Map<string, Identity>();
	const head = new Map<string, Identity>();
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
	return new Map([
		[comparison.base, base],
		[comparison.head, head],
	]);
}

/** The text of each blob the fixture has a file for, by blob ID. */
function textsOf(files: Record<string, string>, manifest: SnapshotManifest): Map<string, string> {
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
	const review = {
		manifest,
		evidence: documentsOf(files, "evidence"),
		behaviorChanges: documentsOf(files, "behavior-change"),
		patterns: documentsOf(files, "pattern"),
		paths: documentsOf(files, "review-path"),
		marks: documentsOf(files, "review-mark"),
	};
	const identities = identitiesOf(manifest);
	const texts = textsOf(files, manifest);
	const store = memoryMarkStore(review.marks);
	return {
		review,
		changes: async ({ base, head }) => {
			const recorded = manifest.comparison;
			if (base !== recorded.base || head !== recorded.head) {
				throw new Error(
					`This fixture records ${recorded.id}, and has no comparison of ${base} and ${head}.`,
				);
			}
			return manifest.files.map(({ fileId: _, ownerIds: __, ...change }) => change);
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
