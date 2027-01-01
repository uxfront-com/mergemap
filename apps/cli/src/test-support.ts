import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

import { temporaryFolder } from "@mergemap/git/test-support";
import { credentials as credentialsThere } from "@mergemap/sync/test-support";
import type { StandIn } from "@mergemap/sync/test-support";
import { onTestFinished } from "vitest";

import { makeKeychainIn } from "./made-keychain";
import type { FakeKeychain } from "./made-keychain";

export { refuseRealKeychain } from "./made-keychain";
export type { FakeKeychain } from "./made-keychain";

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
	let marksGroups: boolean | undefined;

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
							marksGroups,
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
		/** Says from now on that it takes the marks of groups. */
		takeGroupMarks: () => void (marksGroups = true),
		/** Ends every credential, as time does. */
		endAll: () => credentials.clear(),
		/** Whether a credential still signs someone in. */
		accepts: (credential: string) => credentials.has(credential),
		/** The paths it was asked for, in order. */
		paths: () => requests.map(({ path }) => path),
	};
}
export type FakeService = Awaited<ReturnType<typeof startService>>;

/** A keychain in a folder, behind stand-ins for both platforms' tools. */
export const makeKeychain = (): FakeKeychain => makeKeychainIn(temporaryFolder());
