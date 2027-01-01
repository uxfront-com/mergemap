# Fixtures

Two kinds of fixture are here: three recorded reviews, and in `fixtures/languages/` the cases that every language adapter has to pass, which [their own section](#cases-for-a-language-adapter) covers. They need no network and no credentials, and every project, path and name in them is made up.

The recorded reviews are documents of the review contract in `packages/contracts`. Each one has an `expected.json` that says what the code reading it must compute.

| Fixture          | What it is                                                                                                         | What it tests                                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pr-482`         | Flowkit #482, a fictional pull request that adds retries to a workflow engine                                      | 6 systems, 21 subsystems with 8 touched, 18 files with a diff each, 3 findings, 6 behavior changes, and one import from `scheduler.ts` to `database.ts`, 7 commits and 5 checks |
| `scale/anchors`  | A synthetic pull request with the shape of [n8n #46420](https://github.com/n8n-io/n8n/pull/46420)                  | 17 files, 3 behavior changes anchored in one file at lines 76, 82 and 147, a finding at line 23 of a second file, a removed section                                             |
| `scale/patterns` | A synthetic pull request with the shape of [Unframework #415](https://github.com/uxfront-com/unframework/pull/415) | 340 files, two groups of 131 and 33 files that change the same way, 2 near-matches, and one mark made by hand for the batch and undo                                            |

The two scale cases copy nothing from the pull requests they stand for: no path, no name and no line. They keep only the counts.

## Layout

```text
fixtures/
  <fixture>/
    snapshot-manifest.json
    expected.json
    <record>/<name>.json
    source/head/<path>
    source/base/<path>
    source/commit/<comparison>/<path>
```

- **A document is a `.json` file.** Its record is its folder's name, like `evidence` or `review-path`, or its own name when it sits beside the manifest. The file's name is the record's `id`, a pattern's `ruleId`, a review mark's `fileId` or a commit's `comparisonId`.
- **`expected.json` is the one file that isn't a contract record.** `tests/fixtures/project.ts` has its shape, `Expected`, and derives it from the fixture's documents.
- **`source/head/<path>` is the text of a file at the head revision,** for every file of `pr-482`, each file an anchor points into and each candidate of a pattern. The manifest's blob for that file is the text's Git blob ID, and each anchor's context digest is computed from the text.
- **`source/base/<path>` is the text of a changed file at the base revision,** by its old path, for each file above that the base has. Its Git blob ID is the manifest's `oldBlob`.
- **`snapshot-manifest/<comparison>.json` is one commit's own manifest,** beside its record in `commit/`. It has every system and subsystem, the files the commit changes and the ones they use. A file keeps the ID it has in the whole pull request.
- **`source/commit/<comparison>/<path>` is the text a commit leaves a file at,** only when a later commit changes the file again. `src/execution/executor.ts` is the one case.
- **`pull-request.json` is what the provider says of the pull request,** and `check-run/` holds its checks. A fixture with no `commit/` folder is a review whose provider gave only the combined patch.
- **A document names no address but one on `example.com`,** which is reserved for examples.
- **A file's `changedLines` are counted from its two texts,** and left out when one isn't here. A finding is on lines the change adds.
- **A fixture's text is all written by hand or all generated.** `scale/patterns` has the generated kind: `tests/fixtures/patterns.ts` gives the text of its 166 candidates on both sides. The other two are written by hand.
- **A review path is a trace.** `traceOrder` in `packages/review` orders its stops from the entry points in the fixture's description, along the manifest's own edges.
- **Nothing else belongs here but the cases in `fixtures/languages/`.** `tests/fixtures.ts` lists every file that neither rule has a place for.

## What stands for nothing

A fixture holds no repository, so some values are the hash of a label, and nothing can be computed from them:

- The three revisions of each comparison: `targetTip`, `base` and `head`. A commit's `base` is the `head` of the commit before it.
- The `newBlob` of a file with no text under `source/head/`, and the `oldBlob` of one with none under `source/base/`.

Every digest is real, and `packages/review/src/digest.ts` computes each one: a file's `patchDigest`, a pattern's `id` and `manifestDigest`, and the `contextDigest` of an anchor and of a review mark. The `patchDigest` of a file with no text here is computed from its stand-in blob IDs. A blob's ID with a text is real too, from `tests/fixtures/digest.ts`.

## Reading a fixture

`openFixture` in `packages/replay` serves a fixture to a client, in a browser build or in Vitest. It gives everything here but `expected.json`, which only the tests read:

```ts
const fixture = await openFixture("pr-482");
const inventory = await compareRevisions(fixture.review.manifest.comparison, fixture);
```

`tests/replay.test.ts` runs the review logic over each fixture, and compares what it computes with `expected.json`.

## Changing a fixture

Never edit a `.json` file of a recorded review, or the text of `scale/patterns`. Change the fixture's description in `tests/fixtures/`, or the hand-written text under its `source/`, then run:

```bash
pnpm run generate
```

The gate fails when a generated file isn't what the generator writes, and when `tests/fixtures.ts` finds a problem: a document its schema refuses, an ID that leads nowhere, a review path's stop or edge that isn't in the manifest, an anchor whose digest isn't its blob's, a patch digest or line totals that aren't the change's, a finding on a line the change doesn't add, a commit that doesn't start where the one before it ended, or an `expected.json` the documents don't give.

## Cases for a language adapter

A language adapter tells a reviewer what a file declares, uses and leads to, and what it couldn't tell. `fixtures/languages/` holds small projects with the answer each one should get, and one suite compares them with the engine's real answer:

```bash
pnpm exec vitest run tests/conformance.test.ts
```

Everything in these folders is written by hand, the `.json` files too, and `pnpm run generate` leaves them alone.

### The form of a case

```text
fixtures/languages/<language, mixed or services>/<case>/
  expected.json
  source/head/<path>
  source/base/<path>
  source/index/<name>.json
```

`source/head/` is the project. `source/base/` is what it was before, only for a case about a change. `source/index/` holds the SCIP indexes that the engine gets with them, only for a case about one. `expected.json` says what the engine has to answer, in the shape of `Expected` in `tests/conformance.ts`:

```json
{
	"about": "A known gap: an import of a file that isn't there.",
	"files": {
		"a.ts": {
			"syntax": "available",
			"semantics": "partial: 1 unresolved reference.",
			"declarations": [{ "kind": "value", "name": "one", "line": 2, "text": "one = 1" }],
			"references": [
				{
					"kind": "import",
					"name": "./gone",
					"line": 1,
					"text": "import \"./gone\";",
					"edges": [{ "kind": "imports", "status": "unresolved" }]
				}
			]
		}
	},
	"roots": { "": { "syntax": "available", "semantics": "partial: 1 unresolved reference." } }
}
```

- **`files` has every file of `source/head/`,** settings and files that no adapter reads included. `declarations` and `references` are left out when a file has none.
- **`roots` has every project root,** by its path. The top of the repository is `""`.
- **`syntax` and `semantics` are the engine's own words:** `available`, or the status and the reason, like `partial: 1 unresolved reference.`
- **`framework` is what the file says of its HTTP calls and routes,** in the same words, like `"framework": "partial: 1 HTTP call has no handler that was read."`. It's optional, and the suite compares it only where a case gives it.
- **`text` is exactly what the fact's span covers,** and `line` is where it starts. The suite compares the two as bytes. The text has to start on that line only once, or the suite can't tell which one you mean and refuses the case. In `join = (...parts) => parts.join("/")`, the call `join` is such a text, so break the line before `parts`.
- **`edges` is where a reference leads.** A resolved one names its file in `to`. A reference with no `edges` leads out of the repository, like an import of a package from outside, and is no gap.
- **`reference` and `via` are for an edge of the kind `http`.** `reference` is the name of what an unresolved edge looks for, when it isn't the reference's own, like `POST /jobs/{id}/cancel`. `via` lists the places the link goes through, each with its `file`, `line` and `text`: the operation in the OpenAPI document, then the route. An edge with a `via` that the case doesn't list fails.
- **`change` lists every edge of the finished review,** only for a case with a `source/base/`. `was` is the edge's status on the base where it differs, and `sides` says which texts it's in. A removed dependency is `resolved` on `old` alone, and one that nobody can confirm is `unresolved`, with `was` as `resolved`. `from` is the source's path on the head, or on the base when the head doesn't have the file.

An index in a case is JSON, so a person can review it:

```json
{ "commit": "head", "index": { "documents": [{ "relativePath": "a.ts", "occurrences": [] }] } }
```

- **`commit` is the commit it says it was made from:** `head`, `base`, or a commit ID for an index that doesn't match.
- **`index` is the index in SCIP's own JSON form.** `tests/scip.ts` encodes it with the schema that SCIP publishes.

The comparison goes both ways, so a fact the case doesn't list fails too. Whatever a case says, a file with an unresolved reference also fails when its `semantics` is `available`, or when its reason doesn't give their number. For an edge of the kind `http`, its `framework` is held to that instead. Diagnostics aren't compared.

### Adding a case

1. Write the project under `source/head/`, as small as shows one thing. Git leaves out whatever `.gitignore` names, like `dist/` and `node_modules/`, so a case can't hold a file there.
2. Write `expected.json` from what the language means, and not from what the engine prints. A wrong answer copied into a case is a wrong answer the suite protects.
3. For a link that a wrong rule could send elsewhere, add the file it would lead to.
4. Run the suite.

### Adding a language

Add a folder for it in `fixtures/languages/`. The suite finds the folder and runs it on the engine that ships, so no line of the checks changes. It can't tell whether the cases are enough, so a review holds them to this list:

- each kind of declaration and reference, after a character of several bytes,
- each way the language finds a file, and two project roots that give one name a target each,
- an import of another package of the same repository, and one from outside,
- each known gap, as `unresolved`,
- a file read in part and one not read at all, beside a file that is read whole,
- a change where the source isn't read any more, one where it can't be parsed, and one where the import is really gone.

### Adding a mixed case

A case in `fixtures/languages/mixed/<case>/` holds files of two or more languages, with imports. It's for what one language could do to another, so a case about one language goes in that language's folder. Together, the mixed cases cover:

- files of two languages with one name in one folder,
- a kind of file that no adapter reads, and a file with no extension,
- nested roots that hold both languages,
- a file of each language that isn't read whole, beside whole files of the other,
- a gap in each language, each counted in its own file,
- a change in one language while a file of the other breaks.

A root that two languages share gives its reasons in the order of the adapters' names, so Python's come before TypeScript's.

### Adding a case for a service

A case in `fixtures/languages/services/<case>/` holds a client that sends HTTP requests, a server that answers them, and the OpenAPI document that describes both, or what is left when one is missing. It's for what `crates/frameworks` ties together. Together, these cases cover:

- a link that the document confirms, and the same one without the document, as a `candidate`,
- what can't be confirmed: another method, two services with one route, a path known only at run time, a router or an app mounted under a prefix, and a library that isn't read,
- an operation that no route answers, as `unresolved`,
- a change in the handler alone, a call that is added or removed and a route that is renamed,
- a document that can't be read any more, and each `left-out-…` case, where a link is missing only because it can't be told any more. It has to be unknown there, and never removed.

A new way to leave a link out gets a `left-out-…` case of its own.

### Reading a failure

Each problem names the case, the file and what is wrong. A project root's problem has the root's path as its file:

- **`lacks the …`** is something the case expects and the engine didn't give.
- **`has the …, which the case doesn't list`** is something the engine gave on top. A wrong span or a wrong target gives one of each, so compare the two.
- **`hides a gap`** is a file whose `semantics` don't say how many of its references are unresolved, or whose `framework` doesn't say it of its HTTP calls.
- **`can't be compared`** is a mistake in the case: its text isn't on its line, or is there more than once.
