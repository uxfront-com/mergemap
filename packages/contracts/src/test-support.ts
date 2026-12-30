import analyzerMessage from "../examples/analyzer-message.json" with { type: "json" };
import anchor from "../examples/anchor.json" with { type: "json" };
import apiError from "../examples/api-error.json" with { type: "json" };
import behaviorChangeRemoved from "../examples/behavior-change-removed.json" with { type: "json" };
import behaviorChange from "../examples/behavior-change.json" with { type: "json" };
import checkRun from "../examples/check-run.json" with { type: "json" };
import codespace from "../examples/codespace.json" with { type: "json" };
import commit from "../examples/commit.json" with { type: "json" };
import comparison from "../examples/comparison.json" with { type: "json" };
import coverage from "../examples/coverage.json" with { type: "json" };
import fileChange from "../examples/file-change.json" with { type: "json" };
import filePatchUnavailable from "../examples/file-patch-unavailable.json" with { type: "json" };
import filePatch from "../examples/file-patch.json" with { type: "json" };
import pattern from "../examples/pattern.json" with { type: "json" };
import pullRequest from "../examples/pull-request.json" with { type: "json" };
import reviewEventRequest from "../examples/review-event-request.json" with { type: "json" };
import reviewEvent from "../examples/review-event.json" with { type: "json" };
import reviewMark from "../examples/review-mark.json" with { type: "json" };
import reviewPath from "../examples/review-path.json" with { type: "json" };
import snapshotManifest from "../examples/snapshot-manifest.json" with { type: "json" };

/** The example document of each of the contract's 18 records. */
export const examples = {
	"analyzer-message": analyzerMessage,
	anchor,
	"api-error": apiError,
	"behavior-change": behaviorChange,
	"check-run": checkRun,
	codespace,
	commit,
	comparison,
	coverage,
	"file-change": fileChange,
	"file-patch": filePatch,
	pattern,
	"pull-request": pullRequest,
	"review-event": reviewEvent,
	"review-event-request": reviewEventRequest,
	"review-mark": reviewMark,
	"review-path": reviewPath,
	"snapshot-manifest": snapshotManifest,
};

/** A second behavior change: one whose section the head removes. */
export const removedSection = behaviorChangeRemoved;

/** A second file patch: one whose text isn't there. */
export const unavailablePatch = filePatchUnavailable;

/** Any JSON value. */
export type Json = null | boolean | number | string | Array<Json> | { [key: string]: Json };

/** An object or an array, read by key: an array answers to its indexes as strings. */
type Keyed = { [key: string]: Json };

const isKeyed = (value: unknown): value is Keyed => typeof value === "object" && value !== null;

/** A copy of a document, edited at a path like `stops.0.anchor`. */
function change<T>(document: T, path: string, edit: (parent: Keyed, key: string) => void): T {
	const copy = structuredClone(document);
	const keys = path.split(".");
	const key = keys.pop() ?? "";
	const parent = keys.reduce<unknown>(
		(value, step) => (isKeyed(value) ? value[step] : undefined),
		copy,
	);
	if (!isKeyed(parent) || !(key in parent)) {
		throw new Error(`The document has nothing at ${path}.`);
	}
	edit(parent, key);
	return copy;
}

/** A copy of a document with the value at a path left out. */
export const without = <T>(document: T, path: string): T =>
	change(document, path, (parent, key) => delete parent[key]);

/** A copy of a document with the value at a path replaced. */
export const withValue = <T>(document: T, path: string, value: Json): T =>
	change(document, path, (parent, key) => {
		parent[key] = value;
	});
