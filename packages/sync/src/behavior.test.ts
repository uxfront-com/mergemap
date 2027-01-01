import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readSnapshotManifest, validate } from "@mergemap/contracts";
import type { BehaviorChange, Evidence, SnapshotManifest } from "@mergemap/contracts";
import { behaviorAround, behaviorDigest } from "@mergemap/review";
import { behaviorChangeIdOf } from "@mergemap/snapshot";
import { describe, expect, test } from "vitest";

import { fileIdsOf, MAX_ARTIFACT_BYTES, projectSnapshot } from "./project";
import type { SnapshotContent } from "./project";
import { holdsSource } from "./prose";
import { temporaryStore } from "./store-support";
import {
	act,
	behaviorOn,
	exampleManifest,
	findingOn,
	standIn,
	summaryOf,
	syncTo,
} from "./test-support";
import { textProblem } from "./text";

const FIXTURES = join(import.meta.dirname, "../../../fixtures");

/** Every description in the fixtures. */
const described = globSync("**/behavior-change/*.json", { cwd: FIXTURES }).map(
	(path): BehaviorChange => {
		const read = validate(
			"behavior-change",
			JSON.parse(readFileSync(join(FIXTURES, path), "utf8")),
		);
		if (!read.ok) {
			throw new Error(`${path} is no behavior change.`);
		}
		return read.value;
	},
);

/** A recorded review, with the changes that its base and head describe themselves. */
function recorded(name: string): SnapshotContent {
	const manifest = readSnapshotManifest(
		JSON.parse(readFileSync(join(FIXTURES, name, "snapshot-manifest.json"), "utf8")),
	);
	const ids = new Set([
		...manifest.systems.map(({ id }) => id),
		...manifest.subsystems.map(({ id }) => id),
		...manifest.files.map(({ fileId }) => fileId),
	]);
	const behaviorChanges = described
		.filter(({ entity }) => ids.has(entity.id))
		.map((change) => ({ ...change, origin: "authored" as const, evidenceIds: [], anchors: [] }));
	return {
		manifest: { ...manifest, evidenceIds: [] },
		behaviorChanges,
		evidence: [],
		patterns: [],
	};
}

const projectionOf = async (
	manifest: SnapshotManifest,
	behaviorChanges: Array<BehaviorChange>,
	policy: "metadata-only" | "structured-evidence" = "structured-evidence",
	evidence: Array<Evidence> = [],
) => {
	const projected = await projectSnapshot(
		{ manifest, behaviorChanges, evidence, patterns: [] },
		manifest.comparison,
		policy,
		fileIdsOf(manifest, manifest.comparison),
	);
	if ("failed" in projected) {
		throw new Error(projected.failed);
	}
	return projected;
};

/** The behavior changes on the withheld list, each with its reason. */
const withheldOf = ({ withheld }: Awaited<ReturnType<typeof projectionOf>>) =>
	withheld
		.filter(({ field }) => field === "behaviorChange")
		.map(({ id, reason }) => `${id} ${reason}`);

test("C15: the changes read back are the local ones, apart from the listed ones", async () => {
	const hosted = await standIn();
	const store = await temporaryStore();
	const manifest = await exampleManifest();
	const [system] = manifest.systems;
	const [subsystem] = manifest.subsystems;
	const changes = [
		behaviorOn(manifest, { entity: { kind: "system", id: system?.id ?? "" }, baseText: null }),
		behaviorOn(manifest, {
			entity: { kind: "subsystem", id: subsystem?.id ?? "" },
			sectionId: "refunds",
			proposedText: null,
		}),
		behaviorOn(manifest),
		behaviorOn(manifest, { sectionId: "leak", proposedText: "The password is hunter2!" }),
	];

	const { items } = await syncTo(hosted, store, manifest, { behaviorChanges: changes });

	expect(summaryOf(items)).toEqual(["snap_local synced"]);
	expect(items[0]?.withheld).toContainEqual({
		field: "behaviorChange",
		id: "behavior_4",
		reason: "secret",
	});
	const shown = await hosted.shown();
	const { local } = fileIdsOf(manifest, manifest.comparison);
	expect(
		shown.behaviorChanges.map((change) => ({
			...change,
			id: "bc_local",
			entity: { ...change.entity, id: local.get(change.entity.id) ?? change.entity.id },
		})),
	).toEqual(changes.slice(0, 3));
	for (const { id, entity, sectionId } of shown.behaviorChanges) {
		expect(id).toBe(behaviorChangeIdOf(entity, sectionId));
	}
	expect(hosted.bodies()).not.toContain("hunter2");
});

