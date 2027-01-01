import { expect, test } from "vitest";

import { temporaryStore } from "./store-support";
import {
	act,
	behaviorOn,
	commentOn,
	decide,
	exampleManifest,
	standIn,
	summaryOf,
	syncTo,
} from "./test-support";
import { reviewerTextProblem, textProblem } from "./text";
import type { TextProblem } from "./text";

/** Put together here, so that no scanner takes one for a real secret. */
const token = (start: string, rest: string): string => `${start}${rest}`;
const letters = "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5";

/** Each text, the secret in it, and the kind it's found as. */
const secrets: Array<[text: string, secret: string, kind: TextProblem]> = [
	[`Use ${token("ghp", `_${letters}`)} here`, letters, "holds-an-access-token"],
	[token("-----BEGIN OPENSSH ", "PRIVATE KEY-----"), "PRIVATE KEY", "holds-a-private-key"],
	[token("Authorization: Bearer ", letters), letters, "holds-an-authorization-header"],
	[token("AKIA", "ABCDEFGH12345678"), "ABCDEFGH12345678", "holds-an-access-token"],
	["the password is hunter2hunter2", "hunter2", "holds-a-password"],
	["the password is: hunter2", "hunter2", "holds-a-password"],
	["password: hunter2", "hunter2", "holds-a-password"],
	["dbPassword: hunter2hunter2", "hunter2", "holds-a-password"],
	["DB_PASSWORD=correct-horse-9", "correct-horse-9", "holds-a-password"],
	["DB_PASS=correct-horse-9", "correct-horse-9", "holds-a-password"],
	["dbPass: 'hunter2'", "hunter2", "holds-a-password"],
	['password === "hunter2"', "hunter2", "holds-a-password"],
	['config["password"] = "hunter2"', "hunter2", "holds-a-password"],
	[String.raw`{\"password\": \"hunter2\"}`, "hunter2", "holds-a-password"],
	["**Password:** `hunter2`", "hunter2", "holds-a-password"],
	['api_key: "q8Zk2LmN9"', "q8Zk2LmN9", "holds-a-secret"],
	["token: 'abc12345'", "abc12345", "holds-a-secret"],
	['clientSecret: "abc12345xyz"', "abc12345xyz", "holds-a-secret"],
	['authToken = "abc12345xyz"', "abc12345xyz", "holds-a-secret"],
	['client_secret => "abc12345xyz"', "abc12345xyz", "holds-a-secret"],
	["AWS_SECRET_ACCESS_KEY=abcd1234efgh", "abcd1234efgh", "holds-a-secret"],
	["postgres://ada:pw@host/db", "ada:pw", "holds-a-credential-in-an-address"],
	["https://example.test/?access_token=abc123def456", "abc123def456", "holds-a-secret"],
];

test.each(secrets)("C4 %j stays on the machine", async (text, secret, kind) => {
	const store = await temporaryStore();
	const hosted = await standIn();
	const manifest = await exampleManifest({
		path: `src/${text}`,
		reference: text,
		systemId: text,
		systemName: text,
		rootPath: text,
	});
	await act(store, manifest, commentOn(manifest, `Look: ${text}`), decide(text));

	const result = await syncTo(hosted, store, manifest);

	expect(summaryOf(result.items)).toEqual([
		"snap_local synced",
		`op_1 restricted ${kind}`,
		`op_2 restricted ${kind}`,
	]);
	expect(hosted.bodies()).not.toContain(JSON.stringify(secret).slice(1, -1));
	expect(JSON.stringify(result)).not.toContain(secret);
	expect((await store.pending.list()).actions).toHaveLength(2);

	const [sent] = hosted.manifests();
	expect(sent?.files[0]).toMatchObject({ oldPath: "withheld/file-1", newPath: "withheld/file-1" });
	expect(sent?.edges[1]?.target).toEqual({ kind: "unresolved", reference: "withheld-reference" });
	expect(sent?.systems[0]).toEqual({ id: "withheld-system-1", name: "Withheld system 1" });
});

