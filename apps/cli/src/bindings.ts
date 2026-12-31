import { createHash } from "node:crypto";
import { readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { objectIdPattern } from "@mergemap/git";
import type { PinnedRevisions } from "@mergemap/git";
import { isDataPolicy } from "@mergemap/sync";
import type { DataPolicy } from "@mergemap/sync";

import { writeOwnerOnly } from "./owner-only";

/** What a binding is only good for. After a change of any of these, the reviewer confirms again. */
export interface BindingScope {
	/** The service's origin. */
	service: string;
	accountId: string;
	workspaceId: string;
	/** The remote, as `remoteKey` gives it. */
	remote: string;
}

/** A pull request, with the commits the service last pinned it on. */
export interface SavedPull {
	number: number;
	/** Nothing while the service has never answered. */
	pinned?: Omit<PinnedRevisions, "method">;
}

/** Where a checkout's reviews go, as its reviewer confirmed it. */
export interface Binding extends BindingScope {
	projectId: string;
	projectName: string;
	workspaceName: string;
	projectRepositoryId: string;
	/** Its owner and name, like `acme/widgets`. */
	repository: string;
	/** The widest policy the reviewer said yes to. */
	policy: DataPolicy;
	/** The widest policy of the workspace they were asked about. */
	offered: DataPolicy;
	/** The pull request of each local review, by the review's ID. */
	pulls: Record<string, SavedPull>;
}

/** Which clone a binding is on. A new one at the same path is another. */
interface Clone {
	inode: string;
	created: string;
}

const folderIn = (directory: string): string => join(directory, "bindings");

/** One file for each clone, which its worktrees share as they share the Git folder. */
const pathOf = (directory: string, commonFolder: string): string =>
	join(
		folderIn(directory),
		`${createHash("sha256").update(commonFolder).digest("hex").slice(0, 32)}.json`,
	);

function cloneAt(commonFolder: string): Clone {
	const { ino, birthtimeNs } = statSync(commonFolder, { bigint: true });
	return { inode: String(ino), created: String(birthtimeNs) };
}

const texts = [
	"service",
	"accountId",
	"workspaceId",
	"remote",
	"projectId",
	"projectName",
	"workspaceName",
	"projectRepositoryId",
	"repository",
] as const;

/** The commits go to Git, so nothing else may stand in their place. */
const isSavedPull = (value: Partial<SavedPull> | null): value is SavedPull =>
	Number.isSafeInteger(value?.number) &&
	Number(value?.number) > 0 &&
	(value?.pinned === undefined ||
		(value.pinned !== null &&
			[value.pinned.targetTip, value.pinned.base, value.pinned.head].every(
				(id) => typeof id === "string" && objectIdPattern.test(id),
			)));

const isBinding = (value: Partial<Binding & Clone> | null): value is Binding & Clone =>
	texts.every((name) => typeof value?.[name] === "string") &&
	isDataPolicy(value?.policy) &&
	isDataPolicy(value.offered) &&
	typeof value.pulls === "object" &&
	value.pulls !== null &&
	Object.values(value.pulls).every(isSavedPull);

/** The binding of a checkout, or nothing when it has none for this scope. A damaged one is none. */
export function readBinding(
	directory: string,
	commonFolder: string,
	scope: BindingScope,
): Binding | undefined {
	let held: Partial<Binding & Clone> | null;
	try {
		held = JSON.parse(readFileSync(pathOf(directory, commonFolder), "utf8"));
	} catch {
		// No file, or no JSON in it. Either way the reviewer is asked, and nothing is sent before.
		return undefined;
	}
	if (!isBinding(held)) {
		return undefined;
	}
	const { inode, created, ...binding } = held;
	const clone = cloneAt(commonFolder);
	const isSame =
		inode === clone.inode &&
		created === clone.created &&
		binding.service === scope.service &&
		binding.accountId === scope.accountId &&
		binding.workspaceId === scope.workspaceId &&
		binding.remote === scope.remote;
	return isSame ? binding : undefined;
}

/** Saves the binding of a checkout, in the place of any other. */
export function saveBinding(directory: string, commonFolder: string, binding: Binding): void {
	const held = { ...binding, ...cloneAt(commonFolder) };
	writeOwnerOnly(pathOf(directory, commonFolder), `${JSON.stringify(held)}\n`);
}

export const removeBindings = (directory: string): void =>
	rmSync(folderIn(directory), { recursive: true, force: true });