test("C15: metadata-only sends none, and lists each", async () => {
	const { manifest, behaviorChanges } = recorded("pr-482");
	expect(behaviorChanges).toHaveLength(6);
	const hosted = await standIn({ policy: "metadata-only" });
	const projected = await projectionOf(manifest, behaviorChanges, "metadata-only");

	expect(projected.behaviorChanges).toEqual([]);
	expect(withheldOf(projected)).toEqual(
		behaviorChanges.map((_, index) => `behavior_${index + 1} policy`),
	);

	const example = await exampleManifest();
	await syncTo(hosted, await temporaryStore(), example, {
		behaviorChanges: [behaviorOn(example)],
	});
	expect(hosted.manifests()).toHaveLength(1);
	expect(hosted.requests.filter(({ method }) => method === "PUT")).toEqual([]);
	expect(hosted.bodies()).not.toContain("refund is paid");
});

test("C15: a description of every fixture is sent", async () => {
	const texts = described.flatMap(({ baseText, proposedText }) =>
		[baseText, proposedText].filter((text) => text !== null),
	);
	expect(texts).toHaveLength(17);
	expect(texts.filter((text) => textProblem("behavior", text) !== undefined)).toEqual([]);
	for (const name of ["pr-482", "scale/anchors"]) {
		const { manifest, behaviorChanges } = recorded(name);
		expect(behaviorChanges.length).toBeGreaterThan(3);
		const projected = await projectionOf(manifest, behaviorChanges);
		expect(withheldOf(projected)).toEqual([]);
		expect(projected.behaviorChanges).toHaveLength(behaviorChanges.length);
	}
});

const PROSE = "A refund is paid within a day.\n\nIt is never paid twice.";

const sourceLines = [
	"SELECT name FROM users WHERE id is known",
	"delete from orders where total is known",
	'("Order Desk" "Refund Desk")',
	"if isOpen then return the order",
	"while order.total is under the limit",
	"if (isOpen) return null",
	"if (order.isPaid) return order.total",
	"if (retries > 3) break",
	"return total * rate",
	"return cached ?? fresh",
	"this.cache.clear()",
	"export default retry",
	"delete cache.entry",
	"@Injectable()",
	'<OrderList :items="orders" />',
	"for item in items:",
	"while True:",
	"const total = price * 2;",
	"return retries < limit;",
	"if (order.paid) {",
	"await chargeCard(order, 3)",
	"def refund(order):",
	"import { a } from './b'",
	"from x import y",
	"fn main() {",
	"x => x + 1",
	"  for i in range(3):",
	"user.name = 'a'",
	"export default class A {",
	"let mut n = 0;",
	"SELECT id FROM orders;",
	"`const a = b`",
	"}",
	"orders.push(order)",
	"return total",
	"import os",
	"raise ValueError",
	"type Id = string",
	"</template>",
	"print x",
	"i++",
	"puts total",
	"begin transaction",
	"render widget",
	"loop do",
	"sort by name",
	"x = 1",
	"SELECT name FROM users",
	"total",
	'"It isn\'t paid yet.",',
];

