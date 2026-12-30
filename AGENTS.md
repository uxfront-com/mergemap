# Mergemap

Mergemap's public repository: the review client, the CLI, the runner and the analysis engine, in TypeScript and Rust. It builds and tests with no credentials and no private registry. For now it holds the workspace, the gate and two placeholders that later work fills: `packages/contracts` and `crates/engine`.

## Layout

| Path                      | What it is                                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `apps/*`, `packages/*`    | The pnpm workspace (`pnpm-workspace.yaml`). Turborepo runs each package's `typecheck` and `test` scripts (`turbo.json`) |
| `crates/*`                | The Cargo workspace (`Cargo.toml`). Cargo runs outside Turborepo                                                        |
| `tests/`                  | Checks on the repository itself, like the licence test                                                                  |
| `LICENSE.md`, `LICENSES/` | Which licence covers each path, and the two full texts                                                                  |

## Commands

The gate, everything CI runs on a pull request. CI reads this line from this file, so a check added to it reaches CI with no other edit:

```bash
pnpm install --frozen-lockfile && pnpm run typecheck && pnpm run lint && pnpm run format:check && pnpm run test && cargo test --locked --workspace  # the gate
```

The first run downloads Node and the Rust toolchain, at the versions the repository pins:

- **Node** is `devEngines.runtime` in the root `package.json`. pnpm downloads it and runs every script with it, so run scripts with `pnpm run` or `pnpm exec`, never with a bare `node`, which is whatever your machine has.
- **Rust** is `rust-toolchain.toml`. rustup installs it, with `clippy` and `rustfmt`, on the first `cargo` call.
- **pnpm** is `packageManager` in the root `package.json`.

`pnpm run lint` runs oxlint and then `cargo clippy`, and `pnpm run format:check` runs oxfmt and then `cargo fmt`, so one script covers both languages. `pnpm run format` fixes what the format check reports.

The narrower loops:

- **One package:** `pnpm --filter @mergemap/contracts run test`, or `typecheck`.
- **One crate:** `cargo test --locked -p mergemap-engine`.
- **The licence test:** `pnpm exec vitest run tests/licences.test.ts`.

## Things that change together

- **A new package or crate:** its manifest's `license` field and a `LICENSE` copy of that licence's text from `LICENSES/`. A path with a licence other than the default also gets a row in `LICENSE.md`. The licence test fails without them.
- **A new check:** the gate line above. `.github/workflows/ci.yml` changes only when a check needs something the gate line can't give it.
- **A version shared by several packages:** the `catalog` in `pnpm-workspace.yaml`, then `pnpm-lock.yaml`.
- **The Node or Rust version:** its pin, and nothing else. No workflow names a version.
- **`.editorconfig`:** a copy of the one in `uxfront-com/.github`. Change it there, then copy it.

## Releases

Nothing here is published yet. Every package is `"private": true` and every crate is `publish = false`, and a merge to `main` releases nothing. No workflow publishes, versions or tags.

## Where to look next

- `LICENSE.md`, before you add a package or a crate.
- `.github/workflows/ci.yml`, for what CI does around the gate line.
