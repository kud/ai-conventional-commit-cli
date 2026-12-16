import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { constants } from 'node:os';

const DEFAULT_TIMEOUT_MS = 120_000;
// setTimeout fires at once for anything longer.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

export const modelTimeoutMs = (): number => {
  const configured = Number(process.env.AICC_MODEL_TIMEOUT_MS);
  return configured > 0 ? Math.min(configured, MAX_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
};

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const running = new Set<ChildProcess>();

export const killTree = (proc: ChildProcess, signal: NodeJS.Signals) => {
  if (!proc.pid) return;
  try {
    if (process.platform === 'win32') proc.kill(signal);
    else process.kill(-proc.pid, signal);
  } catch {}
};

const killAll = () => running.forEach((proc) => killTree(proc, 'SIGKILL'));

// Exits here rather than letting the model call fail first: a cancelled run must not be
// reported as a failed model, which callers may answer by committing with a stand-in message.
const onSignal = (signal: NodeJS.Signals) => {
  killAll();
  process.stderr.write(`${process.stderr.isTTY ? '\r\x1b[K' : ''}✖ Cancelled.\n`);
  process.exit(128 + constants.signals[signal]);
};

const track = (proc: ChildProcess) => {
  if (running.size === 0) {
    process.on('exit', killAll);
    SIGNALS.forEach((signal) => process.on(signal, onSignal));
  }
  running.add(proc);
  const untrack = () => {
    if (!running.delete(proc) || running.size > 0) return;
    process.off('exit', killAll);
    SIGNALS.forEach((signal) => process.off(signal, onSignal));
  };
  proc.once('close', untrack);
  proc.once('error', untrack);
};

// Its own process group, so that whatever the CLI starts goes with it, and so that Ctrl-C
// reaches this process alone.
export const spawnModelProcess = (
  command: string,
  args: string[],
  opts: SpawnOptions = {},
): ChildProcess => {
  const proc = spawn(command, args, { ...opts, detached: process.platform !== 'win32' });
  track(proc);
  return proc;
};

export const runModelProcess = (
  command: string,
  args: string[],
  { input, ...opts }: SpawnOptions & { input: string },
): Promise<{ code: number | null; stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    const timeoutMs = modelTimeoutMs();
    const proc = spawnModelProcess(command, args, opts);
    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      killTree(proc, 'SIGKILL');
      reject(new Error(`Model call timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    proc.stdout?.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    proc.stderr?.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    proc.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });

    // A CLI that exits without reading its prompt breaks the pipe; its exit code says why.
    proc.stdin?.on('error', () => {});
    proc.stdin?.end(input);
  });
