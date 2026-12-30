import { setTimeout as sleep } from "node:timers/promises";

import { analyzeWith } from "./analyze";
import type { Analysis } from "./analyze";
import { errorOf, fakeEngine, fileAt, requestOf, written } from "./test-support";

const SAMPLE_MS = 20;
const SETTLE_MS = 100;
const LARGE_FILE = Math.floor(9.9 * 1024 * 1024);

/** Starts an engine that never ends by itself. */
const analyzeForever = (folder: string, signal?: AbortSignal): Promise<Analysis> =>
	analyzeWith(fakeEngine("deaf", folder), { ...requestOf(1), signal });

/** What a test runs in another process, by name: `runChild("exit", folder)`. */
export const tasks = {
	/** Exits by itself while an engine runs. */
	async exit(folder: string) {
		void analyzeForever(folder);
		await written(folder, "pid");
		process.exit(0);
	},
	/** Waits for its end while an engine runs. */
	async wait(folder: string) {
		await analyzeForever(folder);
	},
	/** Handles SIGINT itself: cancels, and prints what the analysis gave. */
	async handle(folder: string) {
		const controller = new AbortController();
		let received = 0;
		process.on("SIGINT", () => {
			received++;
			controller.abort();
		});
		const error = await errorOf(analyzeForever(folder, controller.signal));
		// A signal sent again would arrive by now.
		await sleep(SETTLE_MS);
		process.stdout.write(`${received} signal, then ${error.code}`);
	},
	/** Handles SIGINT once, with a cleanup that takes a while and then ends the process. */
	async handleOnce(folder: string) {
		process.once("SIGINT", async () => {
			await sleep(SETTLE_MS);
			process.stdout.write("cleaned up");
			process.exit(0);
		});
		await analyzeForever(folder).catch(() => {});
	},
	/** Sends over 500 MiB to an engine that reads slowly. Prints the bytes it got, and the growth. */
	async sendMuch(folder: string) {
		const start = process.memoryUsage.rss();
		let peak = start;
		const timer = setInterval(() => {
			peak = Math.max(peak, process.memoryUsage.rss());
		}, SAMPLE_MS);
		const { messages } = await analyzeWith(fakeEngine("slow", folder), {
			...requestOf(0),
			changed: Array.from({ length: 55 }, (_, index) => fileAt(index)),
			// A new text for each file, as a caller that reads blobs would give.
			read: async () => ({ content: "text", text: Buffer.alloc(LARGE_FILE, "a").toString() }),
		});
		clearInterval(timer);
		const [first] = messages;
		const sent = first?.type === "diagnostic" ? Number(first.message) : 0;
		process.stdout.write(JSON.stringify({ sent, growth: peak - start }));
	},
};
