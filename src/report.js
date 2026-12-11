import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { formatDuration, localDate, localHM } from './time.js';

const STATUSES = ['done', 'failed', 'deferred', 'pending', 'cancelled', 'running'];

function taskSection(t) {
  const lines = [];
  lines.push(`### ${t.status} · ${t.title} (\`${t.id}\`)`, '');
  lines.push(`- Repo: ${t.dir}`);
  if (t.branch) lines.push(`- Branch: \`${t.branch}\``);
  if (t.worktree) lines.push(`- Worktree: ${t.worktree}`);
  if (t.durationMs != null) lines.push(`- Duration: ${formatDuration(t.durationMs)}`);
  if (t.numTurns != null) lines.push(`- Turns: ${t.numTurns}`);
  if (t.costUsd != null) lines.push(`- Estimated cost: about $${Number(t.costUsd).toFixed(2)} (an estimate, not a bill)`);
  if (t.limitHits) lines.push(`- Usage limit hits: ${t.limitHits}`);
  lines.push('');
  if (t.diffStat) lines.push('```', t.diffStat, '```', '');
  if (t.error) lines.push(`Error: ${t.error}`, '');
  if (t.status === 'deferred') lines.push('It stays in the queue and will run next time.', '');
  if (t.summary) {
    lines.push(...t.summary.split('\n').map((l) => `> ${l}`), '');
  }
  if (t.status === 'done' && t.worktree) {
    const base = t.baseBranch || t.baseCommit;
    lines.push(
      '```',
      `cd ${t.worktree}`,
      `git diff ${base}...lunarcron/${t.id}`,
      `git switch ${base} && git merge lunarcron/${t.id}`,
      '```',
      '',
    );
  }
  return lines.join('\n');
}

export function buildReport(tasks, runInfo) {
  const start = runInfo.startedAt;
  const end = runInfo.endedAt;
  const lines = [];
  if (runInfo.runLabel) {
    lines.push(`## ${runInfo.runLabel}`, '');
  } else {
    lines.push(`# Lunarcron morning report — ${localDate(end)}`, '');
  }
  lines.push(`- Started: ${localDate(start)} ${localHM(start)}`);
  lines.push(`- Ended: ${localDate(end)} ${localHM(end)}`);
  lines.push(`- Stop reason: ${runInfo.stopReason}`);
  const counts = STATUSES.map((s) => [s, tasks.filter((t) => t.status === s).length]).filter(([, n]) => n > 0);
  lines.push(`- Tasks: ${tasks.length}${counts.length ? ` (${counts.map(([s, n]) => `${n} ${s}`).join(', ')})` : ''}`);
  lines.push('');
  for (const t of tasks) lines.push(taskSection(t));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

export async function saveReport(paths, tasks, runInfo) {
  await mkdir(paths.reports, { recursive: true });
  const file = path.join(paths.reports, `${localDate(runInfo.endedAt)}.md`);
  let existing = null;
  try {
    existing = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (existing === null) {
    await writeFile(file, buildReport(tasks, runInfo), 'utf8');
  } else {
    const n = (existing.match(/^## Run \d+/gm) || []).length + 2;
    const label = `Run ${n} (${localHM(runInfo.endedAt)})`;
    await writeFile(file, existing.trimEnd() + '\n\n---\n\n' + buildReport(tasks, { ...runInfo, runLabel: label }), 'utf8');
  }
  return file;
}
