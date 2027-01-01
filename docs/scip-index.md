# Link calls with a SCIP index

Mergemap links the imports it can follow, and for now it links no call. A SCIP index fills that in: an indexer works out what each name refers to, and Mergemap takes its links when the index matches the commits you review. At the end of this guide, a call in the review leads to the file that declares its function.

You need a Git checkout of your project, its dependencies installed, and an indexer. We tried two of them: [`scip-typescript`](https://github.com/sourcegraph/scip-typescript) for TypeScript and JavaScript, and [`scip-python`](https://github.com/sourcegraph/scip-python) for Python. Mergemap never runs an indexer for you.

## Make an index of your branch

Commit your changes first, so the files that the indexer reads are the files of the commit. Then run the indexer at the top of the repository, since Mergemap finds a file by its path from there:

```bash
npx @sourcegraph/scip-typescript index --output head.scip
git rev-parse HEAD > head.scip.commit
```

The second line saves the commit ID beside the index. A SCIP index has no field for its commit, so this file is how Mergemap knows what the index was made from. It has the index's name with `.commit` at the end, and holds one full commit ID.

For a pnpm workspace, add `--pnpm-workspaces` to the first line.

For Python, the indexer is another package:

```bash
npx @sourcegraph/scip-python index . --project-name my-project --output head.scip
git rev-parse HEAD > head.scip.commit
```

Mergemap finds the calls and imports in your files, and an index says where each one leads. It reads TypeScript, JavaScript, Vue and Python files for now, so an index of another language gives no links.

## Make one of the base too

A review compares your branch with the commit it started from. Make an index of that commit as well, in a second worktree:

```bash
git worktree add ../base "$(git merge-base main HEAD)"
```

Install the dependencies there, run the indexer at its top, and save its commit ID the same way, as `base.scip` and `base.scip.commit`. Once you've reviewed, `git worktree remove --force ../base` takes the folder away.

With an index of your branch alone, Mergemap can't tell a new call from an old one in a file that had other calls before. It shows the call's link as unknown on the base, and doesn't call it added. With both indexes, you see which links your change adds and removes.

## Review with the indexes

Name each index with `--index`:

```bash
mergemap --target main --index head.scip --index ../base/base.scip
```

The order doesn't matter, since each index says which commit it's for. All of them together can take 128 MiB.

A call in a file you changed now leads to the file that declares its function. An index that can't be used doesn't stop the review. You get one message about it, in the terminal and at the top of the page, and the review goes on without its links.

## What makes an index stale

An index matches one commit. It's stale after any of these:

- **A new commit on your branch,** an amend and a rebase included.
- **A new merge base,** after you merge or rebase onto the target.

Make the index again and save the new commit ID with it. An index from another repository never matches, even when the two have files with the same paths.

Mergemap checks the files too. Each place the index names has to be inside its file, and each definition has to be where the index says. One that isn't there refuses the whole index.

This check has a limit: if you save a commit ID beside the wrong index, and no definition moved between the two commits, the index passes. So save the ID right after the indexer runs, as the commands above do.

## Fix an index that isn't used

Each message names the index. This is what the rest says:

| The message says                                                                           | What to do                                                                           |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| It is too large, so it isn't used. All indexes together can take 128 MiB                   | Give fewer indexes, or index only the packages you changed                           |
| It can't be read as SCIP, so it isn't used                                                 | Run the indexer again. The file is cut short, or it isn't an index                   |
| It has no commit ID saved beside it, so nothing shows that it matches                      | Check out the commit it was made from, and run both commands again                   |
| It doesn't match this review, so it isn't used. It was made from another commit            | Make an index of one of the two commits that the message names                       |
| It doesn't match the files of a commit, so it isn't used. The first that differs is a file | Run the indexer again with no uncommitted change, and save the commit ID right after |
| It names no file that could be checked, so it isn't used                                   | Run the indexer at the top of the repository                                         |

An index that doesn't exist, or that Mergemap isn't allowed to read, ends the command with an error.

## What an index doesn't link

Where Mergemap already links an import, or guesses at the same file, its own link stays as it is, so nothing counts twice.

Some references stay without a link, even with an index that matches:

- **A call that Mergemap doesn't find on its own,** like `(0, run)()`. If a change rewrites a call in that form, its link reads as removed.
- **A call within one file,** or of a function from a package outside the repository.
- **A name that several files declare,** like an interface that two files extend.
- **A file with a place that can't be counted.** `scip-python` doesn't say how it counts columns, so a file with a call after a character outside ASCII, on the same line, gets no link.

## Next steps

- Describe what your code does, so the reviewer sees that beside the calls: [Behavior descriptions](behavior-descriptions.md).
