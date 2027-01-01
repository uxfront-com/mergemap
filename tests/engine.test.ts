import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { expect, test } from "vitest";

import { PROTOCOL_VERSION, validate } from "../packages/contracts/src";
import type { AnalyzerMessage } from "../packages/contracts/src";

const root = join(import.meta.dirname, "..");
// A cold run compiles the engine first.
const buildTime = 300_000;

const request = { requestId: "req_1" };
const file = { fileId: "file_scheduler", side: "new" } as const;

// The types hold each message to the contract the engine was generated from.
const messages: Array<AnalyzerMessage> = [
	{
		type: "analyze",
		...request,
		protocolVersion: PROTOCOL_VERSION,
		base: "a".repeat(40),
		head: "b".repeat(40),
	},
	{
		type: "file",
		...request,
		...file,
		path: "src/scheduler.ts",
		blob: "c".repeat(40),
		content: "text",
	},
	{ type: "source", ...request, ...file, index: 0, last: false, data: "export const a = " },
	{ type: "source", ...request, ...file, index: 1, last: true, data: "'é';\n" },
	{ type: "end", ...request, files: 1 },
];

/** The lines the real executable answers with, each checked against the contract. */
function answerTo(input: Array<AnalyzerMessage>) {
	const { status, stdout, stderr } = spawnSync(
		"cargo",
		["run", "--quiet", "--locked", "-p", "mergemap-cli"],
		{
			cwd: root,
			encoding: "utf8",
			input: input.map((line) => `${JSON.stringify(line)}\n`).join(""),
		},
	);
	const lines = stdout.trimEnd().split("\n");
	return {
		status,
		stderr,
		results: lines.map((line) => validate("analyzer-message", JSON.parse(line))),
	};
}

test("the engine answers a request in messages of the contract", { timeout: buildTime }, () => {
	const { status, stderr, results } = answerTo(messages);
	expect(stderr).toBe("");
	expect(status).toBe(0);
	expect(results).toEqual([
		{
			ok: true,
			value: expect.objectContaining({
				type: "facts",
				...request,
				...file,
				// The accent takes two bytes.
				declarations: [{ name: "a", kind: "value", span: { start: 13, end: 21 } }],
			}),
		},
		{ ok: true, value: expect.objectContaining({ type: "coverage", ...request, side: "new" }) },
		{
			ok: true,
			value: expect.objectContaining({
				type: "coverage",
				coverage: expect.objectContaining({ scope: { kind: "root", path: "" } }),
			}),
		},
		{ ok: true, value: expect.objectContaining({ type: "complete", ...request }) },
	]);
});

test(
	"the versions of the engine and its adapters follow their sources",
	{ timeout: buildTime },
	() => {
		const { results } = answerTo(messages);
		expect(results.at(-1)).toEqual({
			ok: true,
			value: {
				type: "complete",
				...request,
				analyzers: [
					{ id: "mergemap-engine", version: expect.stringMatching(/^0\.0\.0\+[0-9a-f]{16}$/) },
					{ id: "python", version: expect.stringMatching(/^0\.0\.0\+[0-9a-f]{16}$/) },
					{ id: "typescript", version: expect.stringMatching(/^0\.0\.0\+[0-9a-f]{16}$/) },
				],
			},
		});
	},
);

test(
	"the engine refuses a cut request in a message of the contract",
	{ timeout: buildTime },
	() => {
		const { status, results } = answerTo(messages.slice(0, -1));
		expect(status).toBe(1);
		expect(results).toEqual([
			{ ok: true, value: expect.objectContaining({ type: "failed", ...request }) },
		]);
	},
);
