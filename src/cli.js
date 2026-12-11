import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawnClaude } from './claude.js';
import * as git from './git.js';
import { getPaths } from './paths.js';
import { runQueue } from './runner.js';
import {
  acquireLock,
  addTask,
  cancelTask,
  loadConfig,
  loadQueue,
  parseConfigValue,
  readConfigFile,
  readLock,
  releaseLock,
  writeConfigFile,
} from './store.js';
import { nextOccurrence, parseClock } from './time.js';

const HELP = `Lunarcron - queue Claude Code tasks and run them after your usage window resets

Usage:
  lunarcron add <prompt...> [--dir <path>] [--title <t>] [--model <m>] [--timeout <min>] [--allow <tool>]...
  lunarcron add - [options]           read the prompt from stdin
  lunarcron add --file <path> [options]
  lunarcron list [--all]
  lunarcron remove <id>
  lunarcron run [--at <time>] [--now] [--dry-run] [--only <id>]
  lunarcron report [--date YYYY-MM-DD] [--path]
  lunarcron status
  lunarcron clean [<id>] [--yes]
  lunarcron config [get <key> | set <key> <value> | path]
  lunarcron doctor
  lunarcron --version | help

Times for --at: 3:10, 03:10, 15:30, 3am, 3:10am.
Exit codes: 0 ok, 1 error, 2 usage error.
`;

class UsageError extends Error {}

const out = (s = '') => process.stdout.write(s + '\n');
const err = (s = '') => process.stderr.write(s + '\n');

