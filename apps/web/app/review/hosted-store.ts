import { validate } from "@mergemap/contracts";
import type { ReviewEventRequest } from "@mergemap/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import type { FileLine } from "./address";
import { spotKey } from "./notes";
import type { Spot } from "./provider";

/** Whose work on which review a row is. Each part is in its key, so none is ever read as another's. */
export interface Owner {
	accountId: string;
	workspaceId: string;
	projectId: string;
	reviewId: string;
}

/** An unsent comment at its place, on one revision. */
export interface DraftRow extends Owner, Spot {
	/** It names the base and the head, so a draft outlasts a new report on the same revision. */
	comparisonId: string;
	body: string;
}

/** Why an action wasn't sent, or wasn't taken. */
export interface Failure {
	kind: "other-revision" | "newer-report" | "stricter-policy" | "group-changed" | "refused";
	/** The service's own words, when it refused. */
	message?: string;
}

/** Something a reviewer did that the service hasn't acknowledged. */
export interface ActionRow extends Owner, ReviewEventRequest {
	comparisonId: string;
	/** Its place among the review's, which times of one moment can't give. */
	order: number;
	at: string;
	/** The workspace's data policy it was written under. */
	policy: string;
	/** Whether a request with it may have arrived. */
	isSent: boolean;
	/** Set while it waits for the reviewer, and not for the service. */
	failure?: Failure;
}

/** What to write and to delete, worked out from the rows as they are. */
export interface Change<Row> {
	put?: Array<Row>;
	remove?: Array<Row>;
}

/** The unsent work this browser keeps, for every account that used it. */
export interface HostedStore {
	/** False once this browser refused to keep something. From then on it's in the page's memory. */
	readonly saving: Readonly<Ref<boolean>>;
	/** Whether a row was left out since it can't be read. */
	readonly hasUnreadable: Readonly<Ref<boolean>>;
	/** The drafts on a review, of one revision or of all. */
	drafts(owner: Owner & { comparisonId?: string }): Promise<Array<DraftRow>>;
	/** Keeps the draft of its place. An empty one is deleted. */
	keepDraft(draft: DraftRow): Promise<void>;
	/** A review's actions, oldest first. */
	actions(owner: Owner): Promise<Array<ActionRow>>;
	/** Changes a review's actions as they are now. No other tab's change runs in between. */
	changeActions(owner: Owner, change: (rows: Array<ActionRow>) => Change<ActionRow>): Promise<void>;
	/** How many rows an account has on each review. */
	unsent(accountId: string): Promise<Array<{ reviewId: string; count: number }>>;
	/**
	 * Deletes all an account has, or all it has on one review.
	 *
	 * @throws When this browser may still hold some of it.
	 */
	forget(accountId: string, reviewId?: string): Promise<void>;
}

const DATABASE = "mergemap";
const VERSION = 1;

const ownerFields = ["accountId", "workspaceId", "projectId", "reviewId"] as const;
/** Each table, and the fields of its key. */
const tables = {
	drafts: [...ownerFields, "comparisonId", "place"],
	actions: [...ownerFields, "comparisonId", "operationId"],
} as const;

/** The rows of each table, as they were written. Whatever is on disk is checked before it's used. */
interface Rows {
	drafts: DraftRow & { place: string };
	actions: ActionRow;
}
type Table = keyof Rows;
const tableNames: Array<Table> = ["drafts", "actions"];

/** A row's key. */
type KeyFields = Owner & { comparisonId: string; place?: string; operationId?: string };
const keyOf = (table: Table, row: KeyFields): Array<string> =>
	tables[table].map((field) => String(row[field]));

/** Where rows are kept. A prefix is the first parts of a key. */
interface Shelf {
	rows<T extends Table>(table: T, prefix: Array<string>): Promise<Array<Rows[T]>>;
	change<T extends Table>(
		table: T,
		prefix: Array<string>,
		work: (rows: Array<Rows[T]>) => Change<Rows[T]>,
	): Promise<void>;
}

/** An empty list sorts after every text, so this holds each key that starts with the prefix. */
const under = (prefix: Array<string>): IDBKeyRange => IDBKeyRange.bound(prefix, [...prefix, []]);