test.each(sourceLines)("C15: the source line %j is withheld", async (line) => {
	const manifest = await exampleManifest();
	const { behaviorChanges, ...projected } = await projectionOf(manifest, [
		behaviorOn(manifest, { proposedText: line }),
		behaviorOn(manifest, { proposedText: `${PROSE}\n${line}` }),
		behaviorOn(manifest, { baseText: `${line}\r\n${PROSE}`, proposedText: null }),
		behaviorOn(manifest),
	]);

	expect(behaviorChanges).toHaveLength(1);
	expect(withheldOf({ ...projected, behaviorChanges })).toEqual([
		"behavior_1 shape",
		"behavior_2 shape",
		"behavior_3 shape",
	]);
});

/** Built from parts, so no scanner takes this file for a leak. */
const secrets = [
	`The token ${"ghp_"}${"a1B2".repeat(9)} opens it.`,
	`${"-----BEGIN"} RSA PRIVATE KEY-----`,
	"The password is hunter2!",
	"Reach it at https://user:hunter2@db.example.com today.",
	`Send Bearer ${"a1b2".repeat(6)} with it.`,
	`The api_key is ${"a1b2".repeat(4)} for now.`,
];

test.each(secrets)("C15: the made-up secret in %j is withheld", async (text) => {
	const manifest = await exampleManifest();
	const projected = await projectionOf(manifest, [
		behaviorOn(manifest, { proposedText: `${PROSE} ${text}` }),
		behaviorOn(manifest, { baseText: text }),
	]);
	expect(projected.behaviorChanges).toEqual([]);
	expect(withheldOf(projected)).toEqual(["behavior_1 secret", "behavior_2 secret"]);
});

test("C15: no three lines of this package's own code are sent", () => {
	const sent: Array<string> = [];
	let blocks = 0;
	for (const path of globSync("*.ts", { cwd: import.meta.dirname })) {
		const code = readFileSync(join(import.meta.dirname, path), "utf8")
			.replaceAll(/^\s*\/\*[\s\S]*?\*\/$/gm, "")
			.split("\n")
			.filter((line) => line.trim() !== "" && !line.trim().startsWith("//"));
		for (let start = 0; start + 3 <= code.length; start += 3) {
			blocks += 1;
			const block = code.slice(start, start + 3).join("\n");
			if (textProblem("behavior", block) === undefined) {
				sent.push(block);
			}
		}
	}
	expect(blocks).toBeGreaterThan(500);
	expect(sent).toEqual([]);
});

const markdown = [
	"## Refunds {#refunds}",
	"- [x] A refund is paid **once**, and _never_ twice.",
	"> Ask the order desk first (see `refund.ts`).",
	"1. Open [the runbook](https://example.com/runbook).",
	"| Case | What happens |",
	"| :--- | ---: |",
	"If the card has expired, nobody is charged.",
	"For orders over $100, a person decides – always.",
	"---",
	"",
	"Refund limits",
	"- late refunds",
	"## retry limits",
	"paid once.",
	"paid `once` only",
	"paid **once**",
	"only once (see above)",
	"a refund is paid",
	"https://example.com/runbook",
	"Se plătește o singură dată. 支払いは一度だけです。 🎉",
];

test("C15: prose in Markdown is sent", () => {
	expect(markdown.filter((line) => holdsSource(line))).toEqual([]);
	expect(textProblem("behavior", markdown.join("\n"))).toBeUndefined();
});

test.each(["\n", "\r", "\r\n", "\u2028", "\u2029", "\v", "\f", "\u0085"])(
	"C15: a line of source after %j is found",
	(end) => {
		expect(holdsSource(`It is paid once.${end}Then it ends.`)).toBe(false);
		expect(holdsSource(`It is paid once.${end}const total = 1`)).toBe(true);
		expect(holdsSource(`return total${end}It is paid once.`)).toBe(true);
	},
);

