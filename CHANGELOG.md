# Changelog

## 0.1.0

First release.

- Queue tasks with `lunarcron add`, from a prompt, a file or stdin.
- `lunarcron run` starts now, or waits for a time with `--at`.
- Each task runs with `claude -p` in its own git worktree on a `lunarcron/<id>` branch.
- Waits for a usage limit reset once, then tries once more. Long waits (weekly limits) defer the task and stop the run.
- Morning report written to `~/.lunarcron/reports/`.
- Keeps the machine awake during a run on macOS, Windows and Linux.
- Claude Code plugin with `/lunarcron:queue`, `/lunarcron:tonight`, `/lunarcron:report` and an `overnight-task` skill.
