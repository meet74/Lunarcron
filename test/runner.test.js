import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONFIG, addTask, loadQueue } from '../src/store.js';
import { runQueue } from '../src/runner.js';
import { makePaths, tmpDir } from './helpers.js';

const OK = {
  code: 0,
  stdout: JSON.stringify({ type: 'result', is_error: false, result: 'All done', session_id: 'sess1', total_cost_usd: 0.2, duration_ms: 1000, num_turns: 3 }),
  stderr: '',
};
const limitText = (extra = '') => ({
  code: 1,
  stdout: JSON.stringify({ type: 'result', is_error: true, result: `You've hit your limit · resets 3am (UTC) ${extra}`, session_id: 'sess1' }),
  stderr: '',
});

function setup({ responses, gitOverrides = {} } = {}) {
  const paths = makePaths();
  const config = { ...DEFAULT_CONFIG, keepAwake: false, resetBufferMinutes: 3 };
  let clock = new Date('2026-01-15T01:00:00Z').getTime();
  const sleeps = [];
  const calls = [];
  const logs = [];
  const queue = [...responses];
  const deps = {
    now: () => new Date(clock),
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    spawnClaude: async (opts) => {
      calls.push(opts);
      const r = queue.shift();
      return typeof r === 'function' ? r(opts) : r;
    },
    git: {
      currentBranch: async () => 'main',
      headCommit: async () => 'abc1234',
      ensureWorktree: async () => ({ reused: false }),
      commitAll: async () => ({ committed: true }),
      diffStat: async () => ' f.txt | 1 +',
      ...gitOverrides,
    },
    log: (m) => logs.push(m),
    awake: () => () => {},
    onSigint: () => () => {},
  };
  return { paths, config, deps, sleeps, calls, logs, clock: () => clock };
}

async function addOne(paths, extra = {}) {
  return addTask(paths, { prompt: 'do the thing', dir: tmpDir(), ...extra });
}

test('success path commits and marks done', async () => {
  const s = setup({ responses: [OK] });
  const t = await addOne(s.paths);
  const res = await runQueue({ paths: s.paths, config: s.config }, s.deps);
  const task = (await loadQueue(s.paths)).tasks[0];
  assert.equal(task.status, 'done');
  assert.equal(task.branch, `lunarcron/${t.id}`);
  assert.equal(task.baseBranch, 'main');
  assert.equal(task.summary, 'All done');
  assert.equal(task.numTurns, 3);
  assert.equal(task.diffStat, 'f.txt | 1 +'.padStart(12));
  assert.ok(res.reportPath);
  assert.equal(s.sleeps.length, 0);
  assert.equal(s.calls[0].input, 'do the thing');
  assert.ok(!s.calls[0].args.includes('do the thing'));
  assert.equal(s.calls[0].args[s.calls[0].args.indexOf('--permission-prompts') + 1], 'none');
});

test('error result marks the task failed and the run continues', async () => {
  const bad = { code: 1, stdout: JSON.stringify({ type: 'result', is_error: true, result: 'Boom' }), stderr: '' };
  const s = setup({ responses: [bad, OK] });
  await addOne(s.paths);
  await new Promise((r) => setTimeout(r, 5));
  await addOne(s.paths);
  await runQueue({ paths: s.paths, config: s.config }, s.deps);
  const tasks = (await loadQueue(s.paths)).tasks;
  assert.equal(tasks[0].status, 'failed');
  assert.equal(tasks[0].error, 'Boom');
  assert.equal(tasks[1].status, 'done');
});

test('limit then success waits until reset plus buffer and resumes the session', async () => {
  const s = setup({ responses: [limitText(), OK] });
  await addOne(s.paths);
  await runQueue({ paths: s.paths, config: s.config }, s.deps);
  const task = (await loadQueue(s.paths)).tasks[0];
  assert.equal(task.status, 'done');
  assert.equal(task.limitHits, 1);
  // now is 01:00Z, reset is 03:00Z, plus 3 minute buffer
  const total = s.sleeps.reduce((a, b) => a + b, 0);
  assert.equal(total, (2 * 60 + 3) * 60000);
  assert.ok(Math.max(...s.sleeps) <= 600000);
  assert.equal(s.calls.length, 2);
  const second = s.calls[1].args;
  assert.equal(second[second.indexOf('--resume') + 1], 'sess1');
});

test('limit without a reset time uses the fallback wait', async () => {
  const noTime = { code: 1, stdout: JSON.stringify({ is_error: true, result: 'Usage limit reached.' }), stderr: '' };
  const s = setup({ responses: [noTime, OK] });
  await addOne(s.paths);
  await runQueue({ paths: s.paths, config: s.config }, s.deps);
  assert.equal(s.sleeps.reduce((a, b) => a + b, 0), 60 * 60000);
  assert.equal(s.calls[1].args.includes('--resume'), false);
});

test('a limit too far away defers the task and stops the run', async () => {
  const weekly = {
    code: 1,
    stdout: JSON.stringify({ is_error: true, result: 'Weekly limit reached' }),
    stderr: 'usage limit reached|' + Math.floor(new Date('2026-01-19T00:00:00Z').getTime() / 1000),
  };
  const s = setup({ responses: [weekly, OK] });
  await addOne(s.paths);
  await new Promise((r) => setTimeout(r, 5));
  await addOne(s.paths);
  const res = await runQueue({ paths: s.paths, config: s.config }, s.deps);
  const tasks = (await loadQueue(s.paths)).tasks;
  assert.equal(tasks[0].status, 'deferred');
  assert.equal(tasks[1].status, 'pending');
  assert.match(res.stopReason, /^Stopped: usage limit resets .* too far away$/);
  assert.equal(s.sleeps.length, 0);
  assert.equal(s.calls.length, 1);
});

