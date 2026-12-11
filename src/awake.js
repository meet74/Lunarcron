import { spawn } from 'node:child_process';

// Best effort: stops the machine sleeping while a run is active.
export function startAwake() {
  let child = null;
  try {
    if (process.platform === 'darwin') {
      child = spawn('caffeinate', ['-i', '-m', '-s', '-w', String(process.pid)], { stdio: 'ignore' });
    } else if (process.platform === 'win32') {
      const script =
        "Add-Type -Namespace L -Name P -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'; " +
        '[L.P]::SetThreadExecutionState(2147483649) | Out-Null; Start-Sleep -Seconds 2000000';
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      child = spawn(
        'systemd-inhibit',
        ['--what=sleep:idle', '--who=lunarcron', '--why=Running queued tasks', 'sleep', '2000000'],
        { stdio: 'ignore' },
      );
    }
    child.on('error', () => {});
    child.unref();
  } catch {
    child = null;
  }
  return function stop() {
    try {
      if (child) child.kill();
    } catch {
      // already gone
    }
  };
}
