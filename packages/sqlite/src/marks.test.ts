import { markStoreCases } from "@mergemap/review/mark-store-cases";
import { afterEach, beforeEach, describe } from "vitest";

import { openStore } from "./store";
import type { LocalStore } from "./store";
import { locationIn, temporaryFolder } from "./test-support";

let folder: ReturnType<typeof temporaryFolder>;
let store: LocalStore;

beforeEach(async () => {
	folder = temporaryFolder();
	store = await openStore(locationIn(folder.directory));
});
afterEach(async () => {
	await store.close();
	folder.remove();
});

describe("shared mark cases", () => {
	markStoreCases(async () => ({
		store: store.marks,
		reviewId: "rev_1",
		reviewerId: "user_1",
		otherId: "user_2",
	}));
});
