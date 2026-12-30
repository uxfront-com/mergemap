import {
	CircleCheck,
	FileDiff,
	GitCommitHorizontal,
	Map,
	MessagesSquare,
	TriangleAlert,
} from "@lucide/vue";
import type { Evidence } from "@mergemap/contracts";
import type { Component } from "vue";

import type { Tab } from "../review/address";

/** How each tab shows. */
export const tabDisplay: Record<Tab, { label: string; icon: Component }> = {
	overview: { label: "Overview", icon: Map },
	"review-changes": { label: "Review changes", icon: FileDiff },
	findings: { label: "Findings", icon: TriangleAlert },
	checks: { label: "Checks", icon: CircleCheck },
	commits: { label: "Commits", icon: GitCommitHorizontal },
	activity: { label: "Activity", icon: MessagesSquare },
};

/** What narrows the list of Findings. An empty part takes them all. */
export interface FindingFilter {
	kind: "" | Evidence["kind"];
	status: "" | "open" | "resolved";
}
