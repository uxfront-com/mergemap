import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { MarkStore } from "@mergemap/review";

import { checkVersion, DatabaseFile, isDamage } from "./database";
import type { FileSetup } from "./database";
import { StoreError } from "./error";
import { eraseLog, holdsWork, markStore, pendingLog } from "./log";
import type { PendingLog } from "./log";
import { indexMigrations, logMigrations } from "./migrations";
import { draftStore, reviewStore } from "./reviews";
import type { DraftStore, ReviewStore } from "./reviews";
import { snapshotStore } from "./snapshots";
import type { SnapshotStore } from "./snapshots";

const OWNER_ONLY = 0o700;

/** A commit survives a power cut. macOS flushes its disk only when `fullfsync` asks. */
const logSetup: FileSetup = {
	settings: "PRAGMA synchronous = FULL; PRAGMA fullfsync = ON;",
	migrations: logMigrations,
};

/** A power cut may lose the last snapshots, which can be made again. */
const indexSetup: FileSetup = {
	settings: "PRAGMA synchronous = NORMAL;",
	migrations: indexMigrations,
};

/** Whose data a store holds, and the folder that all of them are under. */
export interface StoreLocation {
	/** A folder on a local disk. It is created when it's missing. */
	directory: string;
	accountId: string;
	workspaceId: string;
}

/**
 * What one account keeps on this machine for one workspace.
 *
 * Calls run one at a time, so a call that a transaction's `work` waits for never ends when it is to
 * anything here but `snapshots`.
 */
export interface LocalStore {
	/** The review marks. Each transaction also adds what it wrote to `pending`. */
	marks: MarkStore;
	/** The events of each review, which also go to `pending`, and its current snapshot. */
	reviews: ReviewStore;
	drafts: DraftStore;
	pending: PendingLog;
	snapshots: SnapshotStore;
	/**
	 * Removes all of this workspace's data, and its text from the disk.
	 *
	 * @throws StoreError `unsent-actions`, with nothing removed, unless `discardUnsent` is true.
	 */
	erase(options?: { discardUnsent: boolean }): Promise<void>;
	close(): Promise<void>;
}

/** Turns damage to the log into an error that names it. The file stays for a person to recover. */
async function orUnreadable<T>(path: string, opening: Promise<T>): Promise<T> {
	try {
		return await opening;
	} catch (error) {
		if (isDamage(error)) {
			throw new StoreError(
				"unreadable-log",
				`${path} or its -wal is damaged, and may hold marks that haven't been sent. Move the folder it is in somewhere safe to start again without them.`,
				{ cause: error },
			);
		}
		throw error;
	}
}

/** Opens the index, and starts an empty one over a damaged one. */
async function openIndex(path: string, setup: FileSetup): Promise<DatabaseFile> {
	try {
		return await DatabaseFile.open(path, setup);
	} catch (error) {
		if (!isDamage(error)) {
			throw error;
		}
	}
	for (const file of [path, `${path}-wal`, `${path}-shm`]) {
		rmSync(file, { force: true });
	}
	return DatabaseFile.open(path, setup);
}

/** The folder of one account's data for one workspace. */
function folderOf({ directory, accountId, workspaceId }: StoreLocation): string {
	// A digest is a safe folder name whatever the IDs hold, and no two workspaces share one.
	const name = createHash("sha256")
		.update(JSON.stringify([accountId, workspaceId]))
		.digest("hex");
	return join(directory, name);
}

/** Opens both files of a store's folder, and creates what is missing. */
async function openFiles(folder: string, alone: boolean) {
	const logPath = join(folder, "log.sqlite");
	const indexPath = join(folder, "index.sqlite");
	mkdirSync(folder, { recursive: true, mode: OWNER_ONLY });

	// Neither file is written before both versions are accepted.
	await orUnreadable(logPath, checkVersion(logPath, logSetup));
	await checkVersion(indexPath, indexSetup).catch((error: unknown) => {
		// `openIndex` replaces a damaged index.
		if (!isDamage(error)) {
			throw error;
		}
	});
	const log = await orUnreadable(logPath, DatabaseFile.open(logPath, { ...logSetup, alone }));
	const index = await openIndex(indexPath, { ...indexSetup, alone }).catch(
		async (error: unknown) => {
			await log.close();
			throw error;
		},
	);
	return {
		log,
		index,
		async close() {
			await index.close();
			await log.close();
		},
	};
}

/**
 * Opens what one account keeps for one workspace, and creates it the first time. With `alone`, no
 * other process can open it until it's closed.
 *
 * @throws StoreError `newer-store` when a newer Mergemap wrote it, `unreadable-log` when the file
 * with the unsent actions is damaged, and `busy` when another process holds on to it.
 */
export async function openStore(
	location: StoreLocation,
	{ alone } = { alone: false },
): Promise<LocalStore> {
	const { log, index, close } = await openFiles(folderOf(location), alone);
	const snapshots = snapshotStore(index);
	return {
		marks: markStore(log),
		reviews: reviewStore(log),
		drafts: draftStore(log),
		pending: pendingLog(log),
		snapshots,
		async erase({ discardUnsent } = { discardUnsent: false }) {
			await eraseLog(log, discardUnsent);
			// A file that stays in use doesn't keep the other one's text on the disk.
			try {
				await snapshots.clear();
			} finally {
				await log.scrub();
			}
		},
		close,
	};
}

/**
 * How a move ended: the store is at its new place, there was none to move, or the new place has work
 * of its own, and both stay as they are.
 */
export type MoveResult = "moved" | "nothing" | "occupied";

/** Removes a store that has no work in it. Says whether its place is free now. */
async function clearEmpty(folder: string): Promise<boolean> {
	if (!existsSync(folder)) {
		return true;
	}
	const files = await openFiles(folder, true);
	try {
		if (await holdsWork(files.log)) {
			return false;
		}
	} finally {
		await files.close();
	}
	rmSync(folder, { recursive: true });
	return true;
}

/**
 * Gives everything one account keeps for one workspace to another, in one step: a stop at any moment
 * leaves it whole at one of the two places.
 *
 * @throws StoreError as `openStore` does, with nothing moved.
 */
export async function moveStore(from: StoreLocation, to: StoreLocation): Promise<MoveResult> {
	const source = folderOf(from);
	const target = folderOf(to);
	if (!existsSync(source)) {
		return "nothing";
	}
	// Held open while the new place is cleared, so two moves at once can't remove each other's result.
	const files = await openFiles(source, true);
	let isFree: boolean;
	let hasWork: boolean;
	try {
		hasWork = await holdsWork(files.log);
		isFree = await clearEmpty(target);
	} finally {
		await files.close();
	}
	if (!isFree) {
		return hasWork ? "occupied" : "nothing";
	}
	renameSync(source, target);
	return "moved";
}
