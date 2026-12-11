import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { buildArgs, parseResult, spawnClaude } from './claude.js';
import * as realGit from './git.js';
import { detectLimit } from './limits.js';
import { loadQueue, updateTask } from './store.js';
import { startAwake } from './awake.js';
import { saveReport } from './report.js';
import { formatDuration, formatLocal } from './time.js';

export const UNATTENDED_PROMPT =
  'You are running unattended as a queued overnight task. Nobody will answer questions or approve anything. ' +
  'Do not ask questions: make reasonable assumptions and state them. Stay inside the current directory. ' +
  "Run the project's tests if they exist. Finish with a short summary: what you changed, assumptions you made, and anything left to do.";

const STRONG_LIMIT = [/usage limit reached\|\d{10,13}/i, /(hit your limit|usage limit reached|limit will reset)/i];

function isLimitText(text) {
  return typeof text === 'string' && text.length < 400 && STRONG_LIMIT.some((re) => re.test(text));
}

const MAX_LIMIT_HITS = 3;
const COUNTDOWN_MS = 10 * 60 * 1000;

export function worktreePath(config, paths, task) {
  const root = config.worktreeRoot || paths.worktrees;
  return path.join(root, `${path.basename(task.dir)}-${task.id}`);
}

function taskArgs(config, task, resume) {
  return buildArgs({
    model: task.model || config.model,
    permissionMode: config.permissionMode,
    allowedTools: [...config.allowedTools, ...(task.allowedTools || [])],
    systemPrompt: UNATTENDED_PROMPT,
    resume,
  });
}

function pickable(task, only) {
  if (only) return task.id === only;
  return task.status === 'pending' || task.status === 'deferred';
}

