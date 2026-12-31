import { temporaryFolder } from "@mergemap/git/test-support";
import { openStore } from "@mergemap/sqlite";
import type { LocalStore } from "@mergemap/sqlite";
import { onTestFinished } from "vitest";

import { locationIn } from "./test-support";

/** A store on disk, removed when the test ends. */
export async function temporaryStore(directory = temporaryFolder()): Promise<LocalStore> {
	const store = await openStore(locationIn(directory));
	onTestFinished(() => store.close());
	return store;
}
