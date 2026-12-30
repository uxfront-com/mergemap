export { checkAnchor, resolveAnchor } from "./anchors";
export { compareRevisions, ReviewInputError } from "./comparison";
export type { Inventory } from "./comparison";
export { behaviorDigest, contextDigest, patchDigest, splitLines } from "./digest";
export { applyBatch, isActive, isComplete, markFile, undoBatch, unmarkFile } from "./marks";
export type { BatchRequest, BatchResult, MarkRequest } from "./marks";
export { memoryMarkStore } from "./memory";
export { changedLinesOf, filePatch, isOnOtherRevision, locate } from "./patch";
export type { Location } from "./patch";
export { exceptionReasons, matchPatterns } from "./patterns";
export type { PatternRule, RuleEdit } from "./patterns";
export type {
	ChangedPath,
	ChangeProvider,
	MarkScope,
	MarkStore,
	MarkTransaction,
	SourceProvider,
} from "./ports";
export { traceOrder } from "./trace";
export type { Trace, TraceInput } from "./trace";
