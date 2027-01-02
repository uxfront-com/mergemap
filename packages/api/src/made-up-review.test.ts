import { expect, test } from "vitest";

import { blobs, madeUpReview } from "./made-up-review";

test("earlier: a made-up review whose text a test changes leaves the next one as it was", async () => {
	const [changed, before] = [await madeUpReview(), await madeUpReview()];
	const text = before.texts[blobs.changedNew];
	changed.texts[blobs.changedNew] = "another text\n";
	expect(before.texts[blobs.changedNew]).toBe(text);
	expect((await madeUpReview()).texts[blobs.changedNew]).toBe(text);
});
