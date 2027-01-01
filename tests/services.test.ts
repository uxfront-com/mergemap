import { join } from "node:path";

import { beforeEach, expect, test } from "vitest";

import type { Anchor, DependencyEdge } from "../packages/contracts/src";
import { useHome } from "../packages/git/src/test-support";
import { changedEdges } from "../packages/graph/src";
import { resolveAnchor, splitLines } from "../packages/review/src";
import { readCase } from "./conformance";
import { buildTime, snapshotOf } from "./engine";
import type { Files } from "./engine";
import { languagesFolder } from "./fixtures";

// What a finished review says of a call and the route that answers it, from Git through the real
// engine to the store. A number is the criterion's in the plan.

beforeEach(() => {
	useHome();
});

const root = join(import.meta.dirname, "..");
const caseNamed = (name: string) => readCase(root, `${languagesFolder}/services/${name}`);

type Review = Awaited<ReturnType<typeof snapshotOf>>;

const isHttp = ({ kind }: DependencyEdge): boolean => kind === "http";

/** What each anchor of an edge opens: its side, its path and the lines there. */
async function opened(
	{ files }: Review,
	texts: { old: Files; new: Files },
	anchors: Array<Anchor>,
) {
	return Promise.all(
		anchors.map(async (anchor) => {
			if (anchor.target.kind !== "lines") {
				throw new Error("The anchor names no line.");
			}
			const { side } = anchor.target;
			const file = files.find((it) => it.side === side && it.fileId === anchor.fileId);
			expect(file?.blob).toBe(anchor.blob);
			const text = texts[side][file?.path ?? ""] ?? "";
			const found = await resolveAnchor(anchor, { id: anchor.blob, lines: splitLines(text) });
			expect(found.state).toBe("current");
			const { startLine, endLine } = anchor.target;
			const lines = text.split("\n").slice(startLine - 1, endLine);
			return `${side} ${file?.path}: ${lines.join("\n").trim()}`;
		}),
	);
}

test(
	"C2 each place of a link opens the text it names, on its own side",
	{ timeout: buildTime },
	async () => {
		const { base = {}, head } = caseNamed("change-handler-only");
		// The handler moves down, so a place from the wrong side would open another line.
		const moved = { ...head, "main.py": `"""Jobs."""\n\n${head["main.py"]}` };
		const review = await snapshotOf(base, moved);
		const [edge, ...others] = review.manifest.edges.filter(isHttp);
		expect(others).toEqual([]);
		expect(edge?.status).toBe("resolved");
		const call = 'jobs.ts: fetch(`/jobs/${jobId}/cancel`, { method: "POST" });';
		const route = 'main.py: @app.post("/jobs/{job_id}/cancel")';
		expect(await opened(review, { old: base, new: moved }, edge?.anchors ?? [])).toEqual([
			`old ${call}`,
			`new ${call}`,
			"old openapi.yaml: post:",
			`old ${route}`,
			"new openapi.yaml: post:",
			`new ${route}`,
		]);
	},
);

test(
	"C7 a call of an operation with no handler stays in the review",
	{ timeout: buildTime },
	async () => {
		const { head } = caseNamed("no-handler");
		const noted = { ...head, "jobs.ts": `// Jobs.\n${head["jobs.ts"]}` };
		const review = await snapshotOf(head, noted);
		const [edge, ...others] = changedEdges(review.manifest).filter(isHttp);
		expect(others).toEqual([]);
		expect(edge).toMatchObject({
			status: "unresolved",
			change: "kept",
			target: { kind: "unresolved", reference: "POST /jobs/{id}/cancel" },
		});
		expect(
			await opened(review, { old: head, new: noted }, (edge?.anchors ?? []).slice(-1)),
		).toEqual(["new openapi.yaml: post:"]);
	},
);

test(
	"C9 a change of the handler alone shows the client it's linked to, as an unchanged file",
	{ timeout: buildTime },
	async () => {
		const { base = {}, head } = caseNamed("change-handler-only");
		const { manifest } = await snapshotOf(base, head);
		expect(manifest.files.map(({ newPath }) => newPath)).toEqual(["main.py"]);
		const paths = manifest.unchangedFiles.map(({ path }) => path);
		expect(paths).toEqual(["jobs.ts", "openapi.yaml"]);
		const [client, handler] = [manifest.unchangedFiles[0]?.fileId, manifest.files[0]?.fileId];
		expect(changedEdges(manifest).filter(isHttp)).toMatchObject([
			{
				sourceFileId: client,
				target: { kind: "file", fileId: handler },
				status: "resolved",
				change: "kept",
			},
		]);
	},
);

const call = (path: string) => `await fetch("${path}", { method: "POST" });\n`;
const app = "from fastapi import FastAPI\n\napp = FastAPI()\n";
const route = (path: string) => `${app}\n\n@app.post("${path}")\ndef cancel(): ...\n`;
const jobs = call("/jobs/cancel");
const moved = 'const path = "/jobs/cancel";\nawait fetch(path, { method: "POST" });\n';
const library = 'import axios from "axios";\nawait axios.post("/jobs/cancel");\n';
const linked: Files = { "client.ts": jobs, "api.py": route("/jobs/cancel") };
const specification = (path: string) => `openapi: 3.1.0\npaths:\n  ${path}:\n    post: {}\n`;
const proven: Files = { ...linked, "openapi.yaml": specification("/jobs/cancel") };
const services = (count: number): Files =>
	Object.fromEntries(
		Array.from({ length: count }, (_, at) => [`service${at}/api.py`, route("/jobs/cancel")]),
	);

