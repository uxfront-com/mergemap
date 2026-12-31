import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cpus } from "node:os";

/** Where Linux keeps the machine's model. A device with no such firmware has no file. */
const LINUX_MODEL = "/sys/devices/virtual/dmi/id/product_name";

/** The machine's model and processor. Never its name, its user or a path. */
export function machine(): string {
	const processor = cpus()[0]?.model ?? "an unknown processor";
	let model: string = process.platform;
	if (process.platform === "darwin") {
		model = execFileSync("sysctl", ["-n", "hw.model"], { encoding: "utf8" }).trim();
	} else if (existsSync(LINUX_MODEL)) {
		model = readFileSync(LINUX_MODEL, "utf8").trim();
	}
	return `${model}, ${processor}`;
}
