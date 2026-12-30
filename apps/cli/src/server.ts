import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { getRequestListener } from "@hono/node-server";
import type { ReviewHost } from "@mergemap/api";
import { reviewRoutes } from "@mergemap/api";
import type { ApiError } from "@mergemap/contracts";
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { getMimeType } from "hono/utils/mime";

import { notFound, nothingFound, refuse } from "./answers";
import type { AppFiles } from "./app-files";
import { isOwn, isPrefetch, isSecret, newSecret } from "./guard";
import { localRoutes } from "./local-routes";
import type { LocalRun } from "./local-routes";

const LOOPBACK = "127.0.0.1";
const TOO_LARGE = 413;

/** What a server serves: one run's review, and the app that shows it. */
export interface Served<V extends { id: string }> {
	host: ReviewHost<V>;
	run: LocalRun;
	files: AppFiles;
	/** The path of the page to open, on this server. */
	page: string;
	/** Told once, when the link is used. */
	opened(): void;
}

/** A server that is up. */
export interface RunningServer {
	/** The link that opens the review, once. */
	link: string;
	/** Stops it, with every connection it has. */
	close(): Promise<void>;
}

/** The headers of every answer. */
const headersFor = ({ policy }: AppFiles) => ({
	"content-security-policy": policy,
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
});
/** Only the app's own files may be kept by the browser. */
const unkept = { "cache-control": "no-store" };

const usedLink = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Mergemap</title>
<p>This link was already used, or isn't one of this run. Run <code>mergemap</code> again and open its link.</p>
</html>
`;

/** Every route of the command, at the address it listens at. */
export function routesAt<V extends { id: string }>(
	authority: string,
	token: string,
	{ host, run, files, page, opened }: Served<V>,
): Hono {
	const session = newSecret();
	const [, port] = authority.split(":");
	// Browsers share cookies between the ports of one address, so each run's has its own name.
	const cookie = `mergemap_${port}`;
	let isUsed = false;
	const app = new Hono();

	app.onError((error, c) => {
		host.report(error);
		const message = "Something went wrong. Try again.";
		return refuse(c, 500, { code: "internal_error", message });
	});
	app.notFound(notFound);

	app.use(async (c, next) => {
		await next();
		const headers = files.paths.has(c.req.path)
			? headersFor(files)
			: { ...headersFor(files), ...unkept };
		for (const [name, value] of Object.entries(headers)) {
			c.res.headers.set(name, value);
		}
		if (c.res.status === TOO_LARGE) {
			// The rest of the body is never read, so the next request needs a connection of its own.
			c.res.headers.set("connection", "close");
		}
	});

	app.get("/launch/:token", (c) => {
		if (
			isUsed ||
			isPrefetch((name) => c.req.header(name)) ||
			!isSecret(token, c.req.param("token"))
		) {
			return c.html(usedLink, 403);
		}
		isUsed = true;
		setCookie(c, cookie, session, { httpOnly: true, sameSite: "Strict", path: "/api" });
		opened();
		return c.redirect(page, 303);
	});

	app.use("/api/*", async (c, next) =>
		isSecret(session, getCookie(c, cookie))
			? next()
			: refuse(c, 401, {
					code: "unauthenticated",
					message: "This page has no session. Run mergemap again and open its link.",
				}),
	);
	app.route("/api/v1", reviewRoutes(host));
	app.route("/api/local", localRoutes(run));
	app.all("/api/*", notFound);

	app.get("/", (c) => c.redirect(page));
	app.get("*", async (c) => {
		const file = files.paths.get(c.req.path);
		if (file === undefined) {
			return c.html(files.page);
		}
		const type = getMimeType(file) ?? "application/octet-stream";
		return c.body(new Uint8Array(await readFile(file)), 200, { "content-type": type });
	});
	return app;
}

/**
 * Serves a review to this machine only, on a port the system picks. A request that isn't the page's
 * own is refused before anything else reads it.
 */
export async function serve<V extends { id: string }>(served: Served<V>): Promise<RunningServer> {
	const server = createServer();
	server.listen(0, LOOPBACK);
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	const authority = `${LOOPBACK}:${port}`;
	const token = newSecret();
	const headers = { ...headersFor(served.files), ...unkept };
	const answer = getRequestListener(routesAt(authority, token, served).fetch, {
		// Every error of the routes is answered there, so this is a path the server can't read.
		errorHandler: () => Response.json(nothingFound, { status: 404, headers }),
	});
	server.on("request", (incoming, outgoing) => {
		const { method = "", headers: given } = incoming;
		if (isOwn({ method, host: given.host, origin: given.origin }, authority)) {
			void answer(incoming, outgoing);
			return;
		}
		const refusal: ApiError = { code: "refused", message: "This request isn't allowed." };
		outgoing.writeHead(403, { ...headers, "content-type": "application/json" });
		outgoing.end(JSON.stringify(refusal));
	});
	return {
		link: `http://${authority}/launch/${token}`,
		async close() {
			const closed = once(server, "close");
			server.close();
			server.closeAllConnections();
			await closed;
		},
	};
}
