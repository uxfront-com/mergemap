import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { delimiter, isAbsolute, join } from "node:path";

import { temporaryFolder, writeProgram } from "@mergemap/git/test-support";
import { credentials as credentialsThere } from "@mergemap/sync/test-support";
import type { StandIn } from "@mergemap/sync/test-support";
import { onTestFinished } from "vitest";

// A made-up service and a made-up keychain, for the tests of signing in and out. The root suite
// uses them on the built command too.

export interface Person {
	/** The stand-in of `@mergemap/sync` knows these two. */
	id: keyof typeof credentialsThere;
	name: string;
}
export const ada: Person = { id: "user_1", name: "Ada" };
export const eve: Person = { id: "user_2", name: "Eve" };

export const CODE_PATH = "/api/auth/device/code";
export const TOKEN_PATH = "/api/auth/device/token";
export const ME_PATH = "/api/v1/me";
export const SIGN_OUT_PATH = "/api/auth/sign-out";

/** How long the made-up service's credentials last. */
export const LIFETIME_S = 7 * 24 * 60 * 60;

interface Reply {
	status: number;
	headers?: Record<string, string>;
	body?: unknown;
}

/** A request the service got, as it came. */
interface Received {
	method: string;
	path: string;
	headers: IncomingHttpHeaders;
	body: string;
	at: number;
}

export const refusal = (error: string, status = 400): Reply => ({
	status,
	body: { error, error_description: "Made up." },
});

/**
 * A service on this machine that signs in whoever a test approves. It stops when the test ends.
 *
 * @param hosted Answers for the reviews, projects and runs, which the service doesn't have without it.
 */
