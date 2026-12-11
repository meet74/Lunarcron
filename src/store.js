import { randomInt } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { getPaths } from './paths.js';

export const DEFAULT_CONFIG = {
  claudeCommand: ['claude'],
  model: 'sonnet',
  permissionMode: 'acceptEdits',
  allowedTools: [
    'Read',
    'Edit',
    'Write',
    'Glob',
    'Grep',
    'Bash(git status)',
    'Bash(git diff:*)',
    'Bash(git log:*)',
    'Bash(npm test:*)',
    'Bash(npm run:*)',
    'Bash(pnpm test:*)',
    'Bash(yarn test:*)',
    'Bash(pytest:*)',
    'Bash(python -m pytest:*)',
  ],
  taskTimeoutMinutes: 45,
  fallbackWaitMinutes: 60,
  maxLimitWaitHours: 12,
  resetBufferMinutes: 3,
  keepAwake: true,
  worktreeRoot: null,
};

export async function writeJsonAtomic(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  try {
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    if (err instanceof SyntaxError) throw new Error(`${file} is not valid JSON: ${err.message}`);
    throw err;
  }
}

export function generateId(taken = new Set()) {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz';
  for (;;) {
    let id = '';
    for (let i = 0; i < 6; i++) id += chars[randomInt(36)];
    if (!taken.has(id)) return id;
  }
}

export async function loadQueue(paths = getPaths()) {
  const q = await readJson(paths.queue, null);
  if (!q || !Array.isArray(q.tasks)) return { version: 1, tasks: [] };
  return q;
}

export async function saveQueue(paths, queue) {
  await writeJsonAtomic(paths.queue, queue);
}

export async function addTask(paths, fields) {
  const queue = await loadQueue(paths);
  const id = generateId(new Set(queue.tasks.map((t) => t.id)));
  const prompt = fields.prompt;
  const title = fields.title || prompt.replace(/\s+/g, ' ').trim().slice(0, 60);
  const task = {
    id,
    title,
    prompt,
    dir: fields.dir,
    model: fields.model ?? null,
    timeoutMinutes: fields.timeoutMinutes ?? null,
    allowedTools: fields.allowedTools ?? [],
    status: 'pending',
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    branch: null,
    worktree: null,
    baseBranch: null,
    baseCommit: null,
    sessionId: null,
    costUsd: null,
    durationMs: null,
    numTurns: null,
    summary: null,
    error: null,
    diffStat: null,
    limitHits: 0,
  };
  queue.tasks.push(task);
  await saveQueue(paths, queue);
  return task;
}

export async function updateTask(paths, id, patch) {
  const queue = await loadQueue(paths);
  const task = queue.tasks.find((t) => t.id === id);
  if (!task) throw new Error(`no task with id ${id}`);
  Object.assign(task, patch);
  await saveQueue(paths, queue);
  return task;
}

export async function cancelTask(paths, id) {
  const queue = await loadQueue(paths);
  const task = queue.tasks.find((t) => t.id === id);
  if (!task) throw new Error(`no task with id ${id}`);
  if (task.status !== 'pending' && task.status !== 'deferred') {
    throw new Error(`task ${id} is ${task.status}; only pending or deferred tasks can be removed`);
  }
  task.status = 'cancelled';
  task.finishedAt = new Date().toISOString();
  await saveQueue(paths, queue);
  return task;
}

export async function readConfigFile(paths = getPaths()) {
  return readJson(paths.config, {});
}

export async function writeConfigFile(paths, data) {
  await writeJsonAtomic(paths.config, data);
}

export async function loadConfig(paths = getPaths()) {
  const file = await readConfigFile(paths);
  const config = { ...DEFAULT_CONFIG, ...file };
  const env = process.env.LUNARCRON_CLAUDE_CMD;
  if (env) {
    let parsed;
    try {
      parsed = JSON.parse(env);
    } catch {
      throw new Error('LUNARCRON_CLAUDE_CMD must be a JSON array of strings');
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((s) => typeof s === 'string')) {
      throw new Error('LUNARCRON_CLAUDE_CMD must be a JSON array of strings');
    }
    config.claudeCommand = parsed;
  }
  return config;
}

export function parseConfigValue(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

export async function readLock(paths = getPaths()) {
  const lock = await readJson(paths.lock, null).catch(() => null);
  if (!lock) return null;
  return { ...lock, alive: pidAlive(lock.pid) };
}

export async function acquireLock(paths) {
  await mkdir(paths.home, { recursive: true });
  const body = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(paths.lock, body, { flag: 'wx' });
      return;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const existing = await readLock(paths);
      if (existing && existing.alive && existing.pid !== process.pid) {
        throw new Error(`another lunarcron run is active (pid ${existing.pid}, since ${existing.startedAt})`);
      }
      await rm(paths.lock, { force: true });
    }
  }
  throw new Error('could not acquire run.lock');
}

export async function releaseLock(paths) {
  const lock = await readJson(paths.lock, null).catch(() => null);
  if (lock && lock.pid === process.pid) await rm(paths.lock, { force: true });
}
