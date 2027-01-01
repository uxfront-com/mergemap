// A file's version is the number of its migrations that have run, so a merged migration is never
// edited, removed or moved. A change to a table is a new migration at the end of its list.

/**
 * The tables of `log.sqlite`: the marks, and the actions that haven't been sent. Then each review's
 * events, the drafts of its comments, and its current snapshot. An event outlives its place in
 * `operations`, so a late repeat of its operation is still found. Then the comparisons each review
 * had, by `position` from the oldest to the latest. A log from before that table gets them from its
 * events, and from its current snapshots, which don't say their comparison. Then each event's
 * sequence on the service, and where to read on from there, by the service's own ID of the review.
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
	`CREATE TABLE comparisons (
		position INTEGER PRIMARY KEY,
		review_id TEXT NOT NULL,
		snapshot_id TEXT NOT NULL,
		comparison_id TEXT,
		base TEXT,
		head TEXT,
		UNIQUE (review_id, snapshot_id),
		UNIQUE (review_id, comparison_id)
	) STRICT;
	WITH done AS (
		SELECT review_id, sequence,
			CASE WHEN json_valid(record) THEN record ->> '$.snapshotId' END AS snapshot_id,
			CASE WHEN json_valid(record) THEN record ->> '$.comparisonId' END AS comparison_id
		FROM events
	), last AS (
		SELECT review_id, snapshot_id, comparison_id, max(sequence) AS sequence FROM done
		WHERE snapshot_id IS NOT NULL AND comparison_id IS NOT NULL
		GROUP BY review_id, comparison_id
	)
	INSERT OR IGNORE INTO comparisons (review_id, snapshot_id, comparison_id)
	SELECT last.review_id, last.snapshot_id, last.comparison_id FROM last
	LEFT JOIN reviews USING (review_id)
	ORDER BY last.snapshot_id IS reviews.snapshot_id, last.sequence;
	INSERT OR IGNORE INTO comparisons (review_id, snapshot_id)
	SELECT review_id, snapshot_id FROM reviews;`,
	`ALTER TABLE events ADD COLUMN service_sequence INTEGER;
	CREATE TABLE cursors (
		review_id TEXT NOT NULL,
		comparison_id TEXT NOT NULL,
		service_review_id TEXT NOT NULL,
		cursor INTEGER NOT NULL,
		PRIMARY KEY (review_id, comparison_id)
	) STRICT;`,
];

/**
 * The tables of `index.sqlite`: the cached snapshots, and the patches of each. Then each
 * snapshot's behavior changes, and its evidence. Then its groups of files with the same edit, with how
 * the search for them ended. A snapshot from before that has none, and doesn't say.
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
	"ALTER TABLE snapshots ADD COLUMN groups TEXT;",
];