export async function runQueue(options, deps = {}) {
  const { paths, config, only = null, dryRun = false, at = null } = options;
  const d = {
    now: () => new Date(),
    sleep: (ms, signal) => delay(ms, undefined, { signal }).catch(() => {}),
    spawnClaude,
    git: realGit,
    log: (m) => console.log(m),
    awake: startAwake,
    onSigint: (h) => {
      process.on('SIGINT', h);
      return () => process.off('SIGINT', h);
    },
    saveReport,
    ...deps,
  };

  const next = async (seen) => {
    const q = await loadQueue(paths);
    return q.tasks
      .filter((t) => !seen.has(t.id) && pickable(t, only))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  };

  if (dryRun) {
    const seen = new Set();
    const planned = [];
    for (let t = await next(seen); t; t = await next(seen)) {
      seen.add(t.id);
      planned.push(t);
      d.log(`Would run ${t.id}: ${t.title}`);
      d.log(`  repo:     ${t.dir}`);
      d.log(`  worktree: ${worktreePath(config, paths, t)}`);
      d.log(`  command:  ${[...config.claudeCommand, ...taskArgs(config, t, null)].join(' ')}`);
    }
    if (!planned.length) d.log('Nothing to run.');
    return { dryRun: true, tasks: planned, interrupted: false };
  }

  const runInfo = { startedAt: d.now(), endedAt: null, stopReason: 'Queue finished' };
  const abort = new AbortController();
  let interrupted = false;
  let child = null;
  const offSigint = d.onSigint(() => {
    if (interrupted) return;
    interrupted = true;
    d.log('Interrupted. Stopping the current task.');
    if (child) child.kill('SIGINT');
    abort.abort();
  });
  const stopAwake = config.keepAwake ? d.awake() : () => {};

  // Waits until `target` (ms epoch), logging every 10 minutes. False if interrupted.
  const waitUntil = async (target, label) => {
    for (;;) {
      if (interrupted) return false;
      const left = target - d.now().getTime();
      if (left <= 0) return true;
      await d.sleep(Math.min(left, COUNTDOWN_MS), abort.signal);
      const after = target - d.now().getTime();
      if (after > 0 && !interrupted) d.log(`${label}: ${formatDuration(after)} left`);
    }
  };

  const processed = [];
  let stop = false;

  const runTask = async (task) => {
    const startedAtMs = d.now().getTime();
    await updateTask(paths, task.id, {
      status: 'running',
      startedAt: d.now().toISOString(),
      finishedAt: null,
      error: null,
    });
    d.log(`Starting ${task.id}: ${task.title}`);

    const branch = `lunarcron/${task.id}`;
    const wt = worktreePath(config, paths, task);
    const baseBranch = task.baseBranch || (await d.git.currentBranch(task.dir));
    const baseCommit = task.baseCommit || (await d.git.headCommit(task.dir));
    await d.git.ensureWorktree({ root: task.dir, path: wt, branch, base: baseCommit });
    await updateTask(paths, task.id, {
      branch,
      worktree: wt,
      baseBranch: baseBranch || baseCommit,
      baseCommit,
    });

    let sessionId = task.sessionId || null;
    let hits = 0;
    const timeoutMin = task.timeoutMinutes || config.taskTimeoutMinutes;

    for (;;) {
      const resume = sessionId;
      const res = await d.spawnClaude({
        command: config.claudeCommand,
        args: taskArgs(config, task, resume),
        cwd: wt,
        input: resume ? 'Continue the task from where you left off.' : task.prompt,
        timeoutMs: timeoutMin * 60 * 1000,
        onChild: (c) => {
          child = c;
        },
      });
      child = null;

      if (interrupted) {
        await updateTask(paths, task.id, { status: 'pending', startedAt: null, sessionId });
        return;
      }
      if (res.error) {
        await fail(task, `could not start claude: ${res.error}`, startedAtMs);
        return;
      }
      if (res.timedOut) {
        const partial = await d.git.commitAll(wt, `lunarcron: ${task.title} (partial, timed out)`);
        const diffStat = await d.git.diffStat(wt, baseCommit);
        const note = partial.committed ? `; partial work committed on ${branch}` : '';
        await fail(task, `timed out after ${timeoutMin} min${note}`, startedAtMs, null, sessionId, { diffStat });
        return;
      }

      const parsed = parseResult(res.stdout);
      if (parsed && parsed.session_id) sessionId = parsed.session_id;
      let failed = !parsed || parsed.is_error === true || res.code !== 0;

      if (!failed && isLimitText(parsed.result)) failed = true;

      if (failed) {
        const text = [parsed && typeof parsed.result === 'string' ? parsed.result : '', res.stdout, res.stderr].join('\n');
        const limit = detectLimit(text, d.now(), config.limitPatterns);
        if (limit) {
          hits++;
          await updateTask(paths, task.id, { limitHits: (task.limitHits || 0) + hits, sessionId });
          const nowMs = d.now().getTime();
          const bufferMs = config.resetBufferMinutes * 60000;
          const waitMs = limit.resetAt
            ? Math.max(0, limit.resetAt.getTime() - nowMs) + bufferMs
            : config.fallbackWaitMinutes * 60000;
          const resetLabel = formatLocal(new Date(nowMs + waitMs));
          if (waitMs > config.maxLimitWaitHours * 3600000) {
            await defer(task);
            runInfo.stopReason = `Stopped: usage limit resets ${resetLabel}, too far away`;
            stop = true;
            return;
          }
          if (hits >= MAX_LIMIT_HITS) {
            await defer(task);
            runInfo.stopReason = `Stopped: usage limit hit ${hits} times on one task`;
            stop = true;
            return;
          }
          d.log(`Usage limit reached. Waiting until ${resetLabel}`);
          if (!(await waitUntil(nowMs + waitMs, 'Waiting for usage limit reset'))) {
            await updateTask(paths, task.id, { status: 'pending', startedAt: null, sessionId });
            return;
          }
          continue;
        }
        const detail = (parsed && typeof parsed.result === 'string' && parsed.result) || res.stderr || res.stdout || '';
        await fail(task, detail.trim().slice(-2000) || `claude exited with code ${res.code}`, startedAtMs, parsed, sessionId);
        return;
      }

      const commit = await d.git.commitAll(wt, `lunarcron: ${task.title}`);
      const diffStat = await d.git.diffStat(wt, baseCommit);
      await updateTask(paths, task.id, {
        status: 'done',
        finishedAt: d.now().toISOString(),
        sessionId,
        costUsd: parsed.total_cost_usd ?? null,
        durationMs: parsed.duration_ms ?? d.now().getTime() - startedAtMs,
        numTurns: parsed.num_turns ?? null,
        summary: typeof parsed.result === 'string' ? parsed.result.slice(0, 4000) : null,
        error: commit.error ? `commit failed: ${commit.error}` : null,
        diffStat,
      });
      d.log(`Finished ${task.id}${commit.committed ? '' : ' (nothing to commit)'}`);
      return;
    }
  };

  async function fail(task, error, startedAtMs, parsed = null, sessionId = null, extra = {}) {
    await updateTask(paths, task.id, {
      status: 'failed',
      finishedAt: d.now().toISOString(),
      error,
      sessionId: sessionId ?? task.sessionId ?? null,
      costUsd: parsed?.total_cost_usd ?? null,
      durationMs: parsed?.duration_ms ?? d.now().getTime() - startedAtMs,
      numTurns: parsed?.num_turns ?? null,
      ...extra,
    });
    d.log(`Failed ${task.id}: ${error.split('\n')[0]}`);
  }

  async function defer(task) {
    await updateTask(paths, task.id, { status: 'deferred', startedAt: null });
    d.log(`Deferred ${task.id}; it stays in the queue.`);
  }

  try {
    if (at) {
      d.log(`Waiting until ${formatLocal(at)} to start`);
      await waitUntil(at.getTime(), 'Waiting to start');
    }
    const seen = new Set();
    while (!interrupted && !stop) {
      const task = await next(seen);
      if (!task) break;
      seen.add(task.id);
      processed.push(task.id);
      try {
        await runTask(task);
      } catch (err) {
        await updateTask(paths, task.id, {
          status: 'failed',
          finishedAt: d.now().toISOString(),
          error: err.message,
        });
        d.log(`Failed ${task.id}: ${err.message}`);
      }
    }
  } finally {
    offSigint();
    stopAwake();
  }

  if (interrupted) runInfo.stopReason = 'Interrupted by user';
  runInfo.endedAt = d.now();
  let reportPath = null;
  if (processed.length) {
    const q = await loadQueue(paths);
    const tasks = processed.map((id) => q.tasks.find((t) => t.id === id)).filter(Boolean);
    reportPath = await d.saveReport(paths, tasks, runInfo);
    d.log(`Report: ${reportPath}`);
  } else {
    d.log('Nothing to run.');
  }
  return { dryRun: false, interrupted, stopReason: runInfo.stopReason, reportPath, processed };
}
