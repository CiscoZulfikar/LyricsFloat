const { spawn, execSync } = require('child_process');
const electronPath = require('electron');

if (process.platform === 'win32') {
  try {
    execSync('chcp 65001 > nul', { stdio: 'inherit' });
  } catch (_err) {
    // Ignore if no interactive console handle is attached
  }
}

const args = ['.', ...process.argv.slice(2)];
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, args, {
  stdio: 'inherit',
  windowsHide: false,
  env
});

let interrupted = false;

function stopChild(signal) {
  interrupted = true;
  if (!child.killed) {
    child.kill(signal);
  }
}

process.on('SIGINT', () => stopChild('SIGINT'));
process.on('SIGTERM', () => stopChild('SIGTERM'));

child.on('close', (code, signal) => {
  if (interrupted || signal === 'SIGINT' || signal === 'SIGTERM') {
    process.exit(0);
  }
  process.exit(code === null ? 1 : code);
});
