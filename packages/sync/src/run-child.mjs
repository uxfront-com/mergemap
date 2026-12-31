// Runs `child.ts` in a process of its own. Node can't load this workspace's TypeScript by itself,
// since its imports have no file extension.
import { join } from "node:path";

import { runnerImport } from "vite";

const { module } = await runnerImport(join(import.meta.dirname, "child.ts"));
const [directory, origin] = process.argv.slice(2);
await module.syncOnce(directory, origin);
