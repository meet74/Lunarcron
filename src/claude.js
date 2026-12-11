import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

const isWin = () => process.platform === 'win32';

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function canRun(p, platform) {
  if (!isFile(p)) return false;
  if (platform === 'win32') return true;
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// On Windows the bare name can be an sh script, so extensions come first.
function candidates(base, platform, env) {
  if (platform !== 'win32') return [base];
  if (/\.(exe|cmd|bat)$/i.test(base)) return [base];
  const exts = (env.PATHEXT || '.EXE;.CMD;.BAT')
    .split(';')
    .map((e) => e.toLowerCase())
    .filter((e) => ['.exe', '.cmd', '.bat'].includes(e));
  return exts.map((e) => base + e);
}

// Returns an absolute path when found, otherwise the name unchanged so the
// spawn error reports it.
export function resolveExecutable(name, env = process.env, platform = process.platform) {
  const hasSep = name.includes('/') || name.includes('\\');
  const dirs = hasSep ? [''] : (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const c of candidates(dir ? path.join(dir, name) : name, platform, env)) {
      if (canRun(c, platform)) return c;
    }
  }
  return name;
}

function quoteForCmd(arg) {
  return `"${String(arg).replace(/"/g, '""')}"`;
}

// Decides what to actually spawn. .cmd/.bat files on Windows need cmd.exe.
export function buildSpawn(command, args) {
  const exe = resolveExecutable(command[0]);
  const all = [...command.slice(1), ...args];
  if (isWin() && /\.(cmd|bat)$/i.test(exe)) {
    const line = [exe, ...all].map(quoteForCmd).join(' ');
    return { file: 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], windowsVerbatimArguments: true };
  }
  return { file: exe, args: all, windowsVerbatimArguments: false };
}

export function buildArgs({ model, permissionMode, allowedTools, systemPrompt, resume }) {
  const args = ['-p', '--output-format', 'json'];
  if (model) args.push('--model', model);
  if (permissionMode) args.push('--permission-mode', permissionMode);
  args.push('--permission-prompts', 'none');
  if (allowedTools && allowedTools.length) args.push('--allowedTools', allowedTools.join(','));
  if (systemPrompt) args.push('--append-system-prompt', systemPrompt);
  if (resume) args.push('--resume', resume);
  return args;
}

// The last JSON object in the output; tolerates extra lines and array output.
export function parseResult(stdout) {
  const text = (stdout || '').trim();
  if (!text) return null;
  const pick = (v) => {
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) {
        if (v[i] && typeof v[i] === 'object' && v[i].type === 'result') return v[i];
      }
      return null;
    }
    return v && typeof v === 'object' ? v : null;
  };
  try {
    const r = pick(JSON.parse(text));
    if (r) return r;
  } catch {
    // fall through to line scan
  }
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const r = pick(JSON.parse(lines[i]));
      if (r) return r;
    } catch {
      // not json
    }
  }
  return null;
}

// Runs the command once. Resolves with {code, signal, stdout, stderr, timedOut, error}.
export function spawnClaude({ command, args, cwd, input, timeoutMs, env, onChild }) {
  return new Promise((resolve) => {
    const spec = buildSpawn(command, args);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let timer = null;
    let killTimer = null;
    let child;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve({ stdout, stderr, timedOut, ...result });
    };

    try {
      child = spawn(spec.file, spec.args, {
        cwd,
        env: env || process.env,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
        windowsVerbatimArguments: spec.windowsVerbatimArguments,
      });
    } catch (err) {
      finish({ code: null, signal: null, error: err.message });
      return;
    }
    if (onChild) onChild(child);

    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => finish({ code: null, signal: null, error: err.message }));
    child.on('close', (code, signal) => finish({ code, signal }));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGINT');
        killTimer = setTimeout(() => child.kill('SIGTERM'), 10000);
      }, timeoutMs);
    }
  });
}
