# Lunarcron

Queue Claude Code tasks before bed. Lunarcron runs them after your usage limit resets, each on its own branch, and leaves you a morning report.

It is a small command line tool with no dependencies. It uses your own `claude` install, runs one task at a time, and stops when the queue is empty.

```
$ lunarcron add "Add a --json flag to the export command. npm test must pass."
a3k9x2
$ lunarcron add --dir ~/code/api "Write tests for the billing module"
q8m2zt
$ lunarcron run --at 3:10am
Waiting until 03:10 ...

# next morning
$ lunarcron report
$ cd ~/.lunarcron/worktrees/shop-a3k9x2
$ git diff main...lunarcron/a3k9x2
$ git switch main && git merge lunarcron/a3k9x2
```

## Install

You need Node.js 18 or newer, git, and Claude Code (`claude`) already logged in.

```
npm install -g github:meet74/lunarcron
lunarcron doctor
```

An npm release will follow. `doctor` checks Node, git, your `claude` command and the data folder.

## Quick start

1. Inside a git repo, add a task: `lunarcron add "Refactor the date helpers and keep npm test green"`. You can also use `--file task.md`, or pass `-` and pipe the text in.
2. See the waiting tasks with `lunarcron list` (add `--all` to include finished ones).
3. Start the run for when your limit resets: `lunarcron run --at 3:10am`. Use `lunarcron run --now` to start immediately, and `--dry-run` to see what would happen.
4. In the morning, read `lunarcron report`. Use `--date YYYY-MM-DD` for an older day, or `--path` to print the file location.
5. Review a branch with the commands in the report, then merge what you like.

Task options for `add`: `--dir`, `--title`, `--model`, `--timeout <min>` and `--allow <tool>`. Other commands: `status`, `remove <id>`, `clean`, `config`, `doctor`. Run `lunarcron help` for the full list.

## How it works

For each task, in the order you added them:

1. Lunarcron makes a git worktree and a branch called `lunarcron/<id>`, starting from your repo's current commit.
2. It runs `claude -p` in that worktree. The task text goes in on stdin.
3. When Claude finishes, Lunarcron commits the changes on that branch and records the diff, cost estimate and Claude's own summary.
4. If Claude reports a usage limit, Lunarcron reads the reset time, waits for it, and resumes that task. If the reset is very far away (a weekly limit), or the same task hits a limit three times, the task is marked deferred and the run stops. It stays in the queue for next time.
5. When the queue is empty, it writes the report and exits.

Your working directory is never touched, because everything happens in the worktrees.

## Safety

- Each task gets its own branch and its own worktree. Nothing lands on your main branch until you merge it.
- Claude runs with `acceptEdits` and a short allowlist: read, edit, write, search, and a few git and test commands. Anything else is refused, since nobody is there to approve it. There is no bypass mode by default.
- Runs are bounded. Each task has a timeout (45 minutes by default), and the run ends when the queue does.
- Tasks that fail or time out are kept and reported. On a timeout, whatever Claude had changed is committed on the task branch as a partial commit. Nothing is retried in a loop.
- The computer must stay awake and plugged in for the whole run. Lunarcron asks the operating system to stay awake while it runs, but closing a laptop lid can still put it to sleep, so keep the lid open or change the power settings.
- Review the diff before you merge. The report shows the assumptions Claude made.

## Claude Code plugin

If you would rather queue tasks from inside Claude Code:

```
/plugin marketplace add meet74/lunarcron
/plugin install lunarcron@lunarcron
```

This gives you three commands and one skill:

- `/lunarcron:queue <task>` turns a rough idea into a clear task and adds it to the queue.
- `/lunarcron:tonight` shows the queue and the command to start the run.
- `/lunarcron:report` reads the morning report and offers to review a branch.
- The `overnight-task` skill holds the advice on writing a task that can finish without you.

The plugin only calls the `lunarcron` command, so install the CLI too.

## Updating and uninstall

To update, run the install command again. To remove Lunarcron, run `npm uninstall -g lunarcron`. The data folder `~/.lunarcron` stays until you delete it.

## Configuration

Data lives in `~/.lunarcron` (set `LUNARCRON_HOME` to move it). Settings are in `config.json` there. Use `lunarcron config` to read and change them, for example `lunarcron config set taskTimeoutMinutes 30`.

| Key | Default | What it does |
| --- | --- | --- |
| `claudeCommand` | `["claude"]` | Command used to start Claude Code |
| `model` | `"sonnet"` | Model for tasks that do not set their own |
| `permissionMode` | `"acceptEdits"` | Claude Code permission mode |
| `allowedTools` | read, edit, write, search, some git and test commands | Tools Claude may use without asking |
| `taskTimeoutMinutes` | `45` | Stop a task after this long |
| `fallbackWaitMinutes` | `60` | Wait this long if a limit message has no reset time |
| `maxLimitWaitHours` | `12` | If the reset is further away, defer the task and stop |
| `resetBufferMinutes` | `3` | Extra minutes after the stated reset |
| `keepAwake` | `true` | Ask the system not to sleep during a run |
| `worktreeRoot` | `null` | Where worktrees go. Default is inside the data folder |

`LUNARCRON_CLAUDE_CMD` (a JSON array) overrides `claudeCommand`. Add a `limitPatterns` list of regular expressions if your limit message looks different.

## Windows and macOS

- macOS: the machine is kept awake with `caffeinate` while a run is going.
- Windows: the run asks Windows to stay awake through PowerShell. If `claude` is installed as a `.cmd` file, Lunarcron starts it through `cmd.exe` and finds it on your PATH for you.
- Linux: `systemd-inhibit` is used when it is available.
- Paths work the same on all three. Worktrees default to a folder under your home directory.

## Playing fair

Lunarcron is built to stay inside how Claude Code is meant to be used.

- It only runs your own `claude` command, signed in the normal way. It never reads, copies or touches your credentials or login files.
- One task at a time. No parallel sessions.
- It waits for a usage limit to reset and never tries to get around one. After a limit, it waits for the stated reset and resumes, and gives up on the task after three hits. No hammering, no account switching.
- It stops when the queue is empty. It is not a 24/7 loop.
- You are responsible for following Anthropic's terms and usage policies for the plan you use. Read them, and check that an unattended run is fine for your account.
- Lunarcron is not affiliated with or endorsed by Anthropic.

## FAQ

**Does it need an API key?**
No. It runs your normal `claude` command with whatever login you already have.

**Will it touch my working tree?**
No. Work happens in separate worktrees on separate branches.

**What if I close the terminal?**
The run stops. Keep the terminal open, or run it inside `tmux` or `screen`. A task that was running goes back to pending.

**Can I stop a run?**
Press Ctrl+C. The current task returns to pending, a report is written, and the run exits.

**How do I clean up?**
`lunarcron clean` shows which worktrees of finished tasks it would remove. Add `--yes` to remove them, or pass a task id to clean just that one. Branches are kept.

**What does the cost number mean?**
It is an estimate from Claude Code's output, not a bill.

## License

MIT. See [LICENSE](LICENSE).
