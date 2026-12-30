import analyzerMessage from "../schemas/analyzer-message.schema.json" with { type: "json" };
import anchor from "../schemas/anchor.schema.json" with { type: "json" };
import apiError from "../schemas/api-error.schema.json" with { type: "json" };
import behaviorChange from "../schemas/behavior-change.schema.json" with { type: "json" };
import checkRun from "../schemas/check-run.schema.json" with { type: "json" };
import codespace from "../schemas/codespace.schema.json" with { type: "json" };
import commit from "../schemas/commit.schema.json" with { type: "json" };
import common from "../schemas/common.schema.json" with { type: "json" };
import comparison from "../schemas/comparison.schema.json" with { type: "json" };
import coverage from "../schemas/coverage.schema.json" with { type: "json" };
import fileChange from "../schemas/file-change.schema.json" with { type: "json" };
import filePatch from "../schemas/file-patch.schema.json" with { type: "json" };
import pattern from "../schemas/pattern.schema.json" with { type: "json" };
import pullRequest from "../schemas/pull-request.schema.json" with { type: "json" };
import reviewEventRequest from "../schemas/review-event-request.schema.json" with { type: "json" };
import reviewEvent from "../schemas/review-event.schema.json" with { type: "json" };
import reviewMark from "../schemas/review-mark.schema.json" with { type: "json" };
import reviewPath from "../schemas/review-path.schema.json" with { type: "json" };
import snapshotManifest from "../schemas/snapshot-manifest.schema.json" with { type: "json" };

/** Every schema file of the contract. Each one's `$id` is its file name. */
export const schemas = [
	analyzerMessage,
	anchor,
	apiError,
	behaviorChange,
	checkRun,
	codespace,
	commit,
	common,
	comparison,
	coverage,
	fileChange,
	filePatch,
	pattern,
	pullRequest,
	reviewEvent,
	reviewEventRequest,
	reviewMark,
	reviewPath,
	snapshotManifest,
];

/** Where each record's schema is, as a `$ref` from any schema file. */
export const references = {
	"analyzer-message": "analyzer-message.schema.json",
	anchor: "anchor.schema.json",
	"api-error": "api-error.schema.json",
	"behavior-change": "behavior-change.schema.json",
	"check-run": "check-run.schema.json",
	codespace: "codespace.schema.json",
	commit: "commit.schema.json",
	comparison: "comparison.schema.json",
	coverage: "coverage.schema.json",
	evidence: "common.schema.json#/$defs/Evidence",
	"file-change": "file-change.schema.json",
	"file-patch": "file-patch.schema.json",
	pattern: "pattern.schema.json",
	"pull-request": "pull-request.schema.json",
	"review-event": "review-event.schema.json",
	"review-event-request": "review-event-request.schema.json",
	"review-mark": "review-mark.schema.json",
	"review-path": "review-path.schema.json",
	"snapshot-manifest": "snapshot-manifest.schema.json",
};
