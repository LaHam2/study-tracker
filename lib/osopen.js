// Ask the OS to open / reveal a file, or show a native file/folder picker. Never goes through a shell.
import { execFile } from 'node:child_process';
import path from 'node:path';

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeout ?? 15000, windowsHide: true }, (err, stdout, stderr) => {
      if (err && !opts.allowFail) return reject(Object.assign(err, { stderr }));
      resolve({ code: err ? err.code ?? 1 : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export async function openPath(p, { reveal = false } = {}) {
  if (process.platform === 'darwin') return run('open', reveal ? ['-R', p] : [p]);
  if (process.platform === 'win32') {
    return run('explorer.exe', reveal ? [`/select,${p}`] : [p], { allowFail: true }); // explorer exits with 1 even on success
  }
  return run('xdg-open', [reveal ? path.dirname(p) : p]);
}

const PICK_TIMEOUT = 10 * 60 * 1000;

/**
 * Native picker. kind: 'folder' | 'pdf'. Returns an absolute path, or null when cancelled.
 */
export async function pick(kind, { prompt = '', start = null } = {}) {
  if (process.platform === 'darwin') {
    const script = [
      'on run argv',
      'set thePrompt to item 1 of argv',
      'set startDir to item 2 of argv',
      'tell me to activate',
      kind === 'folder'
        ? 'if startDir is "" then\nset r to choose folder with prompt thePrompt\nelse\nset r to choose folder with prompt thePrompt default location (POSIX file startDir)\nend if'
        : 'if startDir is "" then\nset r to choose file with prompt thePrompt of type {"com.adobe.pdf"}\nelse\nset r to choose file with prompt thePrompt of type {"com.adobe.pdf"} default location (POSIX file startDir)\nend if',
      'return POSIX path of r',
      'end run',
    ].join('\n');
    const r = await run('osascript', ['-e', script, prompt, start || ''], { allowFail: true, timeout: PICK_TIMEOUT });
    if (r.code !== 0) {
      if (/-128|cancel/i.test(r.stderr)) return null;
      // A bad start folder makes AppleScript fail: retry without it.
      if (start) return pick(kind, { prompt });
      throw new Error(r.stderr.trim() || 'picker failed');
    }
    return clean(r.stdout);
  }
  if (process.platform === 'win32') {
    const ps = kind === 'folder'
      ? 'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = $args[0]; if ($d.ShowDialog() -eq "OK") { $d.SelectedPath }'
      : 'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = $args[0]; $d.Filter = "PDF (*.pdf)|*.pdf"; if ($d.ShowDialog() -eq "OK") { $d.FileName }';
    const r = await run('powershell.exe', ['-NoProfile', '-STA', '-Command', ps, prompt], { allowFail: true, timeout: PICK_TIMEOUT });
    return clean(r.stdout);
  }
  const args = ['--file-selection', `--title=${prompt}`];
  if (kind === 'folder') args.push('--directory');
  else args.push('--file-filter=PDF | *.pdf');
  if (start) args.push(`--filename=${start}/`);
  const r = await run('zenity', args, { allowFail: true, timeout: PICK_TIMEOUT });
  return clean(r.stdout);
}

function clean(out) {
  const s = out.trim();
  if (!s) return null;
  return s.length > 1 ? s.replace(/[\\/]+$/, '') : s;
}
