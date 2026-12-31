import type { Fetch } from "@mergemap/api/client";
import { waitOf } from "@mergemap/api/client";

import type { SignIn } from "./provider";
import { waitText } from "./words";

const SIGN_IN_PAGE = "/sign-in";
const HTTP_TOO_MANY = 429;

/** What this tab keeps of a sign-in. The service refuses some review addresses as a way back. */
const ADDRESS_KEY = "mergemap:sign-in:address";
const STARTED_KEY = "mergemap:sign-in:started";

const notNow = "GitHub or Mergemap couldn't finish the sign-in. Try again in a moment.";
const noAccount =
	"Mergemap couldn't read your account from GitHub. Try again, and allow what GitHub asks.";
const outdated = "This sign-in took too long, or started in another tab. Start it again here.";
const taken = "This GitHub account can't be used here, since its email belongs to another sign-in.";
const setUpWrong = "Sign-in is set up wrong on Mergemap's side, so it can't work right now.";

/** What to say for each code the service sends a failed sign-in back with. */
const messages = {
	sign_in_failed: notNow,
	workspace_unavailable: "Mergemap couldn't make your workspace. Try again in a moment.",
	invalid_callback_request: outdated,
	state_not_found: outdated,
	state_mismatch: outdated,
	no_code: notNow,
	invalid_code: outdated,
	unable_to_get_user_info: noAccount,
	email_not_found:
		"Your GitHub account gave no email address. Add one that's verified on GitHub, then try again.",
	internal_server_error: notNow,
	account_not_linked: taken,
	unable_to_link_account: taken,
	unable_to_create_user: notNow,
	unable_to_create_session: notNow,
	unable_to_update_account: notNow,
	access_denied: "You didn't let Mergemap sign you in, so nothing was shared with it.",
	application_suspended: setUpWrong,
	redirect_uri_mismatch: setUpWrong,
};
const isKnown = (code: string): code is keyof typeof messages => Object.hasOwn(messages, code);

/** What to say for a failed sign-in's code. Anyone can write one into a link, so it's never shown. */
export const signInMessage = (code: string): string =>
	isKnown(code)
		? messages[code]
		: "The sign-in failed for a reason this page doesn't know. Try again.";

const isReviewAddress = (address: string): boolean => address.startsWith("/reviews/");

/**
 * Signs in with GitHub. GitHub always leads back to `/sign-in`, which goes on to the review that was
 * asked for, and only after a sign-in that this tab started. So a session that the service refuses
 * leads there once, and never around in a loop.
 *
 * @param storage Gives the tab's storage. It may throw, as a browser does that blocks it.
 * @param leave Goes to another site's address.
 */
export function gitHubSignIn(
	fetch: Fetch,
	storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">,
	leave: (url: string) => void,
): SignIn {
	/** With no storage the reviewer still signs in, and opens the review's address again. */
	function stored<T>(work: (kept: ReturnType<typeof storage>) => T): T | undefined {
		try {
			return work(storage());
		} catch {
			return undefined;
		}
	}
	return {
		remember(address) {
			stored((kept) => {
				kept.removeItem(STARTED_KEY);
				if (isReviewAddress(address)) {
					kept.setItem(ADDRESS_KEY, address);
				}
			});
		},
		async start() {
			let response: Response;
			let url: unknown;
			try {
				response = await fetch("/api/auth/sign-in/social", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ provider: "github", callbackURL: SIGN_IN_PAGE }),
				});
				({ url } = response.ok ? await response.json() : {});
			} catch (error) {
				throw new Error("Mergemap can't be reached. Check your connection, then try again.", {
					cause: error,
				});
			}
			if (response.status === HTTP_TOO_MANY) {
				throw new Error(`Too many sign-ins were started from here. ${waitText(waitOf(response))}`);
			}
			if (typeof url !== "string" || !URL.canParse(url) || new URL(url).protocol !== "https:") {
				throw new Error(notNow);
			}
			stored((kept) => kept.setItem(STARTED_KEY, "yes"));
			leave(url);
		},
		arrive: (error) =>
			stored((kept) => {
				const isStarted = kept.getItem(STARTED_KEY) !== null;
				kept.removeItem(STARTED_KEY);
				if (!isStarted || error !== undefined) {
					return undefined;
				}
				const address = kept.getItem(ADDRESS_KEY);
				kept.removeItem(ADDRESS_KEY);
				return address !== null && isReviewAddress(address) ? address : "/";
			}),
	};
}
