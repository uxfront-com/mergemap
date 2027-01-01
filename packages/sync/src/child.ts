import { openStore } from "@mergemap/sqlite";

import { connectSync, pinPullRequest } from "./service";
import { syncReview } from "./sync";
import { credentials, exampleManifest, LOCAL_REVIEW, locationIn, pull } from "./test-support";

/** Syncs the example's review from a store in a folder to a service at an address. */
export async function syncOnce(directory: string, origin: string): Promise<void> {
	const store = await openStore(locationIn(directory));
	const service = connectSync({ origin, credential: credentials.user_1 });
	await syncReview({
		service,
		pinned: await pinPullRequest(service, pull),
		localPolicy: "full-analysis",
		accountId: "user_1",
		review: {
			reviewId: LOCAL_REVIEW,
			manifest: await exampleManifest(),
			behaviorChanges: [],
			evidence: [],
			patterns: [],
		},
		pending: store.pending,
	});
	await store.close();
}
