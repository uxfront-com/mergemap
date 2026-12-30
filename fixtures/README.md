# Fixtures

Three recorded reviews, as documents of the review contract in `packages/contracts`. Each one has an `expected.json` that says what the code reading it must compute. They need no network and no credentials, and every project, path and name in them is made up.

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
- **Nothing else belongs here.** `tests/fixtures.ts` lists every file the rule has no place for.

## What stands for nothing

A fixture holds no repository, so some values are the hash of a label, and nothing can be computed from them:

- The three revisions of each comparison: `targetTip`, `base` and `head`. A commit's `base` is the `head` of the commit before it.
- The `newBlob` of a file with no text under `source/head/`, and the `oldBlob` of one with none under `source/base/`.

Every digest is real, and `packages/review/src/digest.ts` computes each one: a file's `patchDigest`, a pattern's `manifestDigest`, and the `contextDigest` of an anchor and of a review mark. The `patchDigest` of a file with no text here is computed from its stand-in blob IDs. A blob's ID with a text and a pattern's `id` are real too, from `tests/fixtures/digest.ts`.

## Reading a fixture

`openFixture` in `packages/replay` serves a fixture to a client, in a browser build or in Vitest. It gives everything here but `expected.json`, which only the tests read:

```ts
const fixture = await openFixture("pr-482");
const inventory = await compareRevisions(fixture.review.manifest.comparison, fixture);
```

`tests/replay.test.ts` runs the review logic over each fixture, and compares what it computes with `expected.json`.

## Changing a fixture

Never edit a `.json` file here, or the text of `scale/patterns`. Change the fixture's description in `tests/fixtures/`, or the hand-written text under its `source/`, then run:

```bash
pnpm run generate
```

The gate fails when a generated file isn't what the generator writes, and when `tests/fixtures.ts` finds a problem: a document its schema refuses, an ID that leads nowhere, a review path's stop or edge that isn't in the manifest, an anchor whose digest isn't its blob's, a patch digest or line totals that aren't the change's, a finding on a line the change doesn't add, a commit that doesn't start where the one before it ended, or an `expected.json` the documents don't give.
