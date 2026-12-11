import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildArgs, buildSpawn, parseResult, resolveExecutable, spawnClaude } from '../src/claude.js';

const fake = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.js');

test('buildArgs', () => {
  const args = buildArgs({ model: 'sonnet', permissionMode: 'acceptEdits', allowedTools: ['Read', 'Edit'], systemPrompt: 'hi', resume: 's1' });
  assert.deepEqual(args, [
    '-p', '--output-format', 'json', '--model', 'sonnet', '--permission-mode', 'acceptEdits',
    '--permission-prompts', 'none', '--allowedTools', 'Read,Edit', '--append-system-prompt', 'hi', '--resume', 's1',
  ]);
});

test('parseResult takes the last JSON object', () => {
  assert.equal(parseResult('noise\n{"a":1}\n{"result":"x"}\n').result, 'x');
  assert.equal(parseResult('{"result":"y"}').result, 'y');
  assert.equal(parseResult('[{"type":"system"},{"type":"result","result":"z"}]').result, 'z');
  assert.equal(parseResult('not json'), null);
  assert.equal(parseResult(''), null);
});

test('resolveExecutable finds node on PATH and leaves unknown names alone', () => {
  const found = resolveExecutable('node');
  assert.ok(path.isAbsolute(found));
  assert.equal(resolveExecutable('definitely-not-a-real-binary-xyz'), 'definitely-not-a-real-binary-xyz');
});

test('buildSpawn spawns directly for normal executables', () => {
  const s = buildSpawn([process.execPath, 'a.js'], ['-p']);
  assert.equal(s.file, process.execPath);
  assert.deepEqual(s.args, ['a.js', '-p']);
});

test('spawnClaude collects stdout and the exit code', async () => {
  const res = await spawnClaude({ command: [process.execPath, fake], args: ['--version'], cwd: process.cwd(), input: '', timeoutMs: 0 });
  assert.equal(res.code, 0);
  assert.match(res.stdout, /fake/);
});

test('spawnClaude reports a missing binary', async () => {
  const res = await spawnClaude({ command: ['definitely-not-a-real-binary-xyz'], args: [], cwd: process.cwd(), input: '', timeoutMs: 0 });
  assert.ok(res.error);
});

test('spawnClaude stops a hanging child at the timeout', async () => {
  const prev = process.env.FAKE_CLAUDE_MODE;
  process.env.FAKE_CLAUDE_MODE = 'hang';
  try {
    const res = await spawnClaude({ command: [process.execPath, fake], args: [], cwd: process.cwd(), input: 'x', timeoutMs: 300 });
    assert.equal(res.timedOut, true);
  } finally {
    if (prev === undefined) delete process.env.FAKE_CLAUDE_MODE;
    else process.env.FAKE_CLAUDE_MODE = prev;
  }
});

test('resolveExecutable on win32 prefers .cmd over the bare sh script', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lc-win-'));
  writeFileSync(path.join(dir, 'claude'), '#!/bin/sh\n');
  writeFileSync(path.join(dir, 'claude.cmd'), '@echo off\n');
  const env = { PATH: dir, PATHEXT: '.COM;.EXE;.CMD;.BAT' };
  assert.equal(resolveExecutable('claude', env, 'win32'), path.join(dir, 'claude.cmd'));
  assert.equal(resolveExecutable('claude.cmd', env, 'win32'), path.join(dir, 'claude.cmd'));
  assert.equal(resolveExecutable('claude', env, 'linux'), 'claude');
});
