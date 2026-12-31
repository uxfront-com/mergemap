import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { serve } from "@hono/node-server";
import { temporaryFolder } from "@mergemap/git/test-support";
import { expect, onTestFinished, test } from "vitest";

import { temporaryStore } from "./store-support";
import {
	act,
	answer,
	behaviorOn,
	decide,
	exampleManifest,
	MAX_UPLOADS,
	standIn,
	summaryOf,
	syncTo,
} from "./test-support";
import type { StandIn } from "./test-support";

/** Puts the stand-in on a port of this machine, for another process to call. */
async function listen({ fetch }: StandIn): Promise<string> {
	const server = serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (request) =>
			fetch(request.url, {
				method: request.method,
				headers: Object.fromEntries(request.headers),
				body: request.method === "GET" ? undefined : await request.text(),
			}),
	});
	onTestFinished(() => {
		server.close();
	});
	await once(server, "listening");
	const address = server.address();
	return `http://127.0.0.1:${typeof address === "object" ? address?.port : ""}`;
}

function startChild(directory: string, origin: string) {
	const child = spawn(
		process.execPath,
		[join(import.meta.dirname, "run-child.mjs"), directory, origin],
		{ stdio: ["ignore", "ignore", "pipe"] },
	);
	let errors = "";
	child.stderr.on("data", (chunk: Buffer) => (errors += chunk.toString()));
	return { child, ended: once(child, "close").then(() => errors) };
}

test("C9 a process killed before the acknowledgment sends the same operation again, and it counts once", async () => {
	const directory = temporaryFolder();
	const store = await temporaryStore(directory);
	const manifest = await exampleManifest();
	await act(store, manifest, decide("Looks right."));
	const hosted = await standIn();
	const origin = await listen(hosted);
	let running: ChildProcess | undefined;
	hosted.after = async ({ method, path }, response) => {
		if (method === "POST" && path.endsWith("/events") && running !== undefined) {
			// The event is saved, and its answer never leaves.
			const gone = once(running, "close");
			running.kill("SIGKILL");
			await gone;
		}
		return response;
	};

	const first = startChild(directory, origin);
	running = first.child;
	await first.ended;
	expect(first.child.signalCode).toBe("SIGKILL");
	expect(await hosted.events()).toHaveLength(1);
	expect((await store.pending.list()).actions).toHaveLength(1);

	running = undefined;
	const second = startChild(directory, origin);
	expect(await second.ended).toBe("");
	expect(second.child.exitCode).toBe(0);

	const operations = hosted.to(/\/events$/).map(({ body }) => JSON.parse(body).operationId);
	expect(operations).toEqual(["op_1", "op_1"]);
	expect(await hosted.events()).toHaveLength(1);
	expect((await store.pending.list()).actions).toEqual([]);
	expect(hosted.runs.size).toBe(1);
});

test("C13 a run whose lease has expired is started again as the same one, and completes once", async () => {
	const hosted = await standIn();
	const store = await temporaryStore();
	const manifest = await exampleManifest();
	hosted.expiredLeases = 1;

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual(["snap_local synced"]);
	const starts = hosted.to(/\/runs$/).map(({ body }) => JSON.parse(body).operationId);
	expect(starts).toHaveLength(2);
	expect(new Set(starts).size).toBe(1);
	const leases = hosted.to(/\/complete$/).map(({ body }) => JSON.parse(body).lease);
	expect(leases).toEqual(["lease_1", "lease_2"]);
	expect(hosted.runs.size).toBe(1);
	expect(hosted.manifests()).toHaveLength(1);
});

test("C13 a run that another process completed meanwhile is synced", async () => {
	const hosted = await standIn();
	const store = await temporaryStore();
	const manifest = await exampleManifest();
	let isFirst = true;
	hosted.after = async ({ path }, response) => {
		if (path.endsWith("/complete") && isFirst) {
			isFirst = false;
			return Response.json({ code: "conflict", message: "Another lease." }, { status: 409 });
		}
		return response;
	};

	expect(summaryOf((await syncTo(hosted, store, manifest)).items)).toEqual(["snap_local synced"]);
	expect(hosted.to(/\/complete$/)).toHaveLength(1);
});

const uploadsTo = ({ requests }: StandIn) => requests.filter(({ method }) => method === "PUT");

const operationsOn = (hosted: StandIn): Array<unknown> =>
	hosted.to(/\/runs$/).map(({ body }) => JSON.parse(body).operationId);

test("C14: a run past its uploads completes under another operation", async () => {
	const hosted = await standIn();
	const store = await temporaryStore();
	const manifest = await exampleManifest();
	// Something else used the run's operation, and filled it.
	hosted.after = async ({ path }, response) => {
		const [run] = hosted.runs.values();
		if (path.endsWith("/runs") && hosted.runs.size === 1) {
			for (let index = 0; index < MAX_UPLOADS; index += 1) {
				run?.uploads.set(`sha256:${index}`, { size: 0, kind: "behavior-change", records: [] });
			}
		}
		return response;
	};

	const { items } = await syncTo(hosted, store, manifest, {
		behaviorChanges: [behaviorOn(manifest)],
	});

	expect(summaryOf(items)).toEqual(["snap_local synced"]);
	expect(new Set(operationsOn(hosted)).size).toBe(2);
	expect(uploadsTo(hosted)).toHaveLength(2);
	expect((await hosted.shown()).behaviorChanges).toHaveLength(1);
});

test("C14: an upload that is refused each time is given up after 3 runs", async () => {
	const hosted = await standIn();
	const store = await temporaryStore();
	const manifest = await exampleManifest();
	hosted.before = ({ method }) => (method === "PUT" ? answer(400) : undefined);

	const { items } = await syncTo(hosted, store, manifest, {
		behaviorChanges: [behaviorOn(manifest)],
	});

	expect(summaryOf(items)).toEqual(["snap_local failed refused"]);
	expect(uploadsTo(hosted)).toHaveLength(3);
	expect(new Set(operationsOn(hosted)).size).toBe(3);
	expect(hosted.manifests()).toEqual([]);
});

test("a lease that ends at the completion sends the upload again too, under the new one", async () => {
	const hosted = await standIn();
	const store = await temporaryStore();
	const manifest = await exampleManifest();
	hosted.expiredLeases = 1;

	const { items } = await syncTo(hosted, store, manifest, {
		behaviorChanges: [behaviorOn(manifest)],
	});

	expect(summaryOf(items)).toEqual(["snap_local synced"]);
	expect(uploadsTo(hosted).map(({ headers }) => headers["mergemap-lease"])).toEqual([
		"lease_1",
		"lease_2",
	]);
	expect(hosted.manifests()).toHaveLength(1);
});

test("an answer that names another upload isn't a receipt", async () => {
	const hosted = await standIn();
	const manifest = await exampleManifest();
	hosted.before = ({ method }) =>
		method === "PUT" ? Response.json({ digest: "sha256:other" }) : undefined;
	const { items } = await syncTo(hosted, await temporaryStore(), manifest, {
		behaviorChanges: [behaviorOn(manifest)],
	});
	expect(summaryOf(items)).toEqual(["snap_local pending"]);
});
