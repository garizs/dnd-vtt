import { spawn } from 'node:child_process';

// One line: PowerShell runs its input line by line, and the wish lasts as long as the thread that has made it.
// 0x80000003 is ES_CONTINUOUS, ES_SYSTEM_REQUIRED and ES_DISPLAY_REQUIRED: without the last one the TV goes black.
const windows = 'try { Add-Type -ErrorAction Stop \'using System.Runtime.InteropServices; public static class Awake { '
  + '[DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags); '
  + 'public static uint Hold() { return SetThreadExecutionState(0x80000003); } }\'; '
  + 'if ([Awake]::Hold() -eq 0) { exit 1 }; [void][Console]::In.ReadToEnd() } catch { exit 1 }\n';

const helpers = {
  win32: ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], windows],
  linux: ['systemd-inhibit', ['--what=idle:sleep', '--who=Стол', '--why=Идёт игра', 'cat']],
  darwin: ['caffeinate', ['-di', 'cat']],
};

/** Keeps the computer and its screen awake. The helper lives while its input is open, so it never outlives this process. */
export function createAwake(run = spawn, platform = process.platform, say = console.log) {
  let helper, failed = false;
  function release() {
    const child = helper;
    helper = undefined;
    child?.stdin?.end();
  }
  return {
    set(on) {
      if (!on) return release();
      if (helper || failed) return;
      const lost = () => {
        if (helper !== child) return;
        helper = undefined;
        failed = true;
        say('Не удалось удержать компьютер от сна. Отключите сон в настройках');
      };
      const [command, args, script] = helpers[platform] ?? helpers.linux;
      // A group of its own: Ctrl+C in the terminal is for the watchman. In Windows the hidden window does the same.
      const child = helper = run(command, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, detached: platform !== 'win32' });
      child.on('error', lost);
      child.on('exit', lost);
      // It may die before it has read anything.
      child.stdin?.on('error', () => {});
      if (script) child.stdin?.write(script);
      child.unref();
    },
    close() {
      failed = true;
      release();
    },
  };
}