const value = token("k7Qx9Lm2", "Vt5Rw8Zpa");
const word = token("corvantedul", "mspire");

/** What a reviewer writes in a sentence, with a space in the name or letters only in the value. */
const written: Array<[text: string, secret: string, kind: TextProblem]> = [
	[`api key is ${value}`, value, "holds-a-secret"],
	[`api key: ${value}`, value, "holds-a-secret"],
	[`access key is ${value}`, value, "holds-a-secret"],
	[`token ${value}`, value, "holds-a-secret"],
	[`the password is ${word}`, word, "holds-a-password"],
	[`private key is ${value}`, value, "holds-a-secret"],
	[`api_key is ${value}`, value, "holds-a-secret"],
	[`secret is ${value}`, value, "holds-a-secret"],
	// Beside the planted ones.
	[`The secret key is \`${value}\`.`, value, "holds-a-secret"],
	[`The **API key** is **${value}**, for now.`, value, "holds-a-secret"],
	[`The signing key is\n${value}`, value, "holds-a-secret"],
	[`The password is password: ${word}`, word, "holds-a-password"],
	[`PASSPHRASE: ${word.toUpperCase()}`, word.toUpperCase(), "holds-a-password"],
	[`The token is "${word}"`, word, "holds-a-secret"],
	[`accessToken ${value}`, value, "holds-a-secret"],
	[`authtoken is ${word}`, word, "holds-a-secret"],
	[`The token is (${value})`, value, "holds-a-secret"],
	[`The token = ${word[0]?.toUpperCase()}${word.slice(1)}`, word.slice(1), "holds-a-secret"],
	[`The token ${token("a1b2c3", "d4e5f6")} is old`, "a1b2c3", "holds-a-secret"],
];

test.each(written)(
	"%j is sent in no comment, decision or description",
	async (text, secret, kind) => {
		const store = await temporaryStore();
		const hosted = await standIn();
		const manifest = await exampleManifest();
		await act(store, manifest, commentOn(manifest, `Look: ${text}`), decide(text));

		const result = await syncTo(hosted, store, manifest, {
			behaviorChanges: [
				behaviorOn(manifest, { proposedText: text }),
				behaviorOn(manifest, { sectionId: "last", proposedText: `It is paid once.\n${text}` }),
			],
		});

		expect(summaryOf(result.items)).toEqual([
			"snap_local synced",
			`op_1 restricted ${kind}`,
			`op_2 restricted ${kind}`,
		]);
		const kept = result.items[0]?.withheld?.filter(({ field }) => field === "behaviorChange");
		expect(kept?.map(({ reason }) => reason)).toEqual(["secret", "secret"]);
		expect(hosted.manifests()).toHaveLength(1);
		expect(hosted.bodies()).not.toContain(secret);
	},
);

test.each([
	"password",
	"passwd",
	"passphrase",
	"passcode",
	"pwd",
	"secret",
	"token",
	"tokens",
	"credential",
	"credentials",
	...["api", "access", "private", "signing", "encryption", "secret"].map((name) => `${name} key`),
	"api-key",
	"api_key",
	"apikey",
])("the name %j is known before a value of letters only", (name) => {
	for (const text of [`the ${name} is ${word}`, `${name}: ${word}`, `\`${name}\` = "${word}"`]) {
		expect(reviewerTextProblem(text), text).toMatch(/^holds-a-(?:password|secret)$/);
	}
});

test.each([
	"The token expires after an hour",
	"The password is required",
	"The API key is missing",
	"The password is misconfigured here",
	"The private key is base64-encoded.",
	"The encryption key is AES-256-GCM.",
	"The signing key is RSA-2048.",
	"A token bucket limits each caller",
	"The token sha256-hashed stays",
	"API key: see the runbook",
	"The secret key is rotated every 90 days",
	"The token is case-insensitive",
	"The token is 1767225600 in seconds",
	"The token is v2beta1",
	"The token is swordfish",
	"The token is JavaScriptCore",
	"The token src/auth2/session3/login is gone",
	"The token v2alpha1bet is gone",
	"The token refreshes2024 is gone",
])("the sentence %j is sent, in a comment and in a description", (text) => {
	expect(reviewerTextProblem(text)).toBeUndefined();
	expect(textProblem("behavior", text)).toBeUndefined();
});

