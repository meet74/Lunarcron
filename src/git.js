import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

function run(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        reject(err);
      } else {
        resolve(stdout);
      }
    });
  });
}

export async function isGitRepo(dir) {
  try {
    return (await run(dir, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true';
  } catch {
    return false;
  }
}

export async function repoRoot(dir) {
  return path.normalize((await run(dir, ['rev-parse', '--show-toplevel'])).trim());
}

// null when HEAD is detached
export async function currentBranch(dir) {
  try {
    return (await run(dir, ['symbolic-ref', '--short', '-q', 'HEAD'])).trim() || null;
  } catch {
    return null;
  }
}

export async function headCommit(dir) {
  return (await run(dir, ['rev-parse', 'HEAD'])).trim();
}

async function branchExists(root, branch) {
  try {
    await run(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

export async function ensureWorktree({ root, path: wtPath, branch, base }) {
  if (existsSync(wtPath)) return { reused: true };
  await mkdir(path.dirname(wtPath), { recursive: true });
  if (await branchExists(root, branch)) {
    await run(root, ['worktree', 'add', wtPath, branch]);
    return { reused: true };
  }
  await run(root, ['worktree', 'add', '-b', branch, wtPath, base]);
  return { reused: false };
}

export async function commitAll(wtPath, message) {
  try {
    await run(wtPath, ['add', '-A']);
    if (!(await run(wtPath, ['status', '--porcelain'])).trim()) return { committed: false };
    await run(wtPath, ['commit', '-m', message]);
    return { committed: true };
  } catch (err) {
    return { committed: false, error: (err.stderr || err.message || '').trim() };
  }
}

export async function diffStat(wtPath, baseCommit) {
  try {
    return (await run(wtPath, ['diff', '--stat', `${baseCommit}..HEAD`])).trim();
  } catch {
    return '';
  }
}

export async function removeWorktree(root, wtPath) {
  try {
    await run(root, ['worktree', 'remove', '--force', wtPath]);
  } catch {
    await rm(wtPath, { recursive: true, force: true });
  }
  try {
    await run(root, ['worktree', 'prune']);
  } catch {
    // nothing to prune
  }
}