const answered = <T>(request: IDBRequest<T>): Promise<T> =>
	new Promise((resolve, reject) => {
		request.addEventListener("success", () => resolve(request.result));
		request.addEventListener("error", () => reject(request.error ?? new Error("No answer.")));
	});

/** The rows on disk. Each call throws when the browser refuses it. */
function onDisk(factory: () => IDBFactory): Shelf {
	let opened: Promise<IDBDatabase> | undefined;
	const open = (): Promise<IDBDatabase> => {
		opened ??= (async () => {
			// A browser that blocks storage throws as soon as the page names it.
			const request = factory().open(DATABASE, VERSION);
			request.addEventListener("upgradeneeded", () => {
				for (const table of tableNames) {
					request.result.createObjectStore(table, { keyPath: [...tables[table]] });
				}
			});
			return answered(request);
		})();
		return opened;
	};
	return {
		async rows(table, prefix) {
			const database = await open();
			return answered(database.transaction(table).objectStore(table).getAll(under(prefix)));
		},
		async change(table, prefix, work) {
			const database = await open();
			// The default may count as done while the text is still in the system's memory.
			const transaction = database.transaction(table, "readwrite", { durability: "strict" });
			const done = new Promise<void>((resolve, reject) => {
				transaction.addEventListener("complete", () => resolve());
				transaction.addEventListener("abort", () =>
					reject(transaction.error ?? new Error("The browser kept nothing.")),
				);
			});
			const kept = transaction.objectStore(table);
			const request = kept.getAll(under(prefix));
			request.addEventListener("success", () => {
				const { put = [], remove = [] } = work(request.result);
				for (const row of remove) {
					kept.delete(keyOf(table, row));
				}
				for (const row of put) {
					kept.put(row);
				}
			});
			await done;
		},
	};
}

/** The rows of each table in memory, by the text of their key. */
type Shelves = { [T in Table]: Map<string, Rows[T]> };

/** The rows in this page's memory. */
function inMemory(): Shelf {
	const kept: Shelves = { drafts: new Map(), actions: new Map() };
	const rowsIn = <T extends Table>(table: T, prefix: Array<string>): Array<Rows[T]> =>
		[...kept[table].values()].filter((row) => {
			const key = keyOf(table, row);
			return prefix.every((part, index) => key[index] === part);
		});
	return {
		rows: async (table, prefix) => rowsIn(table, prefix),
		async change(table, prefix, work) {
			const { put = [], remove = [] } = work(rowsIn(table, prefix));
			for (const row of remove) {
				kept[table].delete(JSON.stringify(keyOf(table, row)));
			}
			for (const row of put) {
				kept[table].set(JSON.stringify(keyOf(table, row)), row);
			}
		},
	};
}

const failureKinds = {
	"other-revision": true,
	"newer-report": true,
	"stricter-policy": true,
	"group-changed": true,
	refused: true,
} satisfies Record<Failure["kind"], true>;

const isFailure = ({ kind, message }: Failure): boolean =>
	Object.hasOwn(failureKinds, kind) && (message === undefined || typeof message === "string");

function isActionRow(row: ActionRow): boolean {
	const { operationId, snapshotId, action, order, at, policy, isSent, failure } = row;
	return (
		validate("review-event-request", { operationId, snapshotId, action }).ok &&
		Number.isSafeInteger(order) &&
		!Number.isNaN(Date.parse(at)) &&
		typeof policy === "string" &&
		typeof isSent === "boolean" &&
		(failure === undefined || isFailure(failure))
	);
}

const isLine = ({ side, number }: FileLine): boolean =>
	(side === "old" || side === "new") && Number.isSafeInteger(number);

const isDraftRow = ({ fileId, line, body }: DraftRow): boolean =>
	typeof fileId === "string" && typeof body === "string" && (line === undefined || isLine(line));

/** Whether a row is what it says. A check that fails on what it reads says no too. */
function isRow<Row>(row: Row, check: (row: Row) => boolean): boolean {
	try {
		return check(row);
	} catch {
		return false;
	}
}

