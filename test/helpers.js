import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function tmpDir(prefix = 'lunarcron-test-') {
  return realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
}

export function gitIn(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

export function makeRepo() {
  const dir = tmpDir('lunarcron-repo-');
  gitIn(dir, 'init', '-q');
  gitIn(dir, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  gitIn(dir, 'config', 'user.name', 'Test User');
  gitIn(dir, 'config', 'user.email', 'test@example.com');
  gitIn(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(dir, 'README.md'), 'hello\n');
  gitIn(dir, 'add', '-A');
  gitIn(dir, 'commit', '-q', '-m', 'initial');
  return dir;
}

export function makePaths(home = tmpDir('lunarcron-home-')) {
  return {
    home,
    queue: path.join(home, 'queue.json'),
    config: path.join(home, 'config.json'),
    reports: path.join(home, 'reports'),
    logs: path.join(home, 'logs'),
    worktrees: path.join(home, 'worktrees'),
    lock: path.join(home, 'run.lock'),
  };
}