/** Each link between a call and a route, by what the change did to it. */
async function linksOf(before: Files, after: Files): Promise<Array<string>> {
	const { manifest } = await snapshotOf(before, after);
	return changedEdges(manifest)
		.filter(isHttp)
		.map(({ oldStatus = "-", status, change }) => `${oldStatus}/${status} ${change}`)
		.sort();
}

// Each change, and the same one the other way round.
test.each<[what: string, without: Files, unknown: [head: Array<string>, base: Array<string>]]>([
	[
		"the path moves into a variable",
		{ ...linked, "client.ts": moved },
		[["candidate/unresolved head-unknown"], ["unresolved/candidate evidence-changed"]],
	],
	[
		"the call moves to a library",
		{ ...linked, "client.ts": library },
		[["candidate/unresolved head-unknown"], ["unresolved/candidate evidence-changed"]],
	],
	[
		"the call goes through another object",
		{ ...linked, "client.ts": jobs.replace("fetch", "self.fetch") },
		[["candidate/unresolved head-unknown"], ["unresolved/candidate evidence-changed"]],
	],
	[
		"fetch gets another name",
		{ ...linked, "client.ts": `const send = fetch;\n${jobs.replace("fetch", "send")}` },
		[["candidate/unresolved head-unknown"], ["unresolved/candidate evidence-changed"]],
	],
	[
		"the route is added by a call that isn't read",
		{ ...linked, "api.py": `${app}\n\napp.add_route("/jobs/cancel", cancel, methods=["POST"])\n` },
		[["candidate/unresolved head-unknown"], ["unresolved/candidate evidence-changed"]],
	],
	[
		"the path of the route moves into a variable",
		{ ...linked, "api.py": `PATH = "/jobs/cancel"\n${route("/").replace('"/"', "PATH")}` },
		[["candidate/unresolved head-unknown"], ["unresolved/candidate evidence-changed"]],
	],
	[
		"the call is gone",
		{ ...linked, "client.ts": "export {};\n" },
		[["-/candidate removed"], ["-/candidate added"]],
	],
	[
		"the route is renamed",
		{ ...linked, "api.py": route("/tasks/stop") },
		[["-/candidate removed"], ["-/candidate added"]],
	],
	["the handler is gone", { "client.ts": jobs }, [["-/candidate removed"], ["-/candidate added"]]],
])(
	"a link that one side lacks as %s is known to be gone, or is unknown",
	{ timeout: buildTime },
	async (_, without, [onHead, onBase]) => {
		expect(await linksOf(linked, without)).toEqual(onHead);
		expect(await linksOf(without, linked)).toEqual(onBase);
	},
);

test(
	"a sixth route leaves the links unknown where the client changes, and lists none where it doesn't",
	{ timeout: buildTime },
	async () => {
		const five = { "client.ts": jobs, ...services(5) };
		const six = { ...five, ...services(6) };
		expect(await linksOf(five, six)).toEqual([]);
		const changed = { ...six, "client.ts": `${jobs}export {};\n` };
		expect(await linksOf(five, changed)).toEqual(
			Array.from({ length: 5 }, () => "candidate/unresolved head-unknown"),
		);
	},
);

test(
	"a change of the specification alone shows the link it proves",
	{ timeout: buildTime },
	async () => {
		const other = { ...proven, "openapi.yaml": specification("/jobs/stop") };
		expect(await linksOf(proven, other)).toEqual(["resolved/candidate evidence-changed"]);
		const noted = { ...proven, "openapi.yaml": `# Jobs.\n${proven["openapi.yaml"]}` };
		expect(await linksOf(proven, noted)).toEqual(["-/resolved kept"]);
		// Nothing says what became of the proof, so the guess that is left isn't called a change.
		const broken = { ...proven, "openapi.yaml": "openapi: 3.1.0\npaths: {\n" };
		expect(await linksOf(proven, broken)).toEqual(["resolved/unresolved head-unknown"]);
		expect(await linksOf(broken, proven)).toEqual(["unresolved/resolved evidence-changed"]);
	},
);

test(
	"a route stays when its decorator is called on the function instead",
	{ timeout: buildTime },
	async () => {
		const called = `${app}\n\ndef cancel(): ...\n\n\napp.post("/jobs/cancel")(cancel)\n`;
		const after = { ...proven, "api.py": called };
		expect(await linksOf(proven, after)).toEqual(["-/resolved kept"]);
	},
);

test(
	"a route of an app that is mounted under another name of Mount is only a guess",
	{ timeout: buildTime },
	async () => {
		const root =
			'from starlette.routing import Mount as At\n\nfrom api import app\n\nroutes = [At("/v1", app=app)]\n';
		const mounted = { ...proven, "main.py": root };
		const noted = { ...mounted, "api.py": `${proven["api.py"]}# Jobs.\n` };
		expect(await linksOf(mounted, noted)).toEqual(["-/candidate kept"]);
	},
);
