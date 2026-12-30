import { beforeEach, expect, test } from "vitest";

import {
	CONTENT_LIMIT,
	PAIR_LIMIT,
	pairSameContent,
	pairSimilar,
	similarityCandidates,
} from "./renames";
import type { TreeFile, Unpaired } from "./renames";
import { changesIn, createRepository, lines, summary, useHome } from "./test-support";
import type { Entry } from "./test-support";

beforeEach(() => {
	useHome();
});

type Files = Record<string, string | Entry>;

async function changesOf(before: Files, after: Files): Promise<Array<string>> {
	const repository = createRepository();
	const base = repository.commit(before);
	const head = repository.commit(after, base);
	return summary(await changesIn(repository.folder, base, head));
}

test("pairs only certain renames: the same content, on one path of each side", async () => {
	expect(await changesOf({ old: "text\n" }, { new: "text\n" })).toEqual(["renamed old > new"]);
	const binary = { content: Buffer.from([0, 1]) };
	expect(await changesOf({ old: binary }, { new: { ...binary, mode: "100755" } })).toEqual([
		"renamed old > new",
	]);
	const submodule = { mode: "160000", id: "1".repeat(40) };
	expect(await changesOf({ old: submodule }, { new: submodule })).toEqual(["renamed old > new"]);

	const twice = ["added new", "removed one", "removed two"];
	expect(await changesOf({ one: "text\n", two: "text\n" }, { new: "text\n" })).toEqual(twice);
	expect(await changesOf({ old: "text\n" }, { one: "text\n", two: "text\n" })).toEqual([
		"added one",
		"added two",
		"removed old",
	]);
	expect(await changesOf({ old: "" }, { new: "" })).toEqual(["added new", "removed old"]);
	expect(
		await changesOf({ old: "target" }, { new: { mode: "120000", content: "target" } }),
	).toEqual(["added new", "removed old"]);
});

test("pairs only certain renames: at least half of the larger text, and no less", async () => {
	// Each line has 4 bytes, so 5 of 10 lines are exactly half.
	const shared = "s01\ns02\ns03\ns04\ns05\n";
	const before = `${shared}a01\na02\na03\na04\na05\n`;

	expect(await changesOf({ old: before }, { new: `${shared}b01\nb02\nb03\nb04\nb05\n` })).toEqual([
		"renamed old > new",
	]);
	expect(await changesOf({ old: before }, { new: `${shared}b01\nb02\nb03\nb04\nb005\n` })).toEqual([
		"added new",
		"removed old",
	]);
	// A line counts as often as both texts have it.
	expect(await changesOf({ old: "a\na\na\na\n" }, { new: "a\nb\nc\nd\n" })).toEqual([
		"added new",
		"removed old",
	]);
	expect(await changesOf({ old: "a\nb\nc\nd\n" }, { new: "a\na\na\na\n" })).toEqual([
		"added new",
		"removed old",
	]);
	expect(await changesOf({ old: "a\r\nb\r\n" }, { new: "a\nb\n" })).toEqual(["renamed old > new"]);
});

test("pairs only certain renames: no tie on either side", async () => {
	const text = lines("text", 10);
	const [first, second] = [`${text}first\n`, `${text}other\n`];

	expect(await changesOf({ old: text }, { one: first, two: second })).toEqual([
		"added one",
		"added two",
		"removed old",
	]);
	expect(await changesOf({ one: first, two: second }, { new: text })).toEqual([
		"added new",
		"removed one",
		"removed two",
	]);
	// The strictly better match wins, and the other file stays on its own.
	expect(await changesOf({ old: text }, { one: first, two: `${second}and more\n` })).toEqual([
		"added two",
		"renamed old > one",
	]);
});

test("pairs only certain renames: a pair has to be the best for both of its files", async () => {
	const text = lines("text", 10);

	// `far` is most like `near`, which is more like `old`, so `far` has no certain source.
	expect(
		await changesOf({ old: text, far: `${text}${lines("far", 6)}` }, { near: `${text}one\n` }),
	).toEqual(["removed far", "renamed old > near"]);
});

