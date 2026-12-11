---
description: Read the latest Lunarcron morning report and review the branches it made
argument-hint: [YYYY-MM-DD]
allowed-tools: Bash(lunarcron report:*), Bash(git diff:*), Bash(git log:*), Bash(git branch:*)
---

Run `lunarcron report`. If the user gave a date in $ARGUMENTS, run `lunarcron report --date <date>` instead.

Then summarise it task by task: what finished, what failed and why, and what was deferred. Keep each task to a line or two. Quote the assumptions Claude stated in its own summary, because those are what the user most needs to check.

For tasks that finished, offer to review the branch. If the user says yes, run the `git diff <base>...lunarcron/<id>` command from the report and walk through the changes. Do not merge anything unless the user asks.
