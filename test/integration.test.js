import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitIn, makeRepo, tmpDir } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'lunarcron.js');
const fake = path.join(root, 'test', 'fixtures', 'fake-claude.js');

function env(extra = {}) {
  const home = tmpDir('lunarcron-home-');
  return {
    home,
    vars: {
      ...process.env,
      LUNARCRON_HOME: home,
      LUNARCRON_CLAUDE_CMD: JSON.stringify([process.execPath, fake]),
      ...extra,
    },
  };
}

function cli(vars, args, opts = {}) {
  return spawnSync(process.execPath, [bin, ...args], { env: vars, encoding: 'utf8', timeout: 60000, ...opts });
}

function prepare(extra) {
  const e = env(extra);
  const repo = makeRepo();
  assert.equal(cli(e.vars, ['config', 'set', 'keepAwake', 'false']).status, 0);
  assert.equal(cli(e.vars, ['config', 'set', 'resetBufferMinutes', '0']).status, 0);
  return { ...e, repo };
}

test('add, list, run --now, report on a real repo', () => {
  const { vars, repo } = prepare({ FAKE_CLAUDE_MODE: 'success' });
  const add = cli(vars, ['add', 'Write', 'the', 'output', 'file', '--dir', repo]);
  assert.equal(add.status, 0, add.stderr);
  const id = add.stdout.trim();
  assert.match(id, /^[0-9a-z]{6}$/);

  const list = cli(vars, ['list']);
  assert.match(list.stdout, new RegExp(id));
  assert.match(list.stdout, /pending/);

  const run = cli(vars, ['run', '--now']);
  assert.equal(run.status, 0, run.stderr + run.stdout);

  assert.match(gitIn(repo, 'branch', '--list', `lunarcron/${id}`), new RegExp(`lunarcron/${id}`));
  const files = gitIn(repo, 'show', '--name-only', '--format=%s', `lunarcron/${id}`);
  assert.match(files, /lunarcron: Write the output file/);
  assert.match(files, /lunarcron-output\.txt/);
  assert.equal(existsSync(path.join(repo, 'lunarcron-output.txt')), false);

  const reportPath = cli(vars, ['report', '--path']).stdout.trim();
  assert.ok(existsSync(reportPath));
  const report = cli(vars, ['report']).stdout;
  assert.match(report, /### done · Write the output file/);
  assert.match(report, new RegExp(`git merge lunarcron/${id}`));

  const status = cli(vars, ['status']);
  assert.match(status.stdout, /1 done/);

  const dry = cli(vars, ['clean']);
  assert.match(dry.stdout, /Would remove/);
  const clean = cli(vars, ['clean', '--yes']);
  assert.match(clean.stdout, /Removed/);
  assert.match(gitIn(repo, 'branch', '--list', `lunarcron/${id}`), new RegExp(id));
});

test('prompt from stdin, and the prompt never appears in the arguments', () => {
  const log = path.join(tmpDir(), 'calls.jsonl');
  const { vars, repo } = prepare({ FAKE_CLAUDE_MODE: 'success', FAKE_CLAUDE_LOG: log });
  const add = cli(vars, ['add', '-', '--dir', repo, '--title', 'From stdin'], { input: 'secret prompt text\nsecond line\n' });
  assert.equal(add.status, 0, add.stderr);
  const run = cli(vars, ['run', '--now']);
  assert.equal(run.status, 0, run.stderr);
  const call = JSON.parse(readFileSync(log, 'utf8').trim().split('\n')[0]);
  assert.match(call.input, /secret prompt text\nsecond line/);
  assert.equal(call.args.join(' ').includes('secret prompt text'), false);
  assert.equal(path.basename(call.cwd).startsWith(path.basename(repo)), true);
});

test('usage limit with an epoch reset waits briefly, resumes and finishes', () => {
  const state = path.join(tmpDir(), 'state');
  const log = path.join(tmpDir(), 'calls.jsonl');
  const { vars, repo } = prepare({ FAKE_CLAUDE_MODE: 'limit-epoch', FAKE_CLAUDE_STATE: state, FAKE_CLAUDE_LOG: log });
  const id = cli(vars, ['add', 'Do work', '--dir', repo]).stdout.trim();
  const run = cli(vars, ['run', '--now']);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.match(run.stdout, /Usage limit reached\. Waiting until/);
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(calls.length, 2);
  assert.ok(calls[1].args.includes('--resume'));
  assert.match(cli(vars, ['list', '--all']).stdout, /done/);
  assert.match(gitIn(repo, 'branch', '--list', `lunarcron/${id}`), new RegExp(id));
});

test('error result marks the task failed', () => {
  const { vars, repo } = prepare({ FAKE_CLAUDE_MODE: 'error' });
  cli(vars, ['add', 'Break', '--dir', repo]);
  const run = cli(vars, ['run', '--now']);
  assert.equal(run.status, 0);
  assert.match(cli(vars, ['report']).stdout, /### failed/);
  assert.match(cli(vars, ['report']).stdout, /Something broke/);
});

test('add refuses a directory that is not a git repo', () => {
  const { vars } = prepare();
  const res = cli(vars, ['add', 'x', '--dir', tmpDir()]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /not inside a git repository/);
});

test('remove cancels a pending task and doctor passes with the fake', () => {
  const { vars, repo } = prepare();
  const id = cli(vars, ['add', 'later', '--dir', repo]).stdout.trim();
  assert.equal(cli(vars, ['remove', id]).status, 0);
  assert.match(cli(vars, ['list', '--all']).stdout, /cancelled/);
  assert.equal(cli(vars, ['remove', id]).status, 1);
  const doctor = cli(vars, ['doctor']);
  assert.equal(doctor.status, 0, doctor.stdout);
  assert.match(doctor.stdout, /ok\s+claude/);
});

test('run --dry-run touches nothing', () => {
  const { vars, repo, home } = prepare();
  cli(vars, ['add', 'later', '--dir', repo]);
  const res = cli(vars, ['run', '--dry-run']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /Would run/);
  assert.equal(existsSync(path.join(home, 'worktrees')), false);
});
