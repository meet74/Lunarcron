import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tmpDir } from './helpers.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'lunarcron.js');
const pkg = JSON.parse((await import('node:fs')).readFileSync(path.join(root, 'package.json'), 'utf8'));

function cli(args) {
  return spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env: { ...process.env, LUNARCRON_HOME: tmpDir() },
  });
}

test('help and no args', () => {
  for (const args of [[], ['help'], ['--help']]) {
    const r = cli(args);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /Usage:/);
    assert.match(r.stdout, /lunarcron run/);
  }
});

test('version', () => {
  const r = cli(['--version']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), pkg.version);
});

test('usage errors exit 2', () => {
  for (const args of [['bogus'], ['add'], ['run', '--at', 'noon-ish'], ['list', '--nope'], ['remove'], ['report', '--date', 'yesterday'], ['config', 'set', 'x']]) {
    const r = cli(args);
    assert.equal(r.status, 2, args.join(' ') + ' -> ' + r.stderr);
  }
});

test('config path, get and set round trip', () => {
  const home = tmpDir();
  const env = { ...process.env, LUNARCRON_HOME: home };
  const run = (...a) => spawnSync(process.execPath, [bin, 'config', ...a], { encoding: 'utf8', env });
  assert.equal(run('path').stdout.trim(), path.join(home, 'config.json'));
  assert.equal(run('get', 'model').stdout.trim(), 'sonnet');
  run('set', 'taskTimeoutMinutes', '30');
  assert.equal(run('get', 'taskTimeoutMinutes').stdout.trim(), '30');
  run('set', 'model', 'opus');
  assert.equal(run('get', 'model').stdout.trim(), 'opus');
});

test('report with no reports exits 1', () => {
  assert.equal(cli(['report']).status, 1);
});
