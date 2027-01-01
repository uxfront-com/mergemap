const inTestFolder = /(?:^|\/)(?:tests?|specs?|__tests__|e2e)\//i;
const named = /(?:^|\/)test_[^/]+$|[._-](?:test|spec)\.[^/.]+$/i;
/** `UserTests.java`. The capital tells it from `Latest.java`. */
const namedInCapitals = /Tests?\.(?:java|kt|cs)$/;

/** Whether a path is a test's, which only its name says: the contract has no field for it. */
export const isTestPath = (path: string): boolean =>
	[inTestFolder, named, namedInCapitals].some((rule) => rule.test(path));
