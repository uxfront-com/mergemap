# Mergemap

Mergemap's public repository: the review client, the CLI, the runner and the analysis engine, in TypeScript and Rust. It builds and tests with no credentials and no private registry. For now it holds the workspace, the gate, the review contract in `packages/contracts` and `crates/contracts`, the review logic in `packages/review` and `packages/graph`, read-only Git access in `packages/git`, the impact map's geometry and drawing in `packages/terrain`, three recorded reviews in `fixtures/`, the package that serves them, `packages/replay`, the reader's theme and controls in `packages/ui`, the local storage in `packages/sqlite`, the review API's routes in `packages/api`, the snapshot of a comparison in `packages/snapshot`, the review app in `apps/web`, the `mergemap` command in `apps/cli`, which opens a local comparison in that app, the analysis engine in `crates/engine`, `crates/cli` and `crates/languages/core`, with no language adapter yet, and the Node bridge that runs it, `packages/analyzer`.

## Layout

| Path                      | What it is                                                                                                                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/*`, `packages/*`    | The pnpm workspace (`pnpm-workspace.yaml`). Turborepo runs each package's `build`, `typecheck` and `test` scripts (`turbo.json`)                                                                                                                                                                         |
| `crates/*`                | The Cargo workspace (`Cargo.toml`). Cargo runs outside Turborepo, except for the engine that `packages/analyzer` builds                                                                                                                                                                                  |
| `packages/contracts`      | The review contract: one JSON Schema for each record in `schemas/`, an example of each in `examples/`, and `validate` in `src/`, over validators compiled ahead of time                                                                                                                                  |
| `crates/contracts`        | The contract's Rust types, generated from the same schemas, and the version check in Rust                                                                                                                                                                                                                |
| `crates/languages/core`   | What a language adapter implements: the `LanguageAnalyzer` trait and the types that cross it                                                                                                                                                                                                             |
| `crates/engine`           | The analysis engine: reads one request, runs the adapters and answers for every file. `src/request.rs` holds the request's limits                                                                                                                                                                        |
| `crates/cli`              | The `mergemap-engine` executable: standard streams, the exit code and the list of adapters                                                                                                                                                                                                               |
| `packages/review`         | What a review does with contract records: the file inventory, each file's patch from its two texts, anchors, the comments and the decision that events add up to, trace order, exact patterns, and marks by hand or in a batch, with undo                                                                |
| `packages/graph`          | Who owns each file, from `codespace.json` or from its folders, and the file edges grouped by the endpoints a reviewer sees                                                                                                                                                                               |
| `packages/git`            | A local repository, read through the installed Git: the pinned comparison, every changed path, every file of a revision and the text of its blobs. It writes nothing, fetches nothing and runs none of the repository's code                                                                             |
| `packages/terrain`        | The impact map: a fixed layout of a review, computed in a worker or directly, with its camera and its Canvas 2D drawing. No Vue and no DOM: its `tsconfig.json` leaves the `dom` library out, so a reference to the page fails `typecheck`                                                               |
| `packages/replay`         | The recorded reviews, served through the interfaces of `packages/review`: `openFixture("pr-482")`, in a browser build or in Vitest                                                                                                                                                                       |
| `packages/ui`             | The reader's theme, as `tokens.css` and as plain data, and its button, menu, dialog and field: native Vue by default, and Inkline 5 when a build sets `MERGEMAP_UI=inkline`. A page that uses them imports `@mergemap/ui/tokens.css` and sets `data-theme="dark"` on its `<html>`                        |
| `packages/sqlite`         | What stays on a reviewer's disk, in one folder for each account and workspace: the cached snapshots in `index.sqlite`, and the marks, events, drafts and unsent actions in `log.sqlite`                                                                                                                  |
| `packages/api`            | The review API as a Hono app to mount at `/api/v1`: `reviewRoutes(host)`, the `ReviewHost` a program implements to serve it, and `reviewClient(fetch)`, which calls it. It knows no session, no storage and no Git                                                                                       |
| `packages/snapshot`       | A review's snapshot: a pinned comparison's files with their owners, and the engine's messages as edges, anchors and coverage, with each file's patch. `openDraft` gives the files the engine needs, and `finish` saves the result                                                                        |
| `packages/analyzer`       | The Node bridge to the engine: builds `mergemap-engine` into `dist/<Rust target>/`, sends it a comparison's files and gives back a complete answer or one error. It reads no Git and saves nothing                                                                                                       |
| `apps/web`                | The review app: a Nuxt app with no server rendering, built to static files in `dist/public`. Its address holds the selection, and `localStorage` or a live review's command the marks and notes. Only `app/plugins/`, `app/pages/` and `app/app.vue` import `nuxt/app`, so the rest runs in plain Vitest |
| `apps/cli`                | The `mergemap` command: analyzes a comparison of the checkout it runs in, saves it, and serves the app and its API to this machine alone. `src/main.ts` holds the order of a run, `local-host.ts` the `ReviewHost`, and `server.ts` what a request has to pass. `dist/` holds the app and the engine too |
| `fixtures/`               | Three recorded reviews as contract documents, each with the projections it should give (`fixtures/README.md`)                                                                                                                                                                                            |
| `tests/`                  | Checks on the repository: the licence, boundary and fixture tests, and the stale check. The replay, regression and terrain suites, which run the packages over the fixtures. `tests/fixtures/` writes the fixtures, and `tests/benchmark/` times the reader                                              |
| `LICENSE.md`, `LICENSES/` | Which licence covers each path, and the two full texts                                                                                                                                                                                                                                                   |

## Commands

The gate, which CI runs on every pull request beside three more jobs, `Inkline`, `Browsers` and `Benchmark`. CI reads this line from this file, so a check added to it reaches CI with no other edit:

```bash
pnpm install --frozen-lockfile && pnpm --filter @mergemap/ui exec playwright install --only-shell chromium && pnpm run build && pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm run test && cargo test --locked --workspace  # the gate
```

The first run downloads Node and the Rust toolchain, at the versions the repository pins:

- **Node** is `devEngines.runtime` in the root `package.json`. pnpm downloads it and runs every script with it, so run scripts with `pnpm run` or `pnpm exec`, never with a bare `node`, which is whatever your machine has.
- **Rust** is `rust-toolchain.toml`. rustup installs it, with `clippy` and `rustfmt`, on the first `cargo` call.
- **pnpm** is `packageManager` in the root `package.json`.
- **Chromium** is the build Playwright pins. The gate line installs it, and the control suite of `packages/ui` and the browser tests in `tests/e2e/` run in it.

CI's `Inkline` job runs both on Inkline 5, outside the gate: the control suite, then the browser tests on an app built with it. Its `Browsers` job runs the small-screen tests and the whole-review journeys in WebKit and Firefox.

`packages/git` and its tests run the `git` on your `PATH`: 2.34 or later, and 2.45 or later for the tests, since they read a partial clone. macOS and Linux are covered, and Windows isn't tested.

`pnpm run lint` runs oxlint and then `cargo clippy`, and `pnpm run format:check` runs oxfmt and then `cargo fmt`, so one script covers both languages. `pnpm run format` fixes what the format check reports.

`pnpm run generate` rewrites `packages/contracts/src/generated.ts`, `validators.generated.js` and its types beside it, and `crates/contracts/src/generated.rs` from the schemas, `packages/ui/src/tokens.css` from `src/tokens.ts` beside it, and every `.json` file under `fixtures/`, with the text of `fixtures/scale/patterns`, from `tests/fixtures/`. The gate fails when any of them is stale. The Rust generator is a test of its crate, so the crate has to compile first: when a stale `generated.rs` stops it, restore the file from the last commit, then generate.

The narrower loops:

- **One package:** `pnpm --filter @mergemap/contracts run test`, or `typecheck`. The others are `@mergemap/review`, `@mergemap/graph`, `@mergemap/git`, `@mergemap/terrain` and `@mergemap/sqlite`, whose tests start processes of their own and take about 10 seconds. `@mergemap/replay` has only `typecheck`, since the root suites test it: Turborepo caches a package's tests by its own files, and would miss a changed fixture.
- **One crate:** `cargo test --locked -p mergemap-engine`, or `-p mergemap-contracts`, `-p mergemap-language-core` or `-p mergemap-cli`. Run the last one without `--test`, which skips building the example its tests start.
- **The engine through the contract:** `pnpm exec vitest run tests/engine.test.ts`, which builds the executable and checks its output with `validate`.
- **The Node bridge:** `pnpm --filter @mergemap/analyzer run test`, on a fake engine, in about 12 seconds. On the real one, `pnpm run build && pnpm exec vitest run tests/analyzer.test.ts`. `pnpm exec vitest run tests/native-cache.test.ts` holds what makes Turborepo build the engine again.
- **Another engine build:** `MERGEMAP_ENGINE_TARGET` takes a Rust target of `packages/analyzer/src/platforms.ts`, this machine's by default, and `MERGEMAP_ENGINE_PROFILE` a Cargo profile, `release` by default. Each build replaces the last one in `dist/`.
- **The controls:** `pnpm --filter @mergemap/ui run test` on native Vue. For Inkline 5, run `pnpm --filter @mergemap/ui run inkline` once, which builds it from its public source into `packages/ui/.inkline/`, then `test:inkline` and `typecheck:inkline`. Never set `MERGEMAP_UI=inkline` for a `build` before the gate: `dist/` would hold Inkline.
- **The app on Inkline 5:** after that `inkline` script, `MERGEMAP_UI=inkline pnpm run build && pnpm exec playwright test --project=built`. Then run a plain `pnpm run build`, so `dist/` holds native Vue again.
- **The review API:** `pnpm --filter @mergemap/api run test`, which runs the cases of `src/host-cases.ts` on a made-up host in memory.
- **The command:** `pnpm --filter @mergemap/cli run test`, which runs `hostCases` on SQLite too. On the built command, `pnpm run build && pnpm exec vitest run tests/cli.test.ts`, in about 30 seconds, and `pnpm exec playwright test --project=cli` in a browser. Both start `apps/cli/dist/main.mjs`, so build after each change. To try it, run `node <this repository>/apps/cli/dist/main.mjs` in any checkout, with `MERGEMAP_HOME` set to an empty folder, so your own reviews stay out of it. `MERGEMAP_DEBUG=1` shows the stack of an unexpected error.
- **The stale checks:** `pnpm exec vitest run tests/generated.test.ts` for TypeScript, the validators, the tokens and the fixtures, and `cargo test --locked -p mergemap-contracts --test generated` for Rust.
- **The licence test:** `pnpm exec vitest run tests/licences.test.ts`.
- **The fixture test:** `pnpm exec vitest run tests/fixtures.test.ts`.
- **The replay suite:** `pnpm exec vitest run tests/replay.test.ts`, which compares the review logic's results with each `expected.json`.
- **The regression suite:** `pnpm exec vitest run tests/regression.test.ts`, which holds the behavior a reviewer relies on.
- **The snapshot:** `pnpm --filter @mergemap/snapshot run test`, which takes about 25 seconds, since each test builds a repository. `pnpm exec vitest run tests/snapshot.test.ts` runs the real engine between its two steps.
- **The terrain suite:** `pnpm exec vitest run tests/terrain.test.ts`, which lays out and draws the fixtures. The tests on made-up reviews are in the package.
- **The review app:** `pnpm --filter @mergemap/web run dev` serves it, and `run test` runs its stores and its address on a made-up review. A test that needs a fixture goes in `tests/`, since Turborepo would miss a changed one.
- **The browser tests:** `pnpm run build && pnpm exec playwright test`. They open the built app and the development server, and never build it themselves. Add `--project=built` or `-g` for fewer. `live-review` in place of both runs the app on a made-up command, and `--project=cli` the built one.
- **The other browsers:** `pnpm --filter @mergemap/ui exec playwright install webkit firefox` once, then `pnpm run build && pnpm exec playwright test --config playwright.browsers.config.ts`.
- **The benchmark:** `pnpm run benchmark`, which builds the app, plays one recorded route over the impact map and times three heavy cases, each beside its budget. Add `--project=desktop` for the route in your installed Chrome, `--project=constrained` for the same with the processor slowed 4 times, or `--project=ci` for what CI's `Benchmark` job runs, in Playwright's Chromium. Run it with nothing else going. `MERGEMAP_BENCHMARK_DELAY=<ms>` holds up each drawing of the map, to show that a slower map fails.
- **The boundary test:** `pnpm exec vitest run tests/boundary.test.ts`. Add `-t` with `import`, `lockfile`, `"source map"` or `workflow` for one rule.

## The boundary

This repository is public, so the boundary test fails whatever it can't show to be public. `tests/boundary.ts` holds its four rules, and each violation names its file:

- **Imports:** a source file under `apps/`, `packages/` or `crates/` imports only a path inside the repository, a Node built-in, its own package, a `#` import with an entry in its `package.json`, or a dependency that `pnpm-lock.yaml` resolves to a public place. A crate's dependencies come from crates.io or a path inside the repository.
- **Lockfiles and settings:** every entry in `pnpm-lock.yaml` and `Cargo.lock` resolves from a public registry, and no committed `.npmrc`, `pnpm-workspace.yaml` or `.cargo/config.toml` sets a registry or a credential.
- **Source maps:** every source map the build wrote, as a `*.map` file or inline at the end of a `.js` or `.css` file, names only sources inside the repository. The gate builds before it tests, so the test reads the build's output.
- **Workflows:** no file in `.github/workflows/` holds a credential or refers to a stored secret, except `secrets.GITHUB_TOKEN`.

The test reads the files in your checkout and never your own npm settings. CI checks those on its runner, in the step before the gate.

## Things that change together

- **A new package or crate:** its manifest's `license` field and a `LICENSE` copy of that licence's text from `LICENSES/`. A path with a licence other than the default also gets a row in `LICENSE.md`. The licence test fails without them. A crate outside `crates/languages/` also gets its name in the `members` of `Cargo.toml`, and every crate takes the workspace's lints.
- **A schema in `packages/contracts/schemas`:** its example in `examples/`, the tests that name its fields, and the generated files and the fixtures, which `pnpm run generate` rewrites. A new record also gets its line in `src/schemas.ts`, in `src/test-support.ts` and in `crates/contracts/tests/contract.rs`. A new required field, a removed field, a new enum value and a field that newly takes `null` each raise the major version in `schemas/version.json`. An optional field doesn't. An integer carries `minimum`, `maximum` and `format: uint32`, so TypeScript and Rust take the same range.
- **How a record is validated:** Ajv's options in `packages/contracts/scripts/validators.ts`, then `pnpm run generate`. `src/validate.ts` imports no compiler, since the page's policy refuses code made from a string.
- **What a reviewer can do in a review event:** `ReviewAction` in `common.schema.json`, then `packages/api/src/events.ts`, which checks and applies it, and `packages/review/src/notes.ts`. A new action raises the contract's major version.
- **A review host:** a test that runs `hostCases` from `@mergemap/api/host-cases` on it, and `sharedHostCases` when more than one person calls it, as `packages/api/src/routes.test.ts` does. A new case goes in `packages/api/src/host-cases.ts`, so every host runs it. The host answers unknown paths under `/api`, and checks a request's `Host` and `Origin`.
- **The engine's protocol:** `protocol` in `schemas/version.json`, when an engine and a runner of two versions could no longer talk. It is apart from the contract's `version`, and generated as `PROTOCOL_VERSION`.
- **A limit of a request:** `Limits` in `crates/engine/src/request.rs`, the description that quotes it in `analyzer-message.schema.json`, and `limits` in `packages/analyzer/src/request.ts`.
- **The format of `codespace.json`:** `codespace.schema.json`, then `packages/graph/src/codespace.ts`, which holds the rules no schema can say and the version it reads.
- **A rule for owners, renames or a snapshot's assembly:** `RULES_VERSION` in `packages/snapshot/src/ids.ts`, when the same input now gives another snapshot.
- **A crate the engine's answers depend on:** `CRATES` in `crates/engine/version.rs`, so the engine's version follows it.
- **A language adapter:** its crate under `crates/languages/`, and its entry in `crates/cli/src/main.rs`.
- **A fixture:** its description in `tests/fixtures/`, or its text under `source/`, then `pnpm run generate`. Never edit a `.json` file under `fixtures/`, or the text of `scale/patterns`, by hand. A new fixture also gets its module in `packages/replay/src/recorded/`, and its name in `packages/replay/src/index.ts`.
- **A control in `packages/ui`:** its contract in `src/contracts.ts`, then `src/native/` and `src/inkline/`, which both take their props and events from it. A test goes in `tests/controls.test.ts` and names neither implementation, since it runs on both.
- **A token:** `packages/ui/src/tokens.ts`, then `pnpm run generate`. A color that text or an edge uses also gets its pair in `packages/ui/tests/contrast.test.ts`, and one Inkline should follow gets its line in `src/inkline/theme.css`.
- **The Inkline version:** the commit in `packages/ui/scripts/inkline.ts`, then the `inkline` script and both `:inkline` checks.
- **The wording of the version diagnostic:** `packages/contracts/examples/incompatible-version.json`, then `src/validate.ts` and `crates/contracts/src/lib.rs`, which both have to give its messages.
- **A table in `packages/sqlite`:** a new migration at the end of its list in `src/migrations.ts`. Never edit a migration that is merged, since stores on disk have already run it.
- **A mark store:** a test that runs `markStoreCases` from `@mergemap/review/mark-store-cases` on it, as `packages/review/src/marks.test.ts`, `packages/sqlite/src/marks.test.ts` and `apps/web/app/review/browser-store.test.ts` do. A new case goes in `packages/review/src/mark-store-cases.ts`, so every store runs it. A package that runs them has a `turbo.json` like the one in `packages/sqlite`, so a changed case runs its tests again.
- **A package that builds:** a `build` script, and its output folder under `outputs` of the `build` task in `turbo.json`, so a cached build still restores the source maps the boundary test reads.
- **A new import alias, public host or stored secret a workflow needs:** its list in `tests/boundary.ts`. An alias is one a bundler resolves with no `imports` entry in `package.json`. One that starts with `#`, like Nuxt's `#imports`, needs that entry instead, so import Nuxt's own functions from `nuxt/app`.
- **A new check:** the gate line above. `.github/workflows/ci.yml` changes only when a check needs something the gate line can't give it.
- **A budget of the benchmark:** `tests/benchmark/budgets.ts`, the one place that holds them. One of CI's comes from ten runs in a row on its runner, with `--repeat-each=10` in a temporary commit: twice the highest time, 1.5 times the highest memory, each rounded up to two digits, and the highest count of stalls plus 3. Find out why a result went over before you raise its budget.
- **A version shared by several packages:** the `catalog` in `pnpm-workspace.yaml`, then `pnpm-lock.yaml`. A package with Vue files takes TypeScript from the `ts6` catalog, since `vue-tsc` crashes on TypeScript 7.
- **A tab, a parameter or an old name in the review app's address:** `apps/web/app/review/address.ts`, the one place that reads and writes an address. What `area`, `file` and `anchor` open is in `selection.ts` beside it, and a tab's link drops what its comparison can't show.
- **The impact map in the review app:** `apps/web/app/components/ImpactMap.vue`, which every screen with a map uses. The screen keeps the camera's `View`, and gives the selected file or area and each point's marker. In Review changes, `apps/web/app/review/map-selection.ts` says what a chosen point opens. On Overview, a point selects its system, subsystem or file, and `apps/web/app/review/impact.ts` says what Impact details lists for it. The layout stays out of every store, in `map-layout.ts` beside it.
- **Review changes in the review app:** `apps/web/app/components/ReviewChanges.vue`, which puts together the map, the navigator, both diffs and the bar. What each part shows is worked out without Vue in `apps/web/app/review/`: `navigator.ts` holds the tree, the search, the order that `Mark & next` follows and the rule for which path is a test's, and `placement.ts` says where evidence and comments go in a diff.
- **The other tabs in the review app:** `OverviewTab.vue`, `FindingsTab.vue`, `ChecksTab.vue`, `CommitsTab.vue` and `ActivityTab.vue` in `apps/web/app/components/`. The words they share for a status or a kind are in `apps/web/app/review/words.ts`, and `activity.ts` beside it puts the events in order.
- **The review app's header on a small screen:** `apps/web/app/components/folding-header.ts`, which measures it and keeps how much of the page it covers in `--header-cover`. Whatever sticks under it, or scrolls to a place, reads that variable. `apps/web/app/review/header-fold.ts` works out how far it folds.
- **Whether a finding is open:** `apps/web/app/stores/findings.ts`, the one place that reads and changes it, so every tab, the map and the decision agree.
- **What a reviewer does in the review app:** an action of `ReviewWork` in `apps/web/app/review/provider.ts`, then `browser-work.ts` beside it, which saves it for the recorded reviews, and `live-provider.ts`, which sends it as a review event. `apps/web/app/stores/work.ts` is the one place that calls them, except for findings, and says whether an action was saved. None of it enters the address.
- **Where the review app's data comes from:** `apps/web/app/plugins/provider.ts`, which gives the app its `ReviewProvider`: the one that the page's `mergemap-provider` tag names, `recorded` in the build and `local` once the `mergemap` command serves it. A screen or a store reads a review through that interface only. The pull request, its commits and its checks can be missing from a review, so a screen says when they are.
- **A route only the `mergemap` command has, under `/api/local`:** `apps/web/app/review/local-routes.ts`, and the made-up command in `live-support.ts` beside it, which the tests of a live review run on.
- **What the `mergemap` command serves:** a route of the review API goes in `packages/api`, and one only the command has in `apps/cli/src/local-routes.ts`, with its page's half as above. Every request passes `guard.ts` beside it first, and every `/api` route needs the session. A new kind of file, script or address the app loads needs its place in the policy in `app-files.ts`.
- **The `mergemap-provider` tag:** `apps/web/nuxt.config.ts` and `apps/cli/scripts/build.ts`, which sets it to `local` and fails unless each page has it once.
- **A package the command holds:** its dependency in `apps/cli/package.json`, so Turborepo builds the command again when it changes. `tests/native-cache.test.ts` checks it.
- **What the review app says of a file that wasn't analyzed:** `apps/web/app/review/coverage.ts`, the one place that decides it and holds its sentences. No screen may say that dependencies are absent or complete without asking it.
- **What the review app saves in the browser:** the check of its shape in `apps/web/app/review/browser-store.ts`. When a text saved before no longer passes it, `formatVersion` there goes up too.
- **The Node or Rust version:** its pin, and nothing else. No workflow names a version.
- **`.editorconfig`:** a copy of the one in `uxfront-com/.github`. Change it there, then copy it.

## Releases

Nothing here is published yet. Every package is `"private": true` and every crate is `publish = false`, and a merge to `main` releases nothing. No workflow publishes, versions or tags.

## Where to look next

- `LICENSE.md`, before you add a package or a crate.
- `.github/workflows/ci.yml`, for what CI does around the gate line.
- `packages/contracts/schemas/`, before you read or write a review record. `common.schema.json` holds what the records share.
- `crates/languages/core/src/lib.rs`, before you write a language adapter.
- `packages/review/src/digest.ts`, before you compute the `contextDigest` of an anchor or a mark, a change's `patchDigest` or a pattern's `manifestDigest`. It holds the one definition of each.
- `packages/review/src/patch.ts`, before you show or save a file's diff. `filePatch` computes the contract's `file-patch` record, and `locate` finds an anchor in it.
- `packages/git/src/process.ts`, before you run `git`. Every call goes through it, with the rules that keep a repository's code from running.
- `fixtures/README.md`, before you read or change a fixture.
