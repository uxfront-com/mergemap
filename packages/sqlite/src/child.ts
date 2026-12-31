import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";

import { moveStore, openStore } from "./store";
import { addMark, locationIn, manifestOf, movedLocationIn } from "./test-support";

const killSelf = (): void => {
	process.kill(process.pid, "SIGKILL");
};

/** What a test runs in another process, by name: `runChild("write", directory, "a")`. */
export const tasks = {
	/** Saves a snapshot and writes three actions, and is killed as soon as the last write returns. */
	async writeAndDie(directory: string) {
		const store = await openStore(locationIn(directory));
		await store.snapshots.save(manifestOf("snap_1"), []);
		for (const operationId of ["op_1", "op_2", "op_3"]) {
			await addMark(store.marks, operationId);
		}
		killSelf();
	},
	/** Is killed while it saves a snapshot, after some of its patches. */
	async dieSaving(directory: string) {
		const store = await openStore(locationIn(directory));
		await store.snapshots.save(
			manifestOf("snap_2"),
			(function* () {
				yield { fileId: "file_scheduler", text: "half of the new snapshot" };
				killSelf();
			})(),
		);
	},
	/** Writes 100 actions of its own, each on its own file. */
	async writeMany(directory: string, name: string) {
		const store = await openStore(locationIn(directory));
		for (let index = 0; index < 100; index++) {
			await addMark(store.marks, `op_${name}_${index}`, { file: `${name}_${index}` });
		}
		await store.close();
	},
	/** Moves a store, and is killed just before or just after its folder is renamed. */
	async dieMoving(directory: string, moment: string) {
		const { renameSync } = fs;
		fs.renameSync = (from, to) => {
			if (moment === "after") {
				renameSync(from, to);
			}
			killSelf();
		};
		syncBuiltinESMExports();
		await moveStore(locationIn(directory), movedLocationIn(directory));
	},
	/** Sets a file's version to 9, and is killed with that only in its `-wal`. */
	async raiseVersionAndDie(path: string) {
		const database = new DatabaseSync(path);
		database.exec("PRAGMA user_version = 9");
		killSelf();
	},
};
