import { CommandError } from "./error";
import { inLine } from "./share-words";

const CLIENT_ID = "mergemap-cli";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** How long one request may take. */
const TIME_LIMIT_MS = 10_000;
const HTTP_UNAUTHORIZED = 401;
const HTTP_TOO_MANY = 429;
/** The longest wait the service can ask for, about 23 days. A timer takes no longer one. */
const LONGEST_WAIT_S = 2_000_000;
/** The longest a credential can be said to last, about 30 years. */
const LONGEST_LIFETIME_S = 1_000_000_000;

/** An address with nothing after its host and port, in characters that need no escape anywhere. */
const plainOrigin = /^https?:\/\/[\w.:[\]-]+$/;
/** What a keychain's tool takes in one line, with nothing in it that could end the line. */
const plainCredential = /^[\w.~+/=-]{1,1024}$/;
const plainCode = /^[\w-]{1,64}$/;
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The errors the service names, and those that the command makes of any other failure. */
const failures = [
	"authorization_pending",
	"slow_down",
	"rate_limited",
	"access_denied",
	"expired_token",
	"invalid_grant",
	"invalid_client",
	"invalid_request",
	"temporarily_unavailable",
	/** The service refuses the credential, so it has ended. */
	"unauthorized",
	"unreachable",
	/** An answer the command can't use, like a 500. */
	"unexpected",
] as const;
export type Failure = (typeof failures)[number];

/** A request that didn't get what it asked for. */
export class ServiceError extends Error {
	override readonly name = "ServiceError";

	constructor(
		readonly failure: Failure,
		/** The seconds the service asked to wait. */
		readonly retryAfter?: number,
		options?: ErrorOptions,
	) {
		super(`The service's answer was: ${failure}`, options);
	}
}

/** What a person approves in the browser, and what the command waits with. Times are in seconds. */
export interface DeviceCode {
	deviceCode: string;
	userCode: string;
	/** The page to type the code in. */
	page: string;
	/** The page with the code in it. */
	pageWithCode: string;
	lifetime: number;
	interval: number;
}

export interface Grant {
	credential: string;
	/** How many seconds the credential lasts without being used. */
	lifetime: number;
}

export interface Account {
	accountId: string;
	name: string;
	workspaceId: string;
}

/** An account, with what only the service knows of it. */
export interface AccountDetails extends Account {
	workspaceName: string;
}

/** What the command asks of one service. Each call throws a `ServiceError` when it fails. */
export interface Service {
	requestCode(signal: AbortSignal): Promise<DeviceCode>;
	/** The credential, once the person has approved the code. */
	exchange(deviceCode: string): Promise<Grant>;
	account(credential: string, signal: AbortSignal): Promise<AccountDetails>;
	/** Ends a credential. One that has ended already is no error. */
	end(credential: string): Promise<void>;
}

/**
 * The origin of a service's address, which is all an address may hold.
 *
 * @throws CommandError for any other address, and for one that would send a credential in the clear.
 */
export function readAddress(given: string): string {
	const url = URL.parse(given);
	const isOrigin = url !== null && url.href === `${url.origin}/` && plainOrigin.test(url.origin);
	if (!isOrigin) {
		throw new CommandError(
			"The service's address has to be a scheme and a host alone, like https://mergemap.example. Check MERGEMAP_SERVICE.",
		);
	}
	if (url.protocol !== "https:" && !loopback.has(url.hostname)) {
		throw new CommandError(
			`${url.origin} isn't a safe address to sign in to. Use one that starts with https://.`,
		);
	}
	return url.origin;
}

/** What an answer may hold, none of it checked yet. */
interface Body {
	error?: unknown;
	device_code?: unknown;
	user_code?: unknown;
	verification_uri?: unknown;
	verification_uri_complete?: unknown;
	interval?: unknown;
	expires_in?: unknown;
	access_token?: unknown;
	user?: { id?: unknown; name?: unknown; email?: unknown } | null;
	workspace?: { id?: unknown; name?: unknown } | null;
}

/** The body of an answer. One that isn't an object has none of the fields. */
function readBody(text: string): Body {
	try {
		const body: Body | null = JSON.parse(text);
		return body ?? {};
	} catch {
		// Text that isn't JSON gets the same answer as any other wrong body.
		return {};
	}
}

const authorization = (credential: string) => ({ authorization: `Bearer ${credential}` });

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

