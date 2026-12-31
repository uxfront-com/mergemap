import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { arch, release } from "node:os";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { machine } from "../machine";
import { readSettings } from "./cases";
import { markdownOf, resultsOf } from "./results";
import type { Results, Run, Setting } from "./results";
import { playRun, prepareStage, temporaryFolder } from "./run";
import { fetchSource, git } from "./source";

// Times a real pull request from the yes to sharing it to a usable map and a first patch, on a
// service that is already up. `AGENTS.md` says how to run it.

const root = join(import.meta.dirname, "../..");
/** The results, and the repositories that were fetched. Git ignores it. */
const output = join(root, ".cold-start");

const say = (line: string): void => {
	// oxlint-disable-next-line no-console -- a person follows the runs, and approves the sign-ins.
	console.log(line);
};

const isHere = (service: string): boolean =>
	["localhost", "127.0.0.1", "[::1]"].includes(new URL(service).hostname);

test("a pull request, from the yes to a usable map and a first patch", async () => {
	const settings = readSettings(process.env);
	const { name, pinned, runs: count, service } = settings;
	const { repository, pull, base, head } = pinned;
	mkdirSync(output, { recursive: true });
	const source = join(output, `${repository.replace("/", "-")}-${pull}.git`);
	fetchSource(source, pinned, `https://github.com/${repository}.git`);

	const setting: Setting = {
		repository,
		pull,
		base,
		head,
		machine: machine(),
		system: `${process.platform} ${release()}, ${arch()}`,
		browser: "Chrome, which never started",
		mergemap: `${git(root, "rev-parse", "HEAD").trim()}${git(root, "status", "--porcelain") === "" ? "" : "-dirty"}`,
		connection: isHere(service)
			? "none: the service is on this machine"
			: `this machine's own, to ${new URL(service).host}`,
	};
	const file = join(output, `${name}-${count}`);
	const save = (results: Results): void => {
		writeFileSync(`${file}.json`, `${JSON.stringify(results, null, "\t")}\n`);
		writeFileSync(`${file}.md`, markdownOf(results));
	};

	const folder = temporaryFolder();
	try {
		const stage = await prepareStage(settings, source, folder, say);
		const runs: Array<Run> = [];
		for (let number = 1; number <= count; number += 1) {
			const { run, browser } = await playRun(stage, number);
			setting.browser = browser ?? setting.browser;
			runs.push(run);
			// Saved after each run, so a crash loses none.
			save(resultsOf(setting, runs));
			say(`${number} of ${count}: ${run.failures.join(" ") || `useful in ${run.usefulMs} ms`}`);
		}
		const { usefulView, fullIndexing, verdict } = resultsOf(setting, runs);
		say(`Useful view, p95: ${usefulView.p95}. Full indexing, p95: ${fullIndexing.p95}.`);
		say(`${verdict}: ${file}.md`);

		if (settings.isRecording) {
			const { run } = await playRun(stage, count + 1, `${file}.webm`);
			expect(run.failures, "the recorded run, which is in no number").toEqual([]);
		}
		expect(verdict, `${file}.md says why`).not.toBe("fail");
	} finally {
		// It holds the credentials.
		rmSync(folder, { recursive: true, force: true });
	}
});
