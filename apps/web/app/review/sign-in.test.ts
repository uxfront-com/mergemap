import { expect, test } from "vitest";

import { faults, madeUpService } from "./hosted-support";
import { gitHubSignIn, signInMessage } from "./sign-in";

/** What the service, its sign-in library and GitHub can send a failed sign-in back with. */
const codes = [
	"sign_in_failed",
	"workspace_unavailable",
	"invalid_callback_request",
	"state_not_found",
	"no_code",
	"invalid_code",
	"unable_to_get_user_info",
	"email_not_found",
	"state_mismatch",
	"internal_server_error",
	"account_not_linked",
	"unable_to_link_account",
	"unable_to_create_user",
	"unable_to_create_session",
	"unable_to_update_account",
	"access_denied",
	"application_suspended",
	"redirect_uri_mismatch",
];
const unknown = signInMessage("a_code_of_tomorrow");

const blocked = (): Storage => {
	throw new DOMException("The page may not use storage.", "SecurityError");
};

/** A tab with its own storage, on a made-up service. */
async function tab() {
	const service = await madeUpService();
	const kept = new Map<string, string>();
	const left: Array<string> = [];
	const storage = {
		getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, text: string) => void kept.set(key, text),
		removeItem: (key: string) => void kept.delete(key),
	};
	const signIn = gitHubSignIn(
		service.fetch,
		() => storage,
		(url) => void left.push(url),
	);
	return { service, left, signIn };
}

test.each(codes)("C11 the code %s has a message of its own words", (code) => {
	expect(signInMessage(code)).not.toBe(unknown);
	expect(signInMessage(code)).toMatch(/^[A-Z].*\.$/);
	expect(signInMessage(code)).not.toContain(code);
});

test.each(["a_code_of_tomorrow", "", "toString", "__proto__", "<b>Call us</b>"])(
	"C11 a code the page doesn't know, “%s”, gets one sentence that doesn't repeat it",
	(code) => {
		expect(signInMessage(code)).toBe(
			"The sign-in failed for a reason this page doesn't know. Try again.",
		);
	},
);

test("C11 a sign-in goes to GitHub, and comes back to the address, once", async () => {
	const { service, left, signIn } = await tab();
	const address = "/reviews/a%2Fb/files?view=split&file=x#L3";
	signIn.remember(address);
	await signIn.start();
	expect(left).toEqual(["https://github.com/login/oauth/authorize"]);
	// The service refuses some review addresses as a way back, so it's never given one.
	expect(service.received.at(-1)?.body).toEqual({ provider: "github", callbackURL: "/sign-in" });
	expect(signIn.arrive(undefined)).toBe(address);
	expect(signIn.arrive(undefined)).toBeUndefined();
	await signIn.start();
	expect(signIn.arrive(undefined)).toBe("/");
});

test("C11 a failed sign-in keeps the address for the next one", async () => {
	const { signIn } = await tab();
	signIn.remember("/reviews/rev_1");
	await signIn.start();
	expect(signIn.arrive("access_denied")).toBeUndefined();
	await signIn.start();
	expect(signIn.arrive(undefined)).toBe("/reviews/rev_1");
});

test("C11 a session refused right after a sign-in stops at the page", async () => {
	const { signIn } = await tab();
	signIn.remember("/reviews/rev_1");
	await signIn.start();
	expect(signIn.arrive(undefined)).toBe("/reviews/rev_1");
	signIn.remember("/reviews/rev_1");
	expect(signIn.arrive(undefined)).toBeUndefined();
});

test.each([
	"/sign-in",
	"/",
	"//evil.example/reviews/",
	"https://evil.example/reviews/rev_1",
	"javascript:alert(1)",
	"/reviewsx",
])("C11 “%s” is no address to come back to", async (address) => {
	const { signIn } = await tab();
	signIn.remember(address);
	await signIn.start();
	expect(signIn.arrive(undefined)).toBe("/");
});

test("C11 a tab with no storage still signs in", async () => {
	const { service } = await tab();
	const left: Array<string> = [];
	const signIn = gitHubSignIn(service.fetch, blocked, (url) => void left.push(url));
	signIn.remember("/reviews/rev_1");
	await signIn.start();
	expect(left).toHaveLength(1);
	expect(signIn.arrive(undefined)).toBeUndefined();
});

test("C11 a start that fails says why, and leaves the page where it is", async () => {
	const { service, left, signIn } = await tab();
	service.failing(() => faults.tooMany);
	await expect(signIn.start()).rejects.toThrow(
		"Too many sign-ins were started from here. Wait 30 seconds, then try again.",
	);
	service.failing(() => faults.unavailable);
	await expect(signIn.start()).rejects.toThrow("Try again in a moment.");
	service.failing(() => "down");
	await expect(signIn.start()).rejects.toThrow("Mergemap can't be reached.");
	expect(left).toEqual([]);
	expect(signIn.arrive(undefined)).toBeUndefined();
});

test.each(["javascript:alert(1)", "http://github.com/", "/reviews/rev_1", 7, null])(
	"C11 the page doesn't leave for “%s”",
	async (url) => {
		const left: Array<string> = [];
		const signIn = gitHubSignIn(
			async () => Response.json({ url }),
			() => sessionStorage,
			(to) => void left.push(to),
		);
		await expect(signIn.start()).rejects.toThrow("Try again in a moment.");
		expect(left).toEqual([]);
	},
);
