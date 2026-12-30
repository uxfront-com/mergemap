import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const SECRET_BYTES = 32;

/** A secret nobody can guess, safe in an address and in a cookie. */
export const newSecret = (): string => randomBytes(SECRET_BYTES).toString("base64url");

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

/** Compares a secret in a time that says nothing about it, its length included. */
export const isSecret = (secret: string, given: string | undefined): boolean =>
	timingSafeEqual(digest(secret), digest(given ?? "")) && given !== undefined;

const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);

/** The parts of a request that say where it comes from. */
export interface Origin {
	method: string;
	host: string | undefined;
	origin: string | undefined;
}

/**
 * Whether a request comes from this server's own page or from a person who follows a link. A page of
 * another site can send requests here, also under a name of its own that leads to this machine.
 *
 * @param authority The address the server listens at, like `127.0.0.1:4321`.
 */
export function isOwn({ method, host, origin }: Origin, authority: string): boolean {
	if (host !== authority) {
		return false;
	}
	return origin === undefined ? readMethods.has(method) : origin === `http://${authority}`;
}

/** Whether a browser only fetches this ahead of a click that may never come. */
export const isPrefetch = (header: (name: string) => string | undefined): boolean =>
	["sec-purpose", "purpose", "x-moz"].some((name) => header(name)?.includes("prefetch"));