const binaryEndingIn = (end: number): Entry => ({
	content: Buffer.from(`${lines("a", 20)}\0${end}`),
});

test("a binary file with an edit is a removal and an addition", async () => {
	expect(await changesOf({ old: binaryEndingIn(1) }, { new: binaryEndingIn(2) })).toEqual([
		"added new",
		"removed old",
	]);
});

const file = (path: string, blob = path): TreeFile => ({ path, mode: "100644", blob });
const files = (side: string, count: number) =>
	Array.from({ length: count }, (_, index) => file(`${side}-${index}`));
const sizesOf = ({ removed, added }: Unpaired, size: number) =>
	new Map([...removed, ...added].map(({ blob }) => [blob, size]));
const none: Unpaired = { removed: [], added: [] };

test("the similarity search is off when a blob's size is unknown", () => {
	const unpaired = { removed: files("removed", 2), added: files("added", 2) };
	const sizes = sizesOf(unpaired, 10);

	expect(similarityCandidates(unpaired, [], sizes)).toEqual(unpaired);
	sizes.delete("added-1");
	expect(similarityCandidates(unpaired, [], sizes)).toEqual(none);
});

test("the similarity search is off past its number of pairs", () => {
	const side = Math.sqrt(PAIR_LIMIT);
	const most = { removed: files("removed", side), added: files("added", side) };
	const more = { ...most, added: files("added", side + 1) };

	expect(similarityCandidates(most, [], sizesOf(most, 10))).toEqual(most);
	expect(similarityCandidates(more, [], sizesOf(more, 10))).toEqual(none);
});

test("the similarity search is off past its content, each blob counted once", () => {
	const unpaired = { removed: [file("a"), file("b", "a")], added: [file("c")] };

	expect(similarityCandidates(unpaired, [], sizesOf(unpaired, CONTENT_LIMIT / 2))).toEqual(
		unpaired,
	);
	expect(similarityCandidates(unpaired, [], sizesOf(unpaired, CONTENT_LIMIT / 2 + 1))).toEqual(
		none,
	);
});

test("a file too different in size from the rest doesn't count towards the limits", () => {
	const unpaired = { removed: [file("a")], added: [file("b"), file("image")] };
	const sizes = new Map([
		["a", 10],
		["b", 44],
		["image", CONTENT_LIMIT * 2],
	]);

	expect(similarityCandidates(unpaired, [], sizes)).toEqual({
		removed: [file("a")],
		added: [file("b")],
	});
	expect(similarityCandidates(unpaired, [], new Map([...sizes, ["b", 45]]))).toEqual(none);
});

test("a file that step 1 paired, a link and an empty file aren't compared by text", () => {
	const empty = file("empty", "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
	const unpaired = {
		removed: [file("a", "same"), file("b"), empty],
		added: [file("c", "same"), file("d"), { ...file("link"), mode: "120000" }],
	};
	const renames = pairSameContent(unpaired);

	expect(renames).toEqual([{ removed: file("a", "same"), added: file("c", "same") }]);
	expect(similarityCandidates(unpaired, renames, sizesOf(unpaired, 10))).toEqual({
		removed: [file("b")],
		added: [file("d")],
	});
});

test("pairs a thousand edited files with a thousand in a few seconds", () => {
	const count = 1000;
	const candidates = { removed: files("removed", count), added: files("added", count) };
	const common = lines("common", 250);
	const texts = new Map<string, string>();
	for (let index = 0; index < count; index += 1) {
		const text = common + lines(`file ${index}`, 250);
		texts.set(`removed-${index}`, text);
		texts.set(`added-${index}`, `${text}edited\n`);
	}

	const renames = pairSimilar(candidates, texts);

	expect(renames).toHaveLength(count);
	expect(renames.every(({ removed, added }) => removed.path.slice(8) === added.path.slice(6))).toBe(
		true,
	);
});
