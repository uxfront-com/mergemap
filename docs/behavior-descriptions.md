# Behavior descriptions

A behavior description says what a system, a subsystem or a file does, in Markdown that your team commits. When a change edits one, the reviewer sees the old and the new wording beside the code.

You can write a description in two places: a record under `.mergemap/behavior/`, or a document you already have and map to its owner. Mergemap reads both from the commits it compares, so an edit you haven't committed doesn't show.

## Write a record

A record is any `.md` file under `.mergemap/behavior/`, in folders too:

```markdown
---
scope: subsystem
owner: execution
---

Runs the steps of a workflow.

## Retries {#retries}

A failed step runs again, 4 times at most.
```

The front matter goes between two lines of `---`, at the very top. It needs two keys, one to a line:

| Key     | Value                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `scope` | `system`, `subsystem` or `file`                                                                                                 |
| `owner` | The ID that `codespace.json` gives the system or the subsystem, or the path of the file from the root, like `src/jobs/retry.ts` |

Mergemap ignores other keys. The value is everything after the colon, so a comment on the same line becomes part of it.

You can name the file as you like. Renaming a record, or moving a section to another record of the same owner, changes nothing in the review.

## Map a document you already have

If your team already describes a system, a subsystem or a file in another Markdown document, you can leave the document where it is and list it in `.mergemap/documents.json`:

```json
{
	"version": 1,
	"documents": [{ "path": "docs/queues.md", "scope": "subsystem", "owner": "queues" }]
}
```

`scope` and `owner` mean the same as in a record, and `path` starts at the root of the repository. Mergemap skips the front matter of a mapped document.

Each commit is read with its own mapping. On the change that adds a document to the mapping, the reviewer sees "Undocumented" for the old wording, since the old commit doesn't map it.

## Split it into sections

Each line that begins with `## ` starts a section, and the section holds everything up to the next one. The reviewer sees only the sections that changed. The text before the first `##` is a section too, and if the document opens with a title on a `# ` line, the title stays out of it.

These don't start a section:

- A `###`, which belongs to the section it's in.
- A `##` with anything before it on its line, like one in a list or a quote.
- A `##` inside a code fence, or inside a comment that begins a line.
- A heading underlined with `---`. A document that uses only those is one section.

A heading with nothing under it counts as no text.

## Give a section an ID

Mergemap finds a section in the old and the new commit by its ID. End the heading with one, like `## Retries {#retries}`, and you can reword the heading later. An ID starts with a letter or a digit, then takes letters, digits, `.`, `_` and `-`.

Without one, the ID comes from the heading: lower case, with letters, digits, `-` and `_` kept, and a hyphen for each space. The heading "A failed step" gives `a-failed-step`. If you edit that heading, the reviewer sees one section removed and another added.

An ID has 200 characters at most. Two sections of the same owner can't share one, even in different files.

## What the reviewer sees

| Your change                                | Before                  | After                   |
| ------------------------------------------ | ----------------------- | ----------------------- |
| Edits a section                            | The old text            | The new text            |
| Adds a section                             | "Undocumented"          | The new text            |
| Removes a section                          | The old text            | "No longer documented"  |
| Changes the code and leaves its text alone | "No description change" | "No description change" |

If you rename a file and update the `owner` that names it, its description stays with it.

## Fix a description that isn't used

A description Mergemap can't use never stops the review. The terminal names each one with the reason, and the page shows the first 5. If a section could be missing only because of the problem, the reviewer doesn't see it as added or removed, since Mergemap can't tell. Fix the file, and it shows again.

| The message says                                                 | What to do                                                                           |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| It's a symbolic link, a submodule or a file where a folder goes  | Commit the files themselves under `.mergemap/behavior/`                              |
| It doesn't start with front matter                               | Put `scope` and `owner` between two lines of `---` at the top                        |
| Its `scope` isn't one of the three, or it has no `owner`         | Fix that line of the front matter                                                    |
| `codespace.json` doesn't define the owner, or can't be used      | Use an ID that `codespace.json` has, or fix `codespace.json`                         |
| It names a file that isn't there, or that is now at another path | Write the file's path as it is in that commit                                        |
| It's over 256 KiB                                                | Split it into several records                                                        |
| With it, the descriptions there would hold more than 16 MiB      | Shorten the descriptions, or map fewer documents                                     |
| It's binary or not in this clone                                 | Save it as UTF-8, or fetch the commits in full                                       |
| A section has no ID                                              | End the heading with an ID, like `{#retries}`                                        |
| Two sections are the same one                                    | Give one of the headings its own ID                                                  |
| Two files each open with text about the same owner               | Put the text of one under a `##` heading                                             |
| The mapping isn't used                                           | Fix `.mergemap/documents.json` as the message says. It has the same limit of 256 KiB |
| The mapping names a document that isn't there or has a new path  | Write the document's path as it is in that commit                                    |
