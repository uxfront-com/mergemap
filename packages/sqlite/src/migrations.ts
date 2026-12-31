// A file's version is the number of its migrations that have run, so a merged migration is never
// edited, removed or moved. A change to a table is a new migration at the end of its list.

/**
 * The tables of `log.sqlite`: the marks, and the actions that haven't been sent. Then each review's
 * events, the drafts of its comments, and its current snapshot. An event outlives its place in
 * `operations`, so a late repeat of its operation is still found.
 */
export const logMigrations = [
	`CREATE TABLE marks (
		position INTEGER PRIMARY KEY,
		review_id TEXT NOT NULL,
		reviewer_id TEXT NOT NULL,
		comparison_id TEXT NOT NULL,
		file_id TEXT NOT NULL,
		record TEXT NOT NULL,
		UNIQUE (review_id, reviewer_id, comparison_id, file_id)
	) STRICT;
	CREATE TABLE operations (
		sequence INTEGER PRIMARY KEY AUTOINCREMENT,
		actor_id TEXT NOT NULL,
		operation_id TEXT NOT NULL,
		marks TEXT NOT NULL,
		UNIQUE (actor_id, operation_id)
	) STRICT;`,
	`CREATE TABLE events (
		review_id TEXT NOT NULL,
		sequence INTEGER NOT NULL,
		actor_id TEXT NOT NULL,
		operation_id TEXT NOT NULL,
		record TEXT NOT NULL,
		PRIMARY KEY (review_id, sequence),
		UNIQUE (actor_id, operation_id)
	) STRICT;
	CREATE TABLE drafts (
		position INTEGER PRIMARY KEY,
		review_id TEXT NOT NULL,
		reviewer_id TEXT NOT NULL,
		comparison_id TEXT NOT NULL,
		place TEXT NOT NULL,
		record TEXT NOT NULL,
		UNIQUE (review_id, reviewer_id, comparison_id, place)
	) STRICT;
	CREATE TABLE reviews (
		review_id TEXT PRIMARY KEY,
		snapshot_id TEXT NOT NULL
	) STRICT;`,
];

/**
 * The tables of `index.sqlite`: the cached snapshots, and the patches of each. Then each
 * snapshot's behavior changes, and its evidence.
 */
export const indexMigrations = [
	`CREATE TABLE snapshots (
		sequence INTEGER PRIMARY KEY AUTOINCREMENT,
		snapshot_id TEXT NOT NULL UNIQUE,
		comparison_id TEXT NOT NULL,
		manifest TEXT NOT NULL
	) STRICT;
	CREATE INDEX snapshots_by_comparison ON snapshots (comparison_id, sequence);
	CREATE TABLE patches (
		snapshot_id TEXT NOT NULL,
		file_id TEXT NOT NULL,
		text TEXT NOT NULL,
		PRIMARY KEY (snapshot_id, file_id)
	) STRICT;`,
	"ALTER TABLE snapshots ADD COLUMN behavior TEXT NOT NULL DEFAULT '[]';",
	"ALTER TABLE snapshots ADD COLUMN evidence TEXT NOT NULL DEFAULT '[]';",
];