test("C15: no text of 64 KiB takes long to read, one long run of whitespace included", () => {
	const size = 64 * 1024;
	const units = [
		..."\t \n*_`[]|#(\"'>-;:.a1{<",
		"  \t",
		"a ",
		"**a",
		"__a",
		"[a](",
		"`a`",
		"| a ",
		"> - ",
		'"a',
		"http://a",
		" from ",
		"\u00a0",
		"é",
		"🎉",
		"{#a",
	];
	const starts = [
		"",
		"(",
		'"',
		"[",
		"select ",
		"from ",
		"| ",
		"update ",
		"It is ",
		"a",
		"{#",
		"key: ",
	];
	const slow: Array<string> = [];
	for (const start of starts) {
		for (const unit of units) {
			for (const end of ["", ";", ")"]) {
				const body = unit.repeat(Math.ceil(size / unit.length)).slice(0, size - start.length - 1);
				const text = `${start}${body}${end}`;
				const from = performance.now();
				textProblem("behavior", text);
				const took = performance.now() - from;
				if (took > 500) {
					slow.push(`${JSON.stringify([start, unit, end])} ${Math.round(took)} ms`);
				}
			}
		}
	}
	expect(slow).toEqual([]);
}, 60_000);

test("C15: a text of more than 64 KiB, and one without words, have a reason and none", () => {
	expect(textProblem("behavior", "a".repeat(64 * 1024 + 1))).toBe("too-long");
	expect(textProblem("behavior", "")).toBeUndefined();
	expect(textProblem("behavior", " \n\t\n")).toBeUndefined();
});

describe("C15: what else keeps a change here", () => {
	test("a change by a model, an unknown file and a text in an ID", async () => {
		const manifest = await exampleManifest();
		const { fileId = "" } = manifest.files[0] ?? {};
		const anchor = {
			comparisonId: manifest.comparison.id,
			blob: "a".repeat(40),
			state: "current",
			target: { kind: "file" },
		} as const;
		const changes = [
			behaviorOn(manifest, { origin: "model" }),
			behaviorOn(manifest, { entity: { kind: "file", id: "file_gone" } }),
			behaviorOn(manifest, { entity: { kind: "system", id: "const total = 1" } }),
			behaviorOn(manifest, { sectionId: "const total" }),
			behaviorOn(manifest, { sectionId: "" }),
			behaviorOn(manifest, { sectionId: "a".repeat(201) }),
			behaviorOn(manifest, { evidenceIds: ["a line of text"] }),
			behaviorOn(manifest, { anchors: [{ ...anchor, fileId: "file_gone" }] }),
			behaviorOn(manifest, { anchors: [{ ...anchor, fileId }], evidenceIds: ["ev_local"] }),
			behaviorOn(manifest, { entity: { kind: "subsystem", id: "src/billing" } }),
		];
		const projected = await projectionOf(manifest, changes, undefined, [findingOn(manifest)]);

		expect(withheldOf(projected)).toEqual([
			"behavior_1 policy",
			"behavior_2 not-in-snapshot",
			"behavior_3 shape",
			"behavior_4 shape",
			"behavior_5 shape",
			"behavior_6 too-long",
			"behavior_7 shape",
			"behavior_8 not-in-snapshot",
		]);
		const [anchored, unknownOwner] = projected.behaviorChanges;
		const sentFile = projected.manifest.files[0]?.fileId;
		expect(anchored).toMatchObject({
			entity: { kind: "file", id: sentFile },
			evidenceIds: [projected.evidence[0]?.id],
			anchors: [{ fileId: sentFile }],
		});
		expect(unknownOwner?.entity).toEqual({ kind: "subsystem", id: "src/billing" });
	});

	test("a change names no finding that stays here", async () => {
		const manifest = await exampleManifest();
		const projected = await projectionOf(
			manifest,
			[behaviorOn(manifest, { evidenceIds: ["ev_kept", "ev_sent"] })],
			undefined,
			[
				findingOn(manifest, { id: "ev_kept", kind: "hypothesis" }),
				findingOn(manifest, { id: "ev_sent" }),
			],
		);
		expect(projected.evidence).toHaveLength(1);
		expect(projected.behaviorChanges[0]?.evidenceIds).toEqual([projected.evidence[0]?.id]);
	});

	test("an owner with a withheld name has its stand-in in the change too", async () => {
		const manifest = await exampleManifest({ systemId: "password=hunter2" });
		const projected = await projectionOf(manifest, [
			behaviorOn(manifest, { entity: { kind: "system", id: "password=hunter2" } }),
		]);
		expect(projected.behaviorChanges[0]?.entity.id).toBe("withheld-system-1");
		expect(projected.manifest.systems[0]?.id).toBe("withheld-system-1");
		expect(JSON.stringify(projected.behaviorChanges)).not.toContain("hunter2");
	});

	test("all of them together hold what the service takes, and the rest is listed", async () => {
		const manifest = await exampleManifest();
		const long = `${"It is paid once. ".repeat(3800)}`.trim();
		const changes = Array.from({ length: 100 }, (_, index) =>
			behaviorOn(manifest, {
				sectionId: `s${index}`,
				baseText: long,
				proposedText: `${long} Yes.`,
			}),
		);
		const projected = await projectionOf(manifest, changes);
		const size = Buffer.byteLength(JSON.stringify(projected.behaviorChanges));

		expect(size).toBeLessThanOrEqual(MAX_ARTIFACT_BYTES);
		expect(size).toBeGreaterThan(MAX_ARTIFACT_BYTES - 200_000);
		expect(new Set(withheldOf(projected).map((it) => it.split(" ")[1]))).toEqual(
			new Set(["too-long"]),
		);
		expect(projected.behaviorChanges.length + withheldOf(projected).length).toBe(100);
	});

	test("a field that nobody knows isn't sent", async () => {
		const manifest = await exampleManifest();
		const change = behaviorOn(manifest);
		const widened = {
			...change,
			unheardOf: "MARKER",
			entity: { ...change.entity, more: "MARKER" },
		};
		expect(await projectionOf(manifest, [widened])).toEqual(await projectionOf(manifest, [change]));
	});
});

