---
description: Show the Lunarcron queue and how to start tonight's run
allowed-tools: Bash(lunarcron list:*), Bash(lunarcron status:*)
---

Run `lunarcron list` (add `--all` if the user asks about finished tasks) and then `lunarcron status`.

Summarise in a few lines: how many tasks are waiting, what each one is (id, title, repo), whether a run is already going, and when the last report was written.

If tasks are waiting, suggest the command to start the run. If the user has told you when their usage limit resets, use it:

```
lunarcron run --at <reset time>
```

For example `lunarcron run --at 3:10am`. If you do not know the reset time, ask for it, or suggest `lunarcron run --now` for an immediate start. Remind the user to run it in a terminal of their own, to keep the computer plugged in and awake (a closed laptop lid can still sleep it).

Do not start the run yourself.
