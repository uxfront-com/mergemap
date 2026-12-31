import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { chromium } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";

import { makeKeychainIn, refuseRealKeychain } from "../../apps/cli/src/made-keychain";
import type { FakeKeychain } from "../../apps/cli/src/made-keychain";
import type { SnapshotManifest } from "../../packages/contracts/src";
import { startCommand, startInTerminal } from "../command";
import type { Case, Settings } from "./cases";
import {
	accessProblems,
	clockProblems,
	coldProblems,
	hostProblems,
	patchProblems,
	pathProblems,
	pathsOf,
	printedMs,
	SESSION_FILE,
} from "./checks";
import type { Row } from "./checks";
import type { Run } from "./results";
import { changedPaths, checkOut, patchRows, renames } from "./source";
import type { Workplace } from "./workplace";

/** How long after the yes a wait gives up. It's far past the target, so a slow run keeps its time. */
const RUN_LIMIT_MS = 180_000;
/** How long the command may take to end once it's told to. */
const END_LIMIT_MS = 3000;
/** How long a recorded run shows the useful view and the page it ends on, so a person can see them. */
const SHOWN_MS = 2000;
const HOSTS_HOOK = join(import.meta.dirname, "hosts.mjs");
const VIEWPORT = { width: 1440, height: 900 };

/** Someone who is signed in to the service. */
interface Person {
	/** The data folder that holds the sign-in. */
	data: string;
	accountId: string;
	workspaceId: string;
	credential: string;
}

/** What every run of a command shares. */
export interface Stage {
	workplace: Workplace;
	settings: Settings;
	/** The fetched repository. */
	source: string;
	keychain: FakeKeychain;
	reviewer: Person;
	/** Can read the repository on GitHub, and is in another workspace. */
	outsider: Person;
}

function environment(
	{ settings, keychain }: Pick<Stage, "settings" | "keychain">,
	data: string,
	hosts?: string,
): NodeJS.ProcessEnv {
	const path = [keychain.bin, process.env.PATH].join(delimiter);
	refuseRealKeychain(path, keychain);
	return {
		...process.env,
		PATH: path,
		MERGEMAP_HOME: data,
		MERGEMAP_SERVICE: settings.service,
		...(hosts !== undefined && { MERGEMAP_COLD_HOSTS: hosts }),
	};
}

/** Signs one person in, into a data folder of their own. Whoever approves decides who that is. */
async function signIn(
	stage: Pick<Stage, "workplace" | "settings" | "keychain">,
	who: string,
	data: string,
	say: (line: string) => void,
): Promise<Person> {
	mkdirSync(data);
	const before = new Set(stage.keychain.secrets());
	const command = startCommand({
		cwd: data,
		args: ["sign-in", "--no-open"],
		env: environment(stage, data),
	});
	const end = stage.workplace.owns(() => void command.child.kill("SIGKILL"));
	try {
		const [, page, code] = await command.printed(/Open (\S+) and enter the code (\S+)\r?\n/);
		say(`Sign in the ${who}: open ${page} and enter the code ${code}`);
		// The code expires by itself, which ends the command.
		const { code: exitCode, output } = await command.ended();
		const credential = stage.keychain.secrets().find((secret) => !before.has(secret));
		if (exitCode !== 0 || credential === undefined) {
			throw new Error(`The ${who} wasn't signed in. The command printed:\n${output}`);
		}
		const { accountId, workspaceId } = JSON.parse(readFileSync(join(data, SESSION_FILE), "utf8"));
		return { data, accountId, workspaceId, credential };
	} finally {
		await end();
	}
}

/** Signs both people in, before the first run. */
export async function prepareStage(
	settings: Settings,
	source: string,
	workplace: Workplace,
	say: (line: string) => void,
): Promise<Stage> {
	const { folder } = workplace;
	const keys = join(folder, "keychain");
	mkdirSync(keys);
	const stage = { workplace, settings, source, keychain: makeKeychainIn(keys) };
	// The credentials go first, whatever else takes its time to end.
	workplace.owns(stage.keychain.empty);
	const reviewer = await signIn(stage, "reviewer", join(folder, "reviewer"), say);
	const outsider = await signIn(stage, "outsider", join(folder, "outsider"), say);
	if (reviewer.accountId === outsider.accountId || reviewer.workspaceId === outsider.workspaceId) {
		throw new Error("The reviewer and the outsider have to be two people, each in a workspace.");
	}
	return { ...stage, reviewer, outsider };
}

/** When the page first showed each part, in ms of the machine's clock. */
interface Seen {
	map?: number;
	patch?: number;
}
declare global {
	interface Window {
		coldStart: Seen;
	}
}

