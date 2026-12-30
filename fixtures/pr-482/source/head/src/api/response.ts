/** What the API answers: a status code and a JSON body. */
export interface Reply {
	code: number;
	body: Record<string, string | number>;
}

export const success = (body: Reply["body"]): Reply => ({ code: 200, body });

/** For a step that runs again later: `after` is how many milliseconds it waits. */
export const accepted = (body: { status: "retrying"; after: number }): Reply => ({
	code: 202,
	body,
});

export const failure = (code: number, message: string): Reply => ({ code, body: { message } });