const prefixOf = ({
	accountId,
	workspaceId,
	projectId,
	reviewId,
	comparisonId,
}: Owner & { comparisonId?: string }): Array<string> => [
	accountId,
	workspaceId,
	projectId,
	reviewId,
	...(comparisonId === undefined ? [] : [comparisonId]),
];

/**
 * Keeps drafts and actions in IndexedDB, until they're sent, discarded or no longer the viewer's.
 * A row is checked as it's read, and one that isn't what it says is left where it is.
 *
 * @param factory Gives the browser's IndexedDB. It may throw, as a browser does that blocks it.
 */
export function hostedStore(factory: () => IDBFactory): HostedStore {
	const saving = ref(true);
	const hasUnreadable = ref(false);
	const disk = onDisk(factory);
	let memory: Shelf | undefined;

	/** Goes on in memory, with what can still be read from the disk. */
	async function goOnInMemory(): Promise<Shelf> {
		if (memory === undefined) {
			const shelf = inMemory();
			memory = shelf;
			// Not swallowed: `saving` tells the reader.
			saving.value = false;
			for (const table of tableNames) {
				const put = await disk.rows(table, []).catch(() => []);
				await shelf.change(table, [], () => ({ put }));
			}
		}
		return memory;
	}

	async function rows<T extends Table>(table: T, prefix: Array<string>): Promise<Array<Rows[T]>> {
		if (memory === undefined) {
			try {
				return await disk.rows(table, prefix);
			} catch {
				await goOnInMemory();
			}
		}
		return (await goOnInMemory()).rows(table, prefix);
	}

	async function change<T extends Table>(
		table: T,
		prefix: Array<string>,
		work: (rows: Array<Rows[T]>) => Change<Rows[T]>,
	): Promise<void> {
		if (memory === undefined) {
			try {
				return await disk.change(table, prefix, work);
			} catch {
				await goOnInMemory();
			}
		}
		const shelf = await goOnInMemory();
		let removed: Array<Rows[T]> = [];
		await shelf.change(table, prefix, (kept) => {
			const changed = work(kept);
			removed = changed.remove ?? [];
			return changed;
		});
		if (removed.length > 0) {
			// What's left of it on the disk would come back with the next page. A browser that refuses
			// this too has said so already.
			await disk.change(table, prefix, () => ({ remove: removed })).catch(() => {});
		}
	}

	/** The rows that are what they say. */
	function readable<Row>(kept: Array<Row>, check: (row: Row) => boolean): Array<Row> {
		const good = kept.filter((row) => isRow(row, check));
		if (good.length < kept.length) {
			hasUnreadable.value = true;
		}
		return good;
	}
	const actionsIn = (kept: Array<ActionRow>): Array<ActionRow> =>
		readable(kept, isActionRow).sort((a, b) => a.order - b.order);

	return {
		saving,
		hasUnreadable,
		drafts: async (owner) => readable(await rows("drafts", prefixOf(owner)), isDraftRow),
		async keepDraft(draft) {
			const row = { ...draft, place: spotKey(draft) };
			await change("drafts", prefixOf(draft), () =>
				draft.body.trim() === "" ? { remove: [row] } : { put: [row] },
			);
		},
		actions: async (owner) => actionsIn(await rows("actions", prefixOf(owner))),
		changeActions: (owner, work) =>
			change("actions", prefixOf(owner), (kept) => work(actionsIn(kept))),
		async unsent(accountId) {
			const counts = new Map<string, number>();
			for (const table of tableNames) {
				for (const { reviewId } of await rows(table, [accountId])) {
					counts.set(reviewId, (counts.get(reviewId) ?? 0) + 1);
				}
			}
			return [...counts].map(([reviewId, count]) => ({ reviewId, count }));
		},
		async forget(accountId, reviewId) {
			const work = <Row extends Owner>(kept: Array<Row>): Change<Row> => ({
				remove: kept.filter((row) => reviewId === undefined || row.reviewId === reviewId),
			});
			// What the page holds itself goes first, since a browser can refuse the rest.
			for (const table of tableNames) {
				await memory?.change(table, [accountId], work);
			}
			for (const table of tableNames) {
				await disk.change(table, [accountId], work);
			}
		},
	};
}
