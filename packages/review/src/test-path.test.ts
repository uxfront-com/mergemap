import { expect, test } from "vitest";

import { isTestPath } from "./test-path";

test.each([
	["src/execution/executor.test.ts", true],
	["src/feed.spec.tsx", true],
	["pkg/plan_test.go", true],
	["tools/test_plan.py", true],
	["tests/plan.ts", true],
	["src/__tests__/plan.js", true],
	["server/UserTests.java", true],
	["server/UserTest.kt", true],
	["server/UserTests.cs", true],
	["server/Latest.java", false],
	["src/UserTests.ts", false],
	["src/latest.ts", false],
	["src/testing.ts", false],
	["docs/specification.md", false],
	["src/contest/plan.ts", false],
	["Restricted file 3", false],
])("a test's path says so: %s, %s", (path, expected) => {
	expect(isTestPath(path)).toBe(expected);
});