export async function startService({
	interval = 1,
	expiresIn = 600,
	hosted,
}: { interval?: number; expiresIn?: number; hosted?: Pick<StandIn, "fetch"> } = {}) {
	const requests: Array<Received> = [];
	const planned = new Map<string, Array<Reply>>();
	const codes = new Map<string, { userCode: string; person?: Person }>();
	const credentials = new Map<string, Person>();
	const issued: Array<string> = [];
	let everyone: Person | undefined;
	let asked = 0;

	async function answer({ method, path, headers, body }: Received): Promise<Reply> {
		const plan = planned.get(path)?.shift();
		if (plan !== undefined) {
			return plan;
		}
		const credential = /^Bearer (.+)$/.exec(headers.authorization ?? "")?.[1] ?? "";
		const person = credentials.get(credential);
		if (path === CODE_PATH) {
			const deviceCode = randomUUID();
			asked += 1;
			const userCode = `CODE-${asked}`;
			codes.set(deviceCode, { userCode, person: everyone });
			return {
				status: 200,
				body: {
					device_code: deviceCode,
					user_code: userCode,
					verification_uri: `${origin}/device`,
					verification_uri_complete: `${origin}/device?user_code=${userCode}`,
					expires_in: expiresIn,
					interval,
				},
			};
		}
		if (path === TOKEN_PATH) {
			const deviceCode = String(JSON.parse(body).device_code);
			const code = codes.get(deviceCode);
			if (code === undefined) {
				return refusal("invalid_grant");
			}
			if (code.person === undefined) {
				return refusal("authorization_pending");
			}
			codes.delete(deviceCode);
			const given = `marked-credential.${randomUUID()}`;
			credentials.set(given, code.person);
			issued.push(given);
			return {
				status: 200,
				body: { access_token: given, token_type: "Bearer", expires_in: LIFETIME_S, scope: "" },
			};
		}
		if (path === ME_PATH) {
			return person === undefined
				? { status: 401, body: { code: "unauthorized", message: "Sign in." } }
				: {
						status: 200,
						body: {
							user: { ...person, email: `${person.id}@example.test`, image: null },
							workspace: { id: `workspace_of_${person.id}`, name: "Personal" },
						},
					};
		}
		if (path === SIGN_OUT_PATH) {
			credentials.delete(credential);
			return { status: 200, body: { success: true } };
		}
		if (hosted !== undefined && person !== undefined && path.startsWith("/api/v1/")) {
			const lease = headers["mergemap-lease"];
			const response = await hosted.fetch(`${origin}${path}`, {
				method,
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${credentialsThere[person.id]}`,
					...(typeof lease === "string" && { "mergemap-lease": lease }),
				},
				body: body === "" ? undefined : body,
			});
			return {
				status: response.status,
				headers: Object.fromEntries(response.headers),
				body: await response.text(),
			};
		}
		return { status: person === undefined && hosted !== undefined ? 401 : 404 };
	}

	const server = createServer((request, response) => {
		const chunks: Array<Buffer> = [];
		request.on("data", (chunk: Buffer) => chunks.push(chunk));
		request.on("end", () => {
			const received: Received = {
				method: request.method ?? "",
				path: request.url ?? "",
				headers: request.headers,
				body: Buffer.concat(chunks).toString(),
				at: Date.now(),
			};
			requests.push(received);
			void answer(received).then(
				({ status, headers, body }) => {
					response.writeHead(status, { "content-type": "application/json", ...headers });
					response.end(typeof body === "string" ? body : JSON.stringify(body));
				},
				// A test can make an answer get lost.
				() => response.destroy(),
			);
		});
	});
	const listen = (at: number) =>
		new Promise<void>((resolve) => {
			server.listen(at, "127.0.0.1", resolve);
		});
	await listen(0);
	const { port } = server.address() as AddressInfo;
	const origin = `http://127.0.0.1:${port}`;
	const stop = () =>
		new Promise<void>((resolve) => {
			server.close(() => resolve());
			server.closeAllConnections();
		});
	onTestFinished(stop);

	return {
		origin,
		requests,
		/** Every credential it has given, in order. */
		issued,
		stop,
		/** Starts again at the same address, with everything it had. */
		restart: () => listen(port),
		/** Gives these answers to the next requests on a path, before its own. */
		plan: (path: string, ...replies: Array<Reply>) => {
			planned.set(path, [...(planned.get(path) ?? []), ...replies]);
		},
		/** Approves every code from now on, as this person. */
		approveAll: (person: Person | undefined) => (everyone = person),
		/** Approves one code that was asked for. */
		approve(userCode: string, person: Person) {
			for (const code of codes.values()) {
				if (code.userCode === userCode) {
					code.person = person;
				}
			}
		},
		/** Ends every credential, as time does. */
		endAll: () => credentials.clear(),
		/** Whether a credential still signs someone in. */
		accepts: (credential: string) => credentials.has(credential),
		/** The paths it was asked for, in order. */
		paths: () => requests.map(({ path }) => path),
	};
}
export type FakeService = Awaited<ReturnType<typeof startService>>;

/** One call of a keychain tool. */
interface ToolCall {
	program: string;
	args: Array<string>;
	input: string;
	at: number;
}

/** What both made-up tools run: `node tool.mjs <folder> <program> <arguments>`. */
const toolSource = `
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [folder, program, ...args] = process.argv.slice(2);
const isSaving = args[0] === "-i" || args[0] === "store";
const input = isSaving ? readFileSync(0, "utf8") : "";
appendFileSync(join(folder, "calls"), JSON.stringify({ program, args, input, at: Date.now() }) + "\\n");
const modes = existsSync(join(folder, "mode")) ? readFileSync(join(folder, "mode"), "utf8").split(" ") : [];
if (modes.includes("hang")) {
	setTimeout(() => {}, 60_000);
} else if (modes.includes("fail") || (modes.includes("fail-remove") && /^(delete|clear)/.test(args[0])) || (modes.includes("fail-read") && /^(find|lookup)/.test(args[0]))) {
	// The real tools can repeat what they were given.
	console.error("It failed on " + input);
	console.log(input);
	process.exitCode = args[0] === "-i" ? 0 : 1;
} else {
	const itemAt = (...name) => join(folder, "items", encodeURIComponent(name.join(" ")));
	const secretTool = () => itemAt(args.at(-3), args.at(-1));
	const security = (given) => itemAt(given[given.indexOf("-s") + 1], given[given.indexOf("-a") + 1]);
	const read = (path, absent) => {
		if (existsSync(path)) {
			console.log(readFileSync(path, "utf8"));
		} else {
			process.exitCode = absent;
		}
	};
	const remove = (path, absent) => {
		if (existsSync(path)) {
			rmSync(path);
		} else {
			process.exitCode = absent;
		}
	};
	const actions = {
		"-i": () => {
			for (const line of input.split("\\n").filter(Boolean)) {
				const given = [...line.matchAll(/"([^"]*)"|(\\S+)/g)].map(([, quoted, plain]) => quoted ?? plain);
				if (given[0] !== "add-generic-password") {
					throw new Error("An unknown command: " + line);
				}
				writeFileSync(security(given), given[given.indexOf("-w") + 1]);
			}
		},
		"find-generic-password": () => read(security(args), 44),
		"delete-generic-password": () => remove(security(args), 44),
		store: () => writeFileSync(secretTool(), input),
		lookup: () => read(secretTool(), 1),
		clear: () => remove(secretTool(), 1),
	};
	actions[args[0]]();
}
`;

const programs = ["security", "secret-tool"];

/** A keychain in a folder, behind stand-ins for both platforms' tools. */
export function makeKeychain() {
	const folder = temporaryFolder();
	const bin = join(folder, "bin");
	const items = join(folder, "items");
	mkdirSync(items);
	writeFileSync(join(folder, "tool.mjs"), toolSource);
	for (const program of programs) {
		writeProgram(
			bin,
			program,
			`exec "${process.execPath}" "${join(folder, "tool.mjs")}" "${folder}" ${program} "$@"`,
		);
	}
	const calls = (): Array<ToolCall> => {
		const path = join(folder, "calls");
		return existsSync(path)
			? readFileSync(path, "utf8")
					.split("\n")
					.filter(Boolean)
					.map((line) => JSON.parse(line))
			: [];
	};
	return {
		/** The folder to put first on `PATH`. */
		bin,
		calls,
		/** The secrets it holds. */
		secrets: () => readdirSync(items).map((name) => readFileSync(join(items, name), "utf8")),
		/** Removes every item, as a person can by hand. */
		empty: () => {
			for (const name of readdirSync(items)) {
				rmSync(join(items, name));
			}
		},
		/** Makes the tools fail, fail only to remove or to read, or never answer. */
		setMode: (mode: "works" | "fail" | "fail-remove" | "fail-read" | "hang") =>
			writeFileSync(join(folder, "mode"), mode),
	};
}
export type FakeKeychain = ReturnType<typeof makeKeychain>;

/**
 * Fails when a command with this `PATH` would find a real keychain tool, so that no test can reach
 * the machine's own keychain.
 */
export function refuseRealKeychain(path: string, { bin }: Pick<FakeKeychain, "bin">): void {
	for (const program of programs) {
		const found = path
			.split(delimiter)
			.find((folder) => !isAbsolute(folder) || existsSync(join(folder, program)));
		if (found !== undefined && found !== bin) {
			throw new Error(`A test would run the real \`${program}\`, in ${found}.`);
		}
	}
}
