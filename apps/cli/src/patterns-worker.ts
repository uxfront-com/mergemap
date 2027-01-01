import { parentPort, workerData } from "node:worker_threads";

import { findPatterns } from "@mergemap/review";

import type { Search } from "./patterns";

// The search for repeated edits, on a thread of its own, so the command can end it at any time.

const { comparison, files, texts }: Search = workerData;
const sources = { text: async (blob: string) => texts.get(blob) };
parentPort?.postMessage(await findPatterns(comparison, files, sources));
