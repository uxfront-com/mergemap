/** Why Git access failed, for a caller that handles one cause apart from the rest. */
export type GitErrorCode =
	| "git-missing"
	| "git-too-old"
	| "not-a-repository"
	| "unknown-revision"
	| "no-common-history"
	| "shallow-history"
	| "unsupported-path"
	| "timed-out"
	| "failed";

/** A repository that can't be read, or a comparison that can't be pinned. */
export class GitError extends Error {
	override readonly name = "GitError";

	constructor(
		readonly code: GitErrorCode,
		message: string,
	) {
		super(message);
	}
}
