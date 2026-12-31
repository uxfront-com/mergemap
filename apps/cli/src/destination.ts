import { createProject, listProjects } from "@mergemap/sync";
import type { Project, SyncService } from "@mergemap/sync";

import type { GitHubRepository } from "./identity";
import { readPull } from "./options";
import { because, inLine } from "./share-words";

/** Asks a person in the terminal. Each fails once Ctrl+C is pressed. */
export interface Questions {
	yesNo(question: string): Promise<boolean>;
	/** A number from 1 to `last`, or nothing once the input ends. */
	number(question: string, last: number): Promise<number | undefined>;
	/** One line, or nothing once the input ends. */
	text(question: string): Promise<string | undefined>;
}

/** Why a review isn't shared, as a sentence. */
export class NotSharedError extends Error {
	override readonly name = "NotSharedError";
}

const LONGEST_NAME = 100;
/** How much of an ID tells two projects of one name apart. */
const ID_END = 6;

/** Asks for a project's name, which can be the repository's. */
async function askName(
	question: string,
	{ name }: Pick<GitHubRepository, "name">,
	{ text }: Questions,
): Promise<string> {
	const offered = name.split("/").at(-1) ?? name;
	let asked = question;
	for (;;) {
		const answer = await text(`${asked} [${offered}]: `);
		if (answer === undefined) {
			throw new NotSharedError(because.noProject);
		}
		const given = inLine(answer) || offered;
		if (given.length <= LONGEST_NAME) {
			return given;
		}
		asked = `A name has ${LONGEST_NAME} characters at most. Name it`;
	}
}

/**
 * Asks which project of the workspace the repository goes to, also when there's only one, and
 * creates a new one if that is the answer.
 */
export async function chooseProject(
	service: SyncService,
	{ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string },
	repository: Pick<GitHubRepository, "name">,
	questions: Questions,
	say: (line: string) => void,
): Promise<Project> {
	const projects = await listProjects(service, workspaceId);
	const create = async (question: string) =>
		createProject(service, workspaceId, await askName(question, repository, questions));
	if (projects.length === 0) {
		return create(`${workspaceName} has no project yet. Name the first one`);
	}
	const names = projects.map(({ name }) => inLine(name));
	say(`Which project of ${workspaceName} does ${repository.name} belong to?`);
	for (const [index, { id }] of projects.entries()) {
		const name = names[index] ?? "";
		const isShared = names.indexOf(name) !== names.lastIndexOf(name);
		say(`  ${index + 1}. ${name}${isShared ? ` (${id.slice(-ID_END)})` : ""}`);
	}
	say(`  ${projects.length + 1}. A new project`);
	const number = await questions.number("Type its number: ", projects.length + 1);
	if (number === undefined) {
		throw new NotSharedError(because.noProject);
	}
	return projects[number - 1] ?? create("Name the new project");
}

/**
 * The number of the pull request whose head is a commit. It asks when the remote can't say, and when
 * several have that head.
 *
 * @param find Gives the numbers, or nothing when the remote can't be asked.
 * @throws NotSharedError when there's none, or nobody to ask.
 */
export async function choosePull(
	repository: GitHubRepository,
	head: { commit: string; short: string },
	find: (address: string, commit: string) => Promise<Array<number> | undefined>,
	questions: Questions | undefined,
): Promise<number> {
	const numbers = await find(repository.address, head.commit);
	const [first] = numbers ?? [];
	if (numbers !== undefined && first === undefined) {
		throw new NotSharedError(because.noPull(repository.name, head.short));
	}
	if (first !== undefined && numbers?.length === 1) {
		return first;
	}
	const listed = numbers?.map((number) => `#${number}`).join(", ");
	if (questions === undefined) {
		throw new NotSharedError(
			numbers === undefined ? because.noNumber : because.severalPulls(repository.name, numbers),
		);
	}
	let question =
		listed === undefined
			? `GitHub couldn't be asked for the pull request. What's its number in ${repository.name}? `
			: `Several pull requests have this head: ${listed}. Which one? `;
	for (;;) {
		const answer = await questions.text(question);
		if (answer === undefined || answer === "") {
			throw new NotSharedError(because.noNumber);
		}
		const number = readPull(answer);
		if (number !== undefined && numbers?.includes(number) !== false) {
			return number;
		}
		question =
			listed === undefined ? "Type a number, like 12: " : `Type one of these numbers, ${listed}: `;
	}
}
