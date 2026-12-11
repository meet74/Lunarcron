---
description: Turn a rough idea into an overnight task and add it to the Lunarcron queue
argument-hint: <what you want done overnight>
allowed-tools: Bash(lunarcron:*), Bash(git rev-parse:*)
---

The user wants this done overnight, unattended:

$ARGUMENTS

Follow the overnight-task skill and write one clear, self-contained task. It must cover:

- Goal: the single outcome, in one or two sentences.
- Where: the exact files, folders or modules to touch, and what to leave alone.
- Done when: a check that can be run, such as a test command.
- Constraints: style rules, no new dependencies, no network, and so on.

Nobody will be around to answer questions at run time, so settle open points now. If a missing detail would change the result, ask the user once before queuing. Otherwise pick a sensible default and write it into the task as an assumption.

Show the finished task text to the user. Then add it to the queue from the current repository, passing the text on stdin with a heredoc:

```
lunarcron add --dir "$(git rev-parse --show-toplevel)" - <<'TASK'
<the task text>
TASK
```

Report the task id that `lunarcron add` prints, and say that `/lunarcron:tonight` shows the queue and the command to start the run.

If `lunarcron` is not found, tell the user to install it with `npm install -g github:meet74/lunarcron`. If the directory is not a git repository, say so and stop.
