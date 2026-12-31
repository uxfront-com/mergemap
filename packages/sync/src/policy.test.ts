import { expect, test } from "vitest";

import { stricterPolicy } from "./policy";
import type { DataPolicy } from "./policy";

const [metadata, structured, selective, full] = [
	"metadata-only",
	"structured-evidence",
	"selective-source",
	"full-analysis",
] as const;

test.each<[workspace: DataPolicy, local: DataPolicy, applied: DataPolicy]>([
	[metadata, metadata, metadata],
	[metadata, structured, metadata],
	[metadata, selective, metadata],
	[metadata, full, metadata],
	[structured, metadata, metadata],
	[structured, structured, structured],
	[structured, selective, structured],
	[structured, full, structured],
	[selective, metadata, metadata],
	[selective, structured, structured],
	[selective, selective, selective],
	[selective, full, selective],
	[full, metadata, metadata],
	[full, structured, structured],
	[full, selective, selective],
	[full, full, full],
])("C2 a workspace with %s and a reviewer with %s share %s", (workspace, local, applied) => {
	expect(stricterPolicy(workspace, local)).toBe(applied);
});

test.each([
	["missing", undefined],
	["null", null],
	["misspelt", "full-analisys"],
	["in capitals", "Full-Analysis"],
	["not text", 3],
	["a list", ["full-analysis"]],
])("C2 a policy that is %s counts as the strictest, on each side", (_, policy) => {
	expect(stricterPolicy(policy, "full-analysis")).toBe("metadata-only");
	expect(stricterPolicy("full-analysis", policy)).toBe("metadata-only");
});