function parse(args, options = {}) {
  try {
    return parseArgs({ args, options, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError(e.message);
  }
}

function version() {
  const file = new URL('../package.json', import.meta.url);
  return JSON.parse(readFileSync(file, 'utf8')).version;
}

async function readStdin() {
  let data = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

function table(rows) {
  if (!rows.length) return '';
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => r.map((c, i) => String(c).padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}

async function cmdAdd(args) {
  const { values, positionals } = parse(args, {
    dir: { type: 'string' },
    title: { type: 'string' },
    model: { type: 'string' },
    timeout: { type: 'string' },
    allow: { type: 'string', multiple: true },
    file: { type: 'string' },
  });
  let prompt;
  if (values.file) prompt = await readFile(values.file, 'utf8');
  else if (positionals.length === 1 && positionals[0] === '-') prompt = await readStdin();
  else prompt = positionals.join(' ');
  prompt = prompt.trim();
  if (!prompt) throw new UsageError('add needs a prompt (as arguments, --file, or "-" for stdin)');

  let timeoutMinutes = null;
  if (values.timeout !== undefined) {
    timeoutMinutes = Number(values.timeout);
    if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) throw new UsageError('--timeout must be a positive number of minutes');
  }

  const dir = path.resolve(values.dir ?? process.cwd());
  if (!existsSync(dir)) throw new Error(`directory not found: ${dir}`);
  if (!(await git.isGitRepo(dir))) {
    throw new Error(`${dir} is not inside a git repository. Lunarcron runs each task on its own branch, so run "git init" first.`);
  }
  const root = await git.repoRoot(dir);
  const task = await addTask(getPaths(), {
    prompt,
    dir: root,
    title: values.title,
    model: values.model,
    timeoutMinutes,
    allowedTools: values.allow ?? [],
  });
  out(task.id);
  return 0;
}

async function cmdList(args) {
  const { values } = parse(args, { all: { type: 'boolean' } });
  const q = await loadQueue(getPaths());
  const tasks = q.tasks.filter((t) => values.all || t.status === 'pending' || t.status === 'running');
  if (!tasks.length) {
    out(values.all ? 'No tasks.' : 'No pending tasks.');
    return 0;
  }
  out(table([['ID', 'STATUS', 'TITLE', 'REPO'], ...tasks.map((t) => [t.id, t.status, t.title, path.basename(t.dir)])]));
  return 0;
}

async function cmdRemove(args) {
  const { positionals } = parse(args);
  if (positionals.length !== 1) throw new UsageError('remove needs exactly one task id');
  await cancelTask(getPaths(), positionals[0]);
  out(`Cancelled ${positionals[0]}`);
  return 0;
}

async function cmdRun(args) {
  const { values } = parse(args, {
    at: { type: 'string' },
    now: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    only: { type: 'string' },
  });
  let at = null;
  if (values.at && !values.now) {
    const clock = parseClock(values.at);
    if (!clock) throw new UsageError(`cannot read time "${values.at}"; try 3:10, 15:30 or 3am`);
    at = nextOccurrence(clock, new Date());
  }
  const paths = getPaths();
  const config = await loadConfig(paths);

  if (values.only) {
    const q = await loadQueue(paths);
    const t = q.tasks.find((x) => x.id === values.only);
    if (!t) throw new Error(`no task with id ${values.only}`);
    if (t.status !== 'pending' && t.status !== 'deferred') throw new Error(`task ${t.id} is ${t.status}, not pending or deferred`);
  }

  if (values['dry-run']) {
    await runQueue({ paths, config, only: values.only, dryRun: true });
    return 0;
  }

  await acquireLock(paths);
  try {
    const res = await runQueue({ paths, config, only: values.only, at });
    return res.interrupted ? 130 : 0;
  } finally {
    await releaseLock(paths);
  }
}

async function latestReport(paths, date) {
  let files = [];
  try {
    files = (await readdir(paths.reports)).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort();
  } catch {
    // no reports yet
  }
  if (date) return files.includes(`${date}.md`) ? path.join(paths.reports, `${date}.md`) : null;
  return files.length ? path.join(paths.reports, files[files.length - 1]) : null;
}

async function cmdReport(args) {
  const { values } = parse(args, { date: { type: 'string' }, path: { type: 'boolean' } });
  if (values.date && !/^\d{4}-\d{2}-\d{2}$/.test(values.date)) throw new UsageError('--date must look like 2026-01-31');
  const file = await latestReport(getPaths(), values.date);
  if (!file) throw new Error(values.date ? `no report for ${values.date}` : 'no reports yet');
  if (values.path) out(file);
  else process.stdout.write(await readFile(file, 'utf8'));
  return 0;
}

async function cmdStatus(args) {
  parse(args);
  const paths = getPaths();
  const lock = await readLock(paths);
  out(lock && lock.alive ? `Runner: active (pid ${lock.pid}, since ${lock.startedAt})` : 'Runner: not running');
  const q = await loadQueue(paths);
  const counts = {};
  for (const t of q.tasks) counts[t.status] = (counts[t.status] || 0) + 1;
  const summary = Object.entries(counts).map(([s, n]) => `${n} ${s}`).join(', ');
  out(`Tasks: ${summary || 'none'}`);
  const nextTask = q.tasks
    .filter((t) => t.status === 'pending' || t.status === 'deferred')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  out(nextTask ? `Next: ${nextTask.id} ${nextTask.title}` : 'Next: nothing queued');
  out(`Last report: ${(await latestReport(paths)) ?? 'none'}`);
  return 0;
}

async function cmdClean(args) {
  const { values, positionals } = parse(args, { yes: { type: 'boolean' } });
  if (positionals.length > 1) throw new UsageError('clean takes at most one task id');
  const paths = getPaths();
  const q = await loadQueue(paths);
  const done = new Set(['done', 'failed', 'cancelled']);
  const targets = q.tasks.filter(
    (t) => done.has(t.status) && t.worktree && existsSync(t.worktree) && (!positionals[0] || t.id === positionals[0]),
  );
  if (positionals[0] && !q.tasks.some((t) => t.id === positionals[0])) throw new Error(`no task with id ${positionals[0]}`);
  if (!targets.length) {
    out('Nothing to clean.');
    return 0;
  }
  for (const t of targets) {
    if (!values.yes) {
      out(`Would remove ${t.worktree}`);
      continue;
    }
    await git.removeWorktree(t.dir, t.worktree);
    out(`Removed ${t.worktree}`);
  }
  if (!values.yes) out('Run again with --yes to remove them. Branches are kept.');
  return 0;
}

async function cmdConfig(args) {
  const { positionals } = parse(args);
  const paths = getPaths();
  const [sub, key, ...rest] = positionals;
  if (!sub) {
    out(JSON.stringify(await loadConfig(paths), null, 2));
  } else if (sub === 'path') {
    out(paths.config);
  } else if (sub === 'get') {
    if (!key) throw new UsageError('config get needs a key');
    const v = (await loadConfig(paths))[key];
    out(typeof v === 'string' ? v : JSON.stringify(v ?? null));
  } else if (sub === 'set') {
    if (!key || rest.length === 0) throw new UsageError('config set needs a key and a value');
    const file = await readConfigFile(paths);
    file[key] = parseConfigValue(rest.join(' '));
    await writeConfigFile(paths, file);
    out(`${key} = ${JSON.stringify(file[key])}`);
  } else {
    throw new UsageError(`unknown config command "${sub}"`);
  }
  return 0;
}

async function cmdDoctor(args) {
  parse(args);
  const paths = getPaths();
  let failed = false;
  const line = (ok, msg) => {
    if (!ok) failed = true;
    out(`${ok ? 'ok  ' : 'fail'} ${msg}`);
  };

  const major = Number(process.versions.node.split('.')[0]);
  line(major >= 18, `node ${process.versions.node} (needs 18 or newer)`);

  const g = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true });
  line(g.status === 0, g.status === 0 ? g.stdout.trim() : 'git not found on PATH');

  let config;
  try {
    config = await loadConfig(paths);
  } catch (e) {
    line(false, `config: ${e.message}`);
  }
  if (config) {
    const res = await spawnClaude({ command: config.claudeCommand, args: ['--version'], cwd: process.cwd(), input: '', timeoutMs: 20000 });
    const ok = !res.error && res.code === 0;
    line(ok, ok ? `claude: ${res.stdout.trim()} (${config.claudeCommand.join(' ')})` : `claude command "${config.claudeCommand.join(' ')}" did not run${res.error ? `: ${res.error}` : ''}`);
  }

  try {
    await mkdir(paths.home, { recursive: true });
    accessSync(paths.home, constants.W_OK);
    line(true, `home ${paths.home} is writable`);
  } catch (e) {
    line(false, `home ${paths.home} is not writable: ${e.message}`);
  }
  return failed ? 1 : 0;
}

export async function main(argv) {
  try {
    const [cmd, ...rest] = argv;
    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
      out(HELP);
      return 0;
    }
    if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
      out(version());
      return 0;
    }
    const commands = {
      add: cmdAdd,
      list: cmdList,
      remove: cmdRemove,
      run: cmdRun,
      report: cmdReport,
      status: cmdStatus,
      clean: cmdClean,
      config: cmdConfig,
      doctor: cmdDoctor,
    };
    const fn = commands[cmd];
    if (!fn) throw new UsageError(`unknown command "${cmd}"`);
    return await fn(rest);
  } catch (e) {
    err(`lunarcron: ${e.message}`);
    if (e instanceof UsageError) {
      err('Run "lunarcron help" for usage.');
      return 2;
    }
    return 1;
  }
}
