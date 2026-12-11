---
name: overnight-task
description: How to write a task that Claude Code can finish unattended overnight. Use when queuing work with Lunarcron or when asked to prepare a task for an unattended run.
---

# Writing an overnight task

An overnight task runs with nobody watching. Claude cannot ask a question, and nobody will approve a permission prompt. A task that works at 3am is one where everything Claude needs is already written down.

## What a good task has

1. One outcome. "Add pagination to the orders list endpoint" is one outcome. "Clean up the API and add pagination" is two; queue them separately.
2. Exact scope. Name the files, folders or modules to change, and say what must stay untouched.
3. A check that can be run. Give the command that proves it works, such as `npm test` or `pytest tests/orders`. If tests do not exist for the area, say what to add.
4. Constraints. No new dependencies, keep the public API, follow the existing style, do not touch the lockfile, and so on.
5. Decisions already made. If there is a choice to make, make it in the text. Where something is truly open, tell Claude to pick the simplest option and note it in the final summary.
6. A size that fits. Aim for under about an hour of work. If it is bigger, split it into tasks that each stand alone and leave the repo working.

## What to avoid

- Questions, or wording that waits for a reply ("let me know which you prefer").
- Vague goals like "improve performance" or "make it better".
- Work that needs the network, secrets, a running database, or a browser, unless the task says how to get them.
- Tasks that depend on another queued task finishing first. Each task starts from the repo's current branch, not from another task's branch.

## Template

```
Goal: <one or two sentences>

Scope: <files or folders to change>. Do not touch <what to leave alone>.

Done when: <command> passes, and <observable behaviour>.

Constraints:
- <rule>
- <rule>

If something is unclear, choose the simplest option and list it under
"Assumptions" in your final summary.
```

## Example

```
Goal: Add a --json flag to the `export` command that prints the result as JSON.

Scope: src/commands/export.js and its test file. Do not touch the other commands.

Done when: `npm test` passes, and `export --json` prints valid JSON with the same
fields as the table output.

Constraints:
- No new dependencies.
- Keep the default output unchanged.

If something is unclear, choose the simplest option and list it under
"Assumptions" in your final summary.
```
