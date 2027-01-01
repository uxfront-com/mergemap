import { cpus, loadavg } from "node:os";

import { expect, test } from "vitest";

import { routesOf } from "./routes";
import { comparison, edge, fileChange } from "./test-support";

// Temporary: prints what the speed test's input takes on CI's runner, in milliseconds.
const named = (index: number) => `f${String(index).padStart(3, "0")}`;

test("TIMING", () => {
	const edges = Array.from({ length: 2000 }, (_, index) => {
		const source = index % 340;
		const step = 1 + Math.floor(index / 340);
		const target = source < 170 ? 170 + ((source * 7 + step) % 170) : Math.min(source + step, 339);
		return {
			...edge(named(source), named(target)),
			id: `edge_${index}`,
			change: "kept" as const,
		};
	});
	const files = Array.from({ length: 340 }, (_, index) => fileChange(named(index)));
	const manifest = { comparison, files, unchangedFiles: [], coverage: [] };
	const runs = Array.from({ length: 30 }, () => {
		const cpu = process.threadCpuUsage();
		const start = performance.now();
		routesOf({ manifest, edges, isAtLimit: false, evidence: [], checks: [] });
		const wall = performance.now() - start;
		const { user, system } = process.threadCpuUsage(cpu);
		return `${wall.toFixed(1)}/${((user + system) / 1000).toFixed(1)}`;
	});
	process.stderr.write(
		`TIMING cores ${cpus().length} load ${loadavg()[0]} wall/cpu ${runs.join(" ")}\n`,
	);
	expect(runs).toHaveLength(30);
});
