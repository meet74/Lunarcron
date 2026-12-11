import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  acquireLock,
  addTask,
  cancelTask,
  generateId,
  loadConfig,
  loadQueue,
  parseConfigValue,
  readLock,
  releaseLock,
  updateTask,
} from '../src/store.js';
import { makePaths } from './helpers.js';

test('empty queue loads, add persists, no temp files left', async () => {
  const paths = makePaths();
  assert.deepEqual(await loadQueue(paths), { version: 1, tasks: [] });
  const t = await addTask(paths, { prompt: 'Fix the bug\nin parser', dir: '/tmp/x' });
  assert.match(t.id, /^[0-9a-z]{6}$/);
  assert.equal(t.title, 'Fix the bug in parser');
  assert.equal(t.status, 'pending');
  const q = await loadQueue(paths);
  assert.equal(q.tasks.length, 1);
  assert.equal(q.tasks[0].id, t.id);
  assert.deepEqual(readdirSync(paths.home).filter((f) => f.endsWith('.tmp')), []);
});

test('title is capped at 60 chars unless given', async () => {
  const paths = makePaths();
  const long = await addTask(paths, { prompt: 'x'.repeat(100), dir: '/tmp/x' });
  assert.equal(long.title.length, 60);
  const named = await addTask(paths, { prompt: 'abc', title: 'Custom', dir: '/tmp/x' });
  assert.equal(named.title, 'Custom');
});

test('ids are unique', async () => {
  const taken = new Set();
  for (let i = 0; i < 500; i++) {
    const id = generateId(taken);
    assert.ok(!taken.has(id));
    taken.add(id);
  }
});

test('cancel only works for pending or deferred', async () => {
  const paths = makePaths();
  const a = await addTask(paths, { prompt: 'a', dir: '/tmp/x' });
  const b = await addTask(paths, { prompt: 'b', dir: '/tmp/x' });
  await updateTask(paths, b.id, { status: 'done' });
  assert.equal((await cancelTask(paths, a.id)).status, 'cancelled');
  await assert.rejects(() => cancelTask(paths, b.id), /only pending or deferred/);
  await assert.rejects(() => cancelTask(paths, 'nope00'), /no task/);
  await updateTask(paths, b.id, { status: 'deferred' });
  assert.equal((await cancelTask(paths, b.id)).status, 'cancelled');
});

test('config defaults, file overrides and env command', async () => {
  const paths = makePaths();
  const { writeConfigFile } = await import('../src/store.js');
  await writeConfigFile(paths, { model: 'opus' });
  const prev = process.env.LUNARCRON_CLAUDE_CMD;
  process.env.LUNARCRON_CLAUDE_CMD = '["node","x.js"]';
  try {
    const c = await loadConfig(paths);
    assert.equal(c.model, 'opus');
    assert.equal(c.permissionMode, 'acceptEdits');
    assert.deepEqual(c.claudeCommand, ['node', 'x.js']);
    process.env.LUNARCRON_CLAUDE_CMD = 'nope';
    await assert.rejects(() => loadConfig(paths), /JSON array/);
  } finally {
    if (prev === undefined) delete process.env.LUNARCRON_CLAUDE_CMD;
    else process.env.LUNARCRON_CLAUDE_CMD = prev;
  }
  assert.equal(parseConfigValue('45'), 45);
  assert.equal(parseConfigValue('false'), false);
  assert.equal(parseConfigValue('sonnet'), 'sonnet');
});

test('lock: refuses a live owner, replaces a stale one', async () => {
  const paths = makePaths();
  await acquireLock(paths);
  assert.equal((await readLock(paths)).alive, true);
  // same pid is treated as ours, so simulate another live process with the parent pid
  const { writeFile } = await import('node:fs/promises');
  await writeFile(paths.lock, JSON.stringify({ pid: process.ppid, startedAt: 'x' }));
  await assert.rejects(() => acquireLock(paths), /another lunarcron run/);
  await writeFile(paths.lock, JSON.stringify({ pid: 2 ** 22 + 12345, startedAt: 'x' }));
  await acquireLock(paths);
  assert.equal((await readLock(paths)).pid, process.pid);
  await releaseLock(paths);
  assert.equal(existsSync(paths.lock), false);
});
