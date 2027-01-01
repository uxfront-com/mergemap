import type { ApiError } from "@mergemap/contracts";
import type { Context } from "hono";

/** Answers an error as the contract's `api-error` record. */
export const refuse = (
	c: Context,
	status: 400 | 401 | 404 | 409 | 413 | 500,
	error: ApiError,
): Response => c.json(error, status);

/** The error the review API gives for whatever is unknown, so no answer says which part is. */
export const nothingFound: ApiError = { code: "not_found", message: "Nothing was found here." };

export const notFound = (c: Context): Response => refuse(c, 404, nothingFound);
