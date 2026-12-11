import os from 'node:os';
import path from 'node:path';

export function getPaths() {
  const home = process.env.LUNARCRON_HOME || path.join(os.homedir(), '.lunarcron');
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