test("a comment written again without its secret is shared, and the secret never is", async () => {
	const store = await temporaryStore();
	const hosted = await standIn();
	const manifest = await exampleManifest();
	await act(store, manifest, commentOn(manifest, `the password is ${word}`));
	for (const run of [1, 2]) {
		const { items } = await syncTo(hosted, store, manifest);
		expect(summaryOf(items).slice(1), `run ${run}`).toEqual(["op_1 restricted holds-a-password"]);
	}

	const again = "The password is in the vault.";
	const removal = { kind: "remove-comment", commentId: "comment_1" } as const;
	await act(store, manifest, removal, commentOn(manifest, again, "comment_2"));
	await syncTo(hosted, store, manifest);

	const sent = (await hosted.events()).map(({ action }) => "body" in action && action.body);
	expect(sent).toEqual([again]);
	expect(hosted.bodies()).not.toContain(word);
});

test("C4 harmless sentences are sent", async () => {
	const harmless = [
		"The token is refreshed after 30 minutes.",
		"This password: field should be required.",
		"Why is token: string here?",
		"Is the token is valid check needed?",
		"password: string",
		"maxTokens: 128000 is too low",
		"The second pass: 3 files changed",
		"The compass: north2south",
		"sha a7d9d9aca163a2483675429f92a6c515bac0cc1a",
		"Use `secret = process.env.AUTH_SECRET`",
		"https://example.com:8080/a@b",
	];
	const store = await temporaryStore();
	const hosted = await standIn();
	const manifest = await exampleManifest();
	await act(
		store,
		manifest,
		...harmless.map((text, index) => commentOn(manifest, text, `comment_${index}`)),
	);

	await syncTo(hosted, store, manifest);

	const bodies = (await hosted.events()).map(({ action }) => "body" in action && action.body);
	expect(bodies).toEqual(harmless);
});

const KIB = 1024;
const filled = (part: string): string =>
	part.repeat(Math.ceil((256 * KIB) / part.length)).slice(0, 256 * KIB);

/** How long the check of a text takes, in milliseconds. */
function timeOf(check: () => void): number {
	const start = performance.now();
	check();
	return performance.now() - start;
}

test.each([
	"a.",
	"-",
	"eyJ",
	"-eyJ",
	"password",
	"password=",
	"token:",
	"secret is ",
	"bearer ",
	"a://b:",
	"-----BEGIN A",
	" ",
	"pass",
	"password*",
	"password: ",
	"api_key",
	"://",
	"api key ",
	"api   ",
	"token ",
	"tokens: ",
	"token a1-",
	"token 1aaaaaaaaaaaaaaaa",
	"pwd=",
	"the password is ",
	"password is aaaaaaaaaaaaaa",
	"secret is a-",
])("C4 the check of 256 KiB of %j takes under a second", (part) => {
	expect(timeOf(() => void reviewerTextProblem(filled(part)))).toBeLessThan(1000);
});

test("C4 a text that is too long is withheld before any pattern reads it", () => {
	const name = "a.".repeat(256 * KIB);
	expect(timeOf(() => expect(textProblem("name", name)).toBe("too-long"))).toBeLessThan(1000);
	expect(textProblem("name", "a".repeat(200))).toBeUndefined();
	expect(textProblem("name", "a".repeat(201))).toBe("too-long");
	expect(textProblem("reference", "a".repeat(500))).toBeUndefined();
	expect(textProblem("reference", "a".repeat(501))).toBe("too-long");
	expect(textProblem("path", "a".repeat(4096))).toBeUndefined();
	expect(textProblem("path", "a".repeat(4097))).toBe("too-long");
	expect(reviewerTextProblem("a".repeat(256 * KIB))).toBeUndefined();
	expect(reviewerTextProblem("a".repeat(256 * KIB + 1))).toBe("too-long");
});