const isSeconds = (value: unknown, longest: number): value is number =>
	Number.isInteger(value) && Number(value) > 0 && Number(value) <= longest;

/** The failure that an answer names. */
function failureOf(status: number, body: Body): Failure {
	const named = failures.find((failure) => failure === body.error);
	if (named !== undefined) {
		return named;
	}
	if (status === HTTP_TOO_MANY) {
		return "rate_limited";
	}
	return status === HTTP_UNAUTHORIZED ? "unauthorized" : "unexpected";
}

/** Talks to the service at an origin that `readAddress` gave. */
export function connect(origin: string): Service {
	async function call(
		path: string,
		{ signal, headers, ...init }: RequestInit & { signal?: AbortSignal } = {},
	): Promise<Body> {
		const limit = AbortSignal.timeout(TIME_LIMIT_MS);
		let response: Response;
		let text: string;
		try {
			response = await fetch(`${origin}${path}`, {
				...init,
				headers: { accept: "application/json", ...headers },
				// A redirect could take a credential to another origin.
				redirect: "error",
				signal: signal === undefined ? limit : AbortSignal.any([signal, limit]),
			});
			text = await response.text();
		} catch (error) {
			throw new ServiceError("unreachable", undefined, { cause: error });
		}
		const body = readBody(text);
		if (!response.ok) {
			const wait = Number(response.headers.get("retry-after") ?? undefined);
			throw new ServiceError(
				failureOf(response.status, body),
				isSeconds(wait, LONGEST_WAIT_S) ? wait : undefined,
			);
		}
		return body;
	}
	const post = (path: string, body: Record<string, string>, signal?: AbortSignal): Promise<Body> =>
		call(path, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
			signal,
		});

	/** A page's address, which has to be the service's own. */
	function readPage(given: unknown): string {
		const page = isText(given) ? URL.parse(given) : null;
		if (page === null) {
			throw new ServiceError("unexpected");
		}
		if (page.origin !== origin) {
			throw new CommandError(
				`The service at ${origin} sent a sign-in page on another address, ${page.origin}, so the sign-in was stopped. Check MERGEMAP_SERVICE.`,
			);
		}
		return page.href;
	}

	return {
		async requestCode(signal) {
			const body = await post("/api/auth/device/code", { client_id: CLIENT_ID }, signal);
			const { device_code: deviceCode, user_code: userCode, interval, expires_in: lifetime } = body;
			if (
				!isText(deviceCode) ||
				!isText(userCode) ||
				!plainCode.test(userCode) ||
				!isSeconds(interval, LONGEST_WAIT_S) ||
				!isSeconds(lifetime, LONGEST_WAIT_S)
			) {
				throw new ServiceError("unexpected");
			}
			return {
				deviceCode,
				userCode,
				page: readPage(body.verification_uri),
				pageWithCode: readPage(body.verification_uri_complete),
				lifetime,
				interval,
			};
		},
		async exchange(deviceCode) {
			const { access_token: credential, expires_in: lifetime } = await post(
				"/api/auth/device/token",
				{ grant_type: DEVICE_GRANT, device_code: deviceCode, client_id: CLIENT_ID },
			);
			if (
				!isText(credential) ||
				!plainCredential.test(credential) ||
				!isSeconds(lifetime, LONGEST_LIFETIME_S)
			) {
				throw new ServiceError("unexpected");
			}
			return { credential, lifetime };
		},
		async account(credential, signal) {
			const body = await call("/api/v1/me", { headers: authorization(credential), signal });
			const { id: accountId, name, email } = body.user ?? {};
			const { id: workspaceId, name: workspaceName } = body.workspace ?? {};
			// Someone can have no name at GitHub.
			const shown = isText(name) ? name : email;
			if (!isText(accountId) || !isText(shown) || !isText(workspaceId)) {
				throw new ServiceError("unexpected");
			}
			return {
				accountId,
				name: inLine(shown),
				workspaceId,
				workspaceName: isText(workspaceName) ? inLine(workspaceName) : "your workspace",
			};
		},
		async end(credential) {
			try {
				await call("/api/auth/sign-out", { method: "POST", headers: authorization(credential) });
			} catch (error) {
				if (!(error instanceof ServiceError && error.failure === "unauthorized")) {
					throw error;
				}
			}
		},
	};
}
