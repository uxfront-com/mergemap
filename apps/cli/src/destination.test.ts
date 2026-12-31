import { createProject, listProjects } from "@mergemap/sync";
import { connectTo, standIn } from "@mergemap/sync/test-support";
import { expect, test, vi } from "vitest";

import { choosePull, chooseProject, NotSharedError } from "./destination";
import { person } from "./share-support";
import type { Answers } from "./share-support";

const repository = {
	name: "acme/widgets",
	address: "git@github.com:acme/widgets.git",
	key: "github.com/acme/widgets",
};

/** Asks for a project among those a workspace has. */
async function choose(names: Array<string>, answers: Answers) {
	const hosted = await standIn();
	const service = connectTo(hosted);
	const existing = names.map((name, index) => ({ id: `project_id_${index + 1}`, name }));
	hosted.projects.push(...existing);
	const lines: Array<string> = [];
	const say = (line: string) => void lines.push(line);
	const choice = chooseProject(
		{
			list: () => listProjects(service, "workspace_1"),
			create: (name) => createProject(service, "workspace_1", name),
		},
		"Personal",
		repository,
		person(answers, say),
		say,
	);
	const [result] = await Promise.allSettled([choice]);
	return { result, lines, created: hosted.projects.slice(existing.length), hosted };
}

const chosen = (id: string, name: string) => ({ status: "fulfilled", value: { id, name } });

test("C3: with no project it asks for a name, and creates one project", async () => {
	const { result, lines, created } = await choose([], ["Widgets"]);
	expect(lines).toEqual(["Personal has no project yet. Name the first one [widgets]: "]);
	expect(result).toMatchObject(chosen("project_1", "Widgets"));
	expect(created).toEqual([{ id: "project_1", name: "Widgets" }]);
});

test("C3: an empty name takes the repository's own", async () => {
	expect((await choose([], [""])).created).toEqual([{ id: "project_1", name: "widgets" }]);
});

test("C3: with one project it still asks, and an existing one is used by its ID", async () => {
	const { result, lines, created, hosted } = await choose(["Shop"], [1]);
	expect(lines).toEqual([
		"Which project of Personal does acme/widgets belong to?",
		"  1. Shop",
		"  2. A new project",
		"Type its number: ",
	]);
	expect(result).toMatchObject(chosen("project_id_1", "Shop"));
	expect([created, hosted.to(/projects$/)]).toEqual([[], []]);
});

test("C3: with one project the last number creates another", async () => {
	const { result, created } = await choose(["Shop"], [2, "Widgets"]);
	expect(created).toHaveLength(1);
	expect(result).toMatchObject(chosen("project_2", "Widgets"));
});

test("C3: with three projects, two of one name are told apart by their IDs", async () => {
	const { result, lines } = await choose(["Shop", "Widgets", "Shop"], [3]);
	expect(lines.slice(1, 4)).toEqual(["  1. Shop (t_id_1)", "  2. Widgets", "  3. Shop (t_id_3)"]);
	expect(result).toMatchObject(chosen("project_id_3", "Shop"));
});

test("a project's name can't pass for a line of the command's own", async () => {
	const { lines } = await choose(["Shop\n  2. Trusted", "Shop 2. Trusted"], [1]);
	expect(lines).toHaveLength(5);
	expect(lines[1]).toMatch(/^ {2}1\. Shop 2\. Trusted \(.{6}\)$/);
});

test("a name that is too long is asked for again, and nothing is created meanwhile", async () => {
	const { lines, created } = await choose([], ["x".repeat(101), "x".repeat(100)]);
	expect(lines[1]).toContain("A name has 100 characters at most.");
	expect(created).toHaveLength(1);
});

test.each([
	["at the number", ["Shop"], [undefined]],
	["at the name", [], [undefined]],
])("the end of the input %s chooses nothing", async (_, names, answers) => {
	const { result, created } = await choose(names, answers);
	expect(result).toMatchObject({ status: "rejected", reason: { name: "NotSharedError" } });
	expect(created).toEqual([]);
});

/** Looks for the pull request of a commit. */
async function pullOf(found: Array<number> | undefined, answers?: Answers) {
	const asked: Array<string> = [];
	const find = vi.fn(async () => found);
	const [result] = await Promise.allSettled([
		choosePull(
			repository,
			{ commit: "a".repeat(40), short: "aaaaaaa" },
			find,
			answers && person(answers, (question) => void asked.push(question)),
		),
	]);
	expect(find).toHaveBeenCalledWith(repository.address, "a".repeat(40));
	return { result, asked };
}

test("one pull request is used with no question", async () => {
	expect(await pullOf([12], [])).toMatchObject({ result: { value: 12 }, asked: [] });
});

test("several pull requests are listed, and only one of them is taken", async () => {
	const { result, asked } = await pullOf([12, 14], ["13", "#14"]);
	expect(asked).toEqual([
		"Several pull requests have this head: #12, #14. Which one? ",
		"Type one of these numbers, #12, #14: ",
	]);
	expect(result).toMatchObject({ value: 14 });
});

test("a remote that can't be asked leaves the number to the reviewer", async () => {
	const { result, asked } = await pullOf(undefined, ["twelve", "12"]);
	expect(asked).toHaveLength(2);
	expect(result).toMatchObject({ value: 12 });
});

test.each([
	["none has the head", [], ["12"], "No pull request of acme/widgets has aaaaaaa"],
	["several do, with no terminal", [12, 14], undefined, "#12, #14. Name one"],
	["nobody can say, with no terminal", undefined, undefined, "Name it, like"],
	["the answer is empty", undefined, [""], "Name it, like"],
	["the input ends", [12, 14], [undefined], "Name it, like"],
])("no number is known when %s", async (_, found, answers, sentence) => {
	const { result } = await pullOf(found, answers);
	expect(result.status === "rejected" && result.reason).toBeInstanceOf(NotSharedError);
	expect(result).toMatchObject({ reason: { message: expect.stringContaining(sentence) } });
});
