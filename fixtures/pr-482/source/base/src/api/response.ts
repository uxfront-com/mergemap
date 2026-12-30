/** What the API answers: a status code and a JSON body. */
export interface Reply {
	code: number;
	body: Record<string, string | number>;
}

export const success = (body: Reply["body"]): Reply => ({ code: 200, body });

export const failure = (code: number, message: string): Reply => ({ code, body: { message } });