test('three limit hits defer the task and stop', async () => {
  const s = setup({ responses: [limitText(), limitText(), limitText(), OK] });
  s.config.maxLimitWaitHours = 48;
  await addOne(s.paths);
  const res = await runQueue({ paths: s.paths, config: s.config }, s.deps);
  const task = (await loadQueue(s.paths)).tasks[0];
  assert.equal(task.status, 'deferred');
  assert.equal(task.limitHits, 3);
  assert.equal(s.calls.length, 3);
  assert.match(res.stopReason, /Stopped/);
});

test('timeout commits partial work and marks the task failed', async () => {
  const msgs = [];
  const s = setup({
    responses: [{ code: null, stdout: '', stderr: '', timedOut: true }],
    gitOverrides: { commitAll: async (_wt, m) => (msgs.push(m), { committed: true }) },
  });
  const t = await addOne(s.paths, { timeoutMinutes: 7 });
  await runQueue({ paths: s.paths, config: s.config }, s.deps);
  const task = (await loadQueue(s.paths)).tasks[0];
  assert.equal(task.status, 'failed');
  assert.match(task.error, /^timed out after 7 min; partial work committed on lunarcron\//);
  assert.equal(task.diffStat, ' f.txt | 1 +');
  assert.equal(msgs[0], `lunarcron: ${t.title} (partial, timed out)`);
  assert.equal(s.calls[0].timeoutMs, 7 * 60000);
});

test('timeout with nothing to commit keeps the plain error', async () => {
  const s = setup({
    responses: [{ code: null, stdout: '', stderr: '', timedOut: true }],
    gitOverrides: { commitAll: async () => ({ committed: false }) },
  });
  await addOne(s.paths, { timeoutMinutes: 7 });
  await runQueue({ paths: s.paths, config: s.config }, s.deps);
  assert.equal((await loadQueue(s.paths)).tasks[0].error, 'timed out after 7 min');
});

test('a limit message inside a successful result is waited out', async () => {
  const epoch = Math.floor(new Date('2026-01-15T03:00:00Z').getTime() / 1000);
  const fake = {
    code: 0,
    stdout: JSON.stringify({ type: 'result', is_error: false, result: `Claude AI usage limit reached|${epoch}` }),
    stderr: '',
  };
  const s = setup({ responses: [fake, OK] });
  await addOne(s.paths);
  await runQueue({ paths: s.paths, config: s.config }, s.deps);
  const task = (await loadQueue(s.paths)).tasks[0];
  assert.equal(task.status, 'done');
  assert.equal(task.limitHits, 1);
  assert.equal(s.calls.length, 2);
  assert.equal(s.sleeps.reduce((a, b) => a + b, 0), (2 * 60 + 3) * 60000);
});

test('commit problems are recorded but the task stays done', async () => {
  const s = setup({ responses: [OK], gitOverrides: { commitAll: async () => ({ committed: false, error: 'hook failed' }) } });
  await addOne(s.paths);
  await runQueue({ paths: s.paths, config: s.config }, s.deps);
  const task = (await loadQueue(s.paths)).tasks[0];
  assert.equal(task.status, 'done');
  assert.match(task.error, /hook failed/);
});

test('dry run spawns nothing and changes nothing', async () => {
  const s = setup({ responses: [] });
  await addOne(s.paths);
  let worktrees = 0;
  s.deps.git.ensureWorktree = async () => {
    worktrees++;
  };
  const res = await runQueue({ paths: s.paths, config: s.config, dryRun: true }, s.deps);
  assert.equal(s.calls.length, 0);
  assert.equal(worktrees, 0);
  assert.equal(res.tasks.length, 1);
  assert.equal((await loadQueue(s.paths)).tasks[0].status, 'pending');
});

test('--at waits in ten minute chunks before starting', async () => {
  const s = setup({ responses: [OK] });
  await addOne(s.paths);
  const at = new Date(s.clock() + 25 * 60000);
  await runQueue({ paths: s.paths, config: s.config, at }, s.deps);
  assert.deepEqual(s.sleeps, [600000, 600000, 300000]);
  assert.equal((await loadQueue(s.paths)).tasks[0].status, 'done');
});

test('interrupt puts the running task back to pending', async () => {
  const s = setup({ responses: [] });
  let trigger;
  s.deps.onSigint = (h) => {
    trigger = h;
    return () => {};
  };
  s.deps.spawnClaude = async () => {
    trigger();
    return { code: null, stdout: '', stderr: '' };
  };
  await addOne(s.paths);
  const res = await runQueue({ paths: s.paths, config: s.config }, s.deps);
  assert.equal(res.interrupted, true);
  assert.equal((await loadQueue(s.paths)).tasks[0].status, 'pending');
  assert.ok(res.reportPath);
});

test('only runs the chosen task', async () => {
  const s = setup({ responses: [OK] });
  await addOne(s.paths);
  await new Promise((r) => setTimeout(r, 5));
  const b = await addOne(s.paths);
  await runQueue({ paths: s.paths, config: s.config, only: b.id }, s.deps);
  const tasks = (await loadQueue(s.paths)).tasks;
  assert.equal(tasks[0].status, 'pending');
  assert.equal(tasks[1].status, 'done');
});
