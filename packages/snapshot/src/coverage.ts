import type { Capabilities, Capability, Coverage } from "@mergemap/contracts";

import type { Side } from "./messages";

/** What each side's analysis reached, for one file or root. */
export type SideCapabilities = Partial<Record<Side, Capabilities>>;

const uncovered: Capability = {
	status: "unavailable",
	reason: "The analysis didn't cover this file.",
};

/** For a file the engine says nothing about: Git knows it, and no more is known. */
export const uncoveredFile: Capabilities = {
	repository: { status: "available" },
	syntax: uncovered,
	semantics: uncovered,
	framework: uncovered,
	verification: uncovered,
};

const reasonOf = (capability: Capability): string | undefined =>
	capability.status === "available" ? undefined : capability.reason;

/** One capability from the two sides'. A reason that only one side gives names that side. */
function combine(old: Capability, new_: Capability): Capability {
	const [oldReason, newReason] = [reasonOf(old), reasonOf(new_)];
	if (oldReason === undefined && newReason === undefined) {
		return { status: "available" };
	}
	const reason =
		oldReason !== undefined && oldReason === newReason
			? oldReason
			: [oldReason && `Base: ${oldReason}`, newReason && `Head: ${newReason}`]
					.filter(Boolean)
					.join(" ");
	const isUnavailable = old.status === "unavailable" && new_.status === "unavailable";
	return { status: isUnavailable ? "unavailable" : "partial", reason };
}

/** The one record of a file or root. A side that isn't there plays no part. */
export function combineCoverage(scope: Coverage["scope"], sides: SideCapabilities): Coverage {
	const { old, new: new_ } = sides;
	if (old === undefined || new_ === undefined) {
		return { scope, capabilities: old ?? new_ ?? uncoveredFile };
	}
	return {
		scope,
		capabilities: {
			repository: combine(old.repository, new_.repository),
			syntax: combine(old.syntax, new_.syntax),
			semantics: combine(old.semantics, new_.semantics),
			framework: combine(old.framework, new_.framework),
			verification: combine(old.verification, new_.verification),
		},
	};
}
