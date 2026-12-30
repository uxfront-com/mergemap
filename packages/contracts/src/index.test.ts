import { expect, test } from "vitest";

import { version } from "./index";

test("version is zero", () => {
	expect(version).toBe(0);
});