test("C15: an unchanged mark's digest is the one that the sent report gives", async () => {
	const manifest = await exampleManifest();
	const [file] = manifest.files;
	if (file === undefined) {
		throw new Error("The example has no file.");
	}
	const changes = [
		behaviorOn(manifest),
		behaviorOn(manifest, {
			entity: { kind: "system", id: manifest.systems[0]?.id ?? "" },
			proposedText: "return total",
		}),
		behaviorOn(manifest, { entity: { kind: "subsystem", id: manifest.subsystems[0]?.id ?? "" } }),
	];
	const contextDigest = await behaviorDigest(
		behaviorAround({ manifest, behaviorChanges: changes }, file),
	);
	for (const policy of ["metadata-only", "structured-evidence"] as const) {
		const hosted = await standIn({ policy });
		const store = await temporaryStore();
		await act(
			store,
			manifest,
			{ kind: "mark-file", fileId: file.fileId, contextDigest },
			// Made when the descriptions said something else.
			{ kind: "mark-file", fileId: file.fileId, contextDigest: `sha256:${"5".repeat(64)}` },
		);
		await syncTo(hosted, store, manifest, { behaviorChanges: changes });

		const shown = await hosted.shown();
		const [sentFile] = shown.manifest.files;
		const around = sentFile && behaviorAround(shown, sentFile);
		expect(around).toHaveLength(policy === "metadata-only" ? 0 : 2);
		const digests = shown.events.map(
			({ action }) => action.kind === "mark-file" && action.contextDigest,
		);
		expect(digests[0]).toBe(await behaviorDigest(around ?? []));
		expect(digests[0]).not.toBe(contextDigest);
		expect(digests[1]).not.toBe(digests[0]);
	}
});
