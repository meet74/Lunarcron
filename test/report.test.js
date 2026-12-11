import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildReport, saveReport } from '../src/report.js';
import { makePaths } from './helpers.js';

const done = {
  id: 'abc123',
  title: 'Add tests',
  status: 'done',
  dir: '/r/app',
  branch: 'lunarcron/abc123',
  worktree: '/w/app-abc123',
  baseBranch: 'main',
  durationMs: 600000,
  numTurns: 4,
  costUsd: 0.5,
  diffStat: ' a.js | 2 +-',
  summary: 'Did it.\nAll good.',
  error: null,
};
const deferred = { ...done, id: 'def456', status: 'deferred', summary: null, error: 'limit', diffStat: null };
const info = { startedAt: new Date(2026, 0, 10, 3, 10), endedAt: new Date(2026, 0, 10, 4, 0), stopReason: 'Queue finished' };

test('report has title, review commands and deferred note', () => {
  const md = buildReport([done, deferred], info);
  assert.match(md, /^# Lunarcron morning report — 2026-01-10/);
  assert.match(md, /### done · Add tests \(`abc123`\)/);
  assert.match(md, /git diff main\.\.\.lunarcron\/abc123/);
  assert.match(md, /git switch main && git merge lunarcron\/abc123/);
  assert.match(md, /not a bill/);
  assert.match(md, /> Did it\./);
  assert.match(md, /It stays in the queue/);
});

test('second run on the same day appends a section', async () => {
  const paths = makePaths();
  const file = await saveReport(paths, [done], info);
  await saveReport(paths, [deferred], { ...info, endedAt: new Date(2026, 0, 10, 9, 5) });
  const text = readFileSync(file, 'utf8');
  assert.match(text, /## Run 2 \(09:05\)/);
  assert.equal((text.match(/^# Lunarcron/gm) || []).length, 1);
});
