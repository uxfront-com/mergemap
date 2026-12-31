/** What may leave the machine, from the strictest policy to the widest. */
const policies = [
	"metadata-only",
	"structured-evidence",
	"selective-source",
	"full-analysis",
] as const;

export type DataPolicy = (typeof policies)[number];

const known: ReadonlyArray<unknown> = policies;

/** A policy's place in the list. Anything that isn't a policy counts as the strictest. */
const widthOf = (policy: unknown): number => Math.max(0, known.indexOf(policy));

/**
 * The stricter of the workspace's policy and the reviewer's own. Either can come from outside, so
 * one that is missing or unknown counts as `metadata-only`.
 */
export const stricterPolicy = (workspace: unknown, local: unknown): DataPolicy =>
	policies[Math.min(widthOf(workspace), widthOf(local))] ?? "metadata-only";