/** Looks once a frame, inside the page, for a map with a point and for a line of the diff. */
function watchPage(): void {
	const seen: Seen = {};
	window.coldStart = seen;
	const look = (): void => {
		const canvas = document.querySelector<HTMLCanvasElement>(".impact-map-stage > canvas");
		if (
			seen.map === undefined &&
			canvas?.width &&
			canvas.height &&
			document.querySelector(".impact-map-point")
		) {
			const { width, height } = canvas;
			const pixels = canvas.getContext("2d")?.getImageData(0, 0, width, height).data;
			// Every fourth byte is a pixel's opacity, and an empty canvas has none.
			if (pixels?.some((byte, index) => index % 4 === 3 && byte > 0)) {
				seen.map = Date.now();
			}
		}
		if (seen.patch === undefined && document.querySelector("tr[data-line]")) {
			seen.patch = Date.now();
		}
		if (seen.map === undefined || seen.patch === undefined) {
			requestAnimationFrame(look);
		}
	};
	requestAnimationFrame(look);
}

/** The lines of the diff on the page. */
const shownRows = (page: Page): Promise<Array<Row>> =>
	page.locator("tr[data-line]").evaluateAll((rows) =>
		rows.map((row): Row => {
			const [old, next] = [...row.querySelectorAll(".code-number")].map(
				(cell) => cell.textContent?.trim() ?? "",
			);
			const sign = row.querySelector(".code-sign")?.textContent?.trim() ?? "";
			const text = row.querySelector(".code-text > code")?.textContent ?? "";
			// The page writes a true minus sign, and Git a hyphen.
			return [old ?? "", next ?? "", sign === "\u2212" ? "-" : sign, text];
		}),
	);

/** The IDs of the files that Tree lists. */
async function shownFiles(page: Page, address: URL): Promise<Array<string>> {
	address.searchParams.set("view", "tree");
	await page.goto(address.href);
	const rows = page.getByRole("tree", { name: "Changed files" }).locator("[data-file]");
	await rows.first().waitFor();
	return rows.evaluateAll((files) => files.map((file) => file.getAttribute("data-file") ?? ""));
}

/** Asks the service for the review, a line of its snapshot and its first patch, as each person. */
async function askForReview(
	{ settings: { service, pinned }, reviewer, outsider }: Stage,
	projectName: string,
	first: { path: string; side: "old" | "new"; line: number },
): Promise<NonNullable<Run["access"]>> {
	const send = (person: Person, path: string, body?: unknown) =>
		fetch(`${service}/api/v1${path}`, {
			method: body === undefined ? "GET" : "POST",
			headers: {
				authorization: `Bearer ${person.credential}`,
				...(body !== undefined && { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(RUN_LIMIT_MS),
		});
	const read = async (path: string, body?: unknown) => {
		const response = await send(reviewer, path, body);
		if (!response.ok) {
			throw new Error(`The service answered ${response.status} to the reviewer at ${path}.`);
		}
		return response.json();
	};
	const { projects }: { projects: Array<{ id: string; name: string }> } = await read(
		`/workspaces/${reviewer.workspaceId}/projects`,
	);
	const project = projects.find(({ name }) => name === projectName);
	if (project === undefined) {
		throw new Error(`The service has no project named ${projectName}.`);
	}
	// Binding and pinning again give what the command already made.
	const binding = await read(`/projects/${project.id}/repositories`, {
		provider: "github",
		repository: pinned.repository,
	});
	const { reviewId } = await read(`/projects/${project.id}/comparisons`, {
		projectRepositoryId: binding.id,
		pullNumber: pinned.pull,
	});
	// The service has file IDs of its own.
	const { manifest }: { manifest: SnapshotManifest } = await read(`/reviews/${reviewId}`);
	const file = manifest.files.find(({ oldPath, newPath }) => (newPath ?? oldPath) === first.path);
	if (file === undefined) {
		throw new Error(`The review on the service has no ${first.path}.`);
	}
	const inSnapshot = `/snapshots/${manifest.snapshotId}/files/${file.fileId}`;
	const paths = [
		`/reviews/${reviewId}`,
		`${inSnapshot}/anchor?review=${reviewId}&side=${first.side}&line=${first.line}`,
		`${inSnapshot}/patch?review=${reviewId}`,
	];
	const statuses = (person: Person) =>
		Promise.all(paths.map(async (path) => (await send(person, path)).status));
	return { reviewer: await statuses(reviewer), outsider: await statuses(outsider) };
}

type Terminal = ReturnType<typeof startInTerminal>;

/** Waits for the end of a command that was told to end, and makes sure of it. */
async function endCommand(command: Terminal): Promise<void> {
	const stopped = command.stop();
	await Promise.race([stopped, sleep(END_LIMIT_MS, undefined, { ref: false })]);
	command.kill();
}

/** Every path in a folder, or none when there's no folder. */
const pathsIn = (folder: string): Array<string> =>
	existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String) : [];
const linesOf = (path: string): Array<string> =>
	existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : [];
/** Each host once, with this machine's own under one name. */
const hostsIn = (reached: Array<string>): Array<string> =>
	[...new Set(reached.map((host) => (host === "::1" ? "localhost" : host)))].sort();
const messageOf = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);
const equalOr = (problems: Array<string>) => (problems.length === 0 ? "equal" : problems);

/** Everything on the page once the clock has stopped, each part held to what Git says. */
async function checkPage(
	page: Page,
	manifest: SnapshotManifest,
	{ source, pinned }: { source: string; pinned: Case },
	run: Run,
): Promise<{ path: string; side: "old" | "new"; line: number }> {
	const address = page.url();
	const rows = await shownRows(page);
	const files = new Map(manifest.files.map((file) => [file.fileId, file]));
	const fileOf = (id: string | null) => {
		const file = files.get(id ?? "");
		if (file === undefined) {
			throw new Error(`The page names a file that its review doesn't have: ${id}`);
		}
		return file;
	};

	const first = fileOf(new URL(address).searchParams.get("file"));
	const firstPaths = [first.oldPath, first.newPath].filter((path) => path !== null);
	const patch = patchProblems(rows, patchRows(source, pinned, firstPaths));
	run.patch = equalOr(patch);

	// The map has to answer, and not only be drawn.
	await page.locator(".impact-map-point:not(.is-outside)").first().click();
	await page.waitForURL(/scope=system/);

	const shown = (await shownFiles(page, new URL(address))).map(fileOf);
	const paths = pathProblems(shown.flatMap(pathsOf), changedPaths(source, pinned));
	run.paths = equalOr(paths);
	const whole = new Set(shown.map(({ oldPath, newPath }) => `${oldPath} > ${newPath}`));
	run.splitRenames = renames(source, pinned).filter((rename) => !whole.has(rename));
	run.failures.push(...patch, ...paths);

	const [old = "", next = ""] = rows[0] ?? [];
	return {
		path: first.newPath ?? first.oldPath ?? "",
		...(next === "" ? { side: "old", line: Number(old) } : { side: "new", line: Number(next) }),
	};
}

/** Answers the command's questions with a new project, which no review was shared to before. */
async function nameProject({ printed, answer }: Terminal, name: string): Promise<void> {
	// A workspace with projects lists them, and the last choice is a new one.
	const [, choice] = await printed(/Name the first one \[.*?\]: |(\d+)\. A new project/);
	if (choice !== undefined) {
		await answer(/Type its number: /, choice);
	}
	await answer(/Name the (?:first one|new project) \[.*?\]: /, name);
}

/** Opens the link, and waits until the page has shown its map and its first patch. */
async function openReview(
	page: Page,
	link: string,
	left: () => number,
): Promise<{ manifest: SnapshotManifest } & Required<Seen>> {
	await page.addInitScript(watchPage);
	const served = page.waitForResponse(
		(response) => /\/api\/v1\/reviews\/[^/]+$/.test(response.url()),
		{ timeout: left() },
	);
	// When the page can't open, its own error is the one to tell.
	served.catch(() => {});
	await page.goto(link, { timeout: left() });
	const { manifest } = await (await served).json();
	await page.waitForFunction(
		() => window.coldStart.map !== undefined && window.coldStart.patch !== undefined,
		undefined,
		{ timeout: left() },
	);
	const { map, patch } = await page.evaluate(() => window.coldStart);
	if (map === undefined || patch === undefined) {
		throw new Error("The page lost the moments of its map and its first patch.");
	}
	return { manifest, map, patch };
}

export interface Played {
	run: Run;
	/** Chrome's own name and version, once it was up. */
	browser?: string;
}

/**
 * Plays one cold run. Nothing it meets is thrown: what went wrong is in the run's failures, beside
 * the times it reached.
 *
 * @param video Where a recording of the browser goes, when there is one.
 */
export async function playRun(stage: Stage, number: number, video?: string): Promise<Played> {
	const { workplace, settings, source, reviewer } = stage;
	const { pinned, service } = settings;
	const run: Run = { number, failures: [], hosts: { command: [], page: [] } };
	const played: Played = { run };
	const folder = join(workplace.folder, `run-${number}`);
	const [data, profile] = [join(folder, "data"), join(folder, "profile")];
	const [checkout, hosts] = [join(folder, "checkout"), join(folder, "hosts")];
	let command: Terminal | undefined;
	let launching: Promise<BrowserContext> | undefined;
	// The folder goes last, since Chrome and the command write to it until they have ended.
	const clear = workplace.owns(async () => {
		try {
			// An interrupt can come while Chrome is on its way up. A launch that failed is told below.
			const context = await launching?.catch(() => undefined);
			// The file is whole only once the context is closed.
			const recording = context?.pages()[0]?.video();
			await context?.close();
			if (video !== undefined && recording) {
				copyFileSync(await recording.path(), video);
			}
		} catch (error) {
			run.failures.push(messageOf(error));
		}
		if (command !== undefined) {
			await endCommand(command);
		}
		rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	});
	try {
		mkdirSync(folder);
		mkdirSync(data);
		copyFileSync(join(reviewer.data, SESSION_FILE), join(data, SESSION_FILE));
		checkOut(source, checkout, pinned);
		const warm = coldProblems(pathsIn(data), pathsIn(profile));
		if (warm.length > 0) {
			throw new Error(warm.join(" "));
		}

		command = startInTerminal({
			cwd: checkout,
			args: ["--no-open", "--pull", String(pinned.pull)],
			env: environment(stage, data, hosts),
			nodeOptions: ["--import", HOSTS_HOOK],
		});
		const { printed, answer } = command;
		const project = `Cold start ${number} of ${new Date().toISOString()}`;
		await nameProject(command, project);
		await printed(/Share this review, and later ones from this checkout\? \[y\/N\] /);

		const start = Date.now();
		const left = () => Math.max(1, start + RUN_LIMIT_MS - Date.now());
		const since = () => Date.now() - start;
		await answer(/Share this review/, "y");

		const shared = printed(/The review is shared\./, RUN_LIMIT_MS).then(since);
		// It's awaited last, and an earlier failure must not leave its own unheard.
		shared.catch(() => {});
		const [, analysis = ""] = await printed(/Analysis: ([^\r\n]+)\r?\n/, left());
		run.indexedMs = since();
		run.analysisMs = printedMs(analysis);
		const link = await command.link(left());
		run.linkMs = since();

		launching = chromium.launchPersistentContext(profile, {
			channel: "chrome",
			headless: true,
			viewport: VIEWPORT,
			timeout: left(),
			// The workplace ends Chrome. If Playwright closes it on the same signal, neither one returns.
			handleSIGHUP: false,
			handleSIGINT: false,
			handleSIGTERM: false,
			...(video !== undefined && { recordVideo: { dir: join(folder, "video"), size: VIEWPORT } }),
		});
		const context = await launching;
		run.chromeMs = since();
		context.setDefaultTimeout(RUN_LIMIT_MS);
		const reached: Array<string> = [];
		context.on("request", (request) => {
			// An address inside the page, like a worker's `blob:`, has no host.
			reached.push(...[new URL(request.url()).hostname].filter(Boolean));
			run.hosts.page = hostsIn(reached);
		});
		const page = context.pages()[0] ?? (await context.newPage());
		const errors: Array<string> = [];
		page.on("pageerror", ({ message }) => errors.push(`The page failed: ${message}`));
		const { manifest, map, patch } = await openReview(page, link, left);
		run.mapMs = map - start;
		run.patchMs = patch - start;
		run.usefulMs = Math.max(run.mapMs, run.patchMs);
		run.failures.push(
			...clockProblems({
				linkMs: run.linkMs,
				chromeMs: run.chromeMs,
				usefulMs: run.usefulMs,
				indexedMs: run.indexedMs,
				analysisMs: run.analysisMs,
			}),
		);

		const show = () => (video === undefined ? undefined : sleep(SHOWN_MS));
		await show();
		const devtools = await context.newCDPSession(page);
		const { product } = await devtools.send("Browser.getVersion");
		played.browser = `${product.replace("/", " ")}, headless`;

		const first = await checkPage(page, manifest, { source, pinned }, run);
		await show();
		run.sharedMs = await shared;
		run.access = await askForReview(stage, project, first);
		run.failures.push(...accessProblems(run.access));
		run.hosts.command = hostsIn(linesOf(hosts));
		run.failures.push(
			...hostProblems(run.hosts, {
				service: new URL(service).hostname,
				app: new URL(link).hostname,
			}),
			...errors,
		);
	} catch (error) {
		run.failures.push(messageOf(error));
		run.hosts.command = hostsIn(linesOf(hosts));
	} finally {
		await clear();
	}
	return played;
}
