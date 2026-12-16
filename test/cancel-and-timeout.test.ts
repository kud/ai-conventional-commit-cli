import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLI_COMMAND, createSandbox, type Sandbox } from './helpers/sandbox.js';

const CLI_TIMEOUT_MS = 30_000;
// What callers look for to decide that the model, rather than the user, gave up.
const MODEL_FAILURE = /(Calling model|Parsing response) failed/;

let box: Sandbox;

beforeEach(async () => {
  box = await createSandbox();
  box.write('app.js', 'second\n');
  await box.git('add', 'app.js');
});

afterEach(() => {
  modelPids().forEach((pid) => {
    if (isAlive(pid)) process.kill(pid, 'SIGKILL');
  });
  box.cleanup();
});

const pidFile = () => join(box.root, 'pids');
const modelPids = () =>
  existsSync(pidFile()) ? readFileSync(pidFile(), 'utf8').trim().split('\n').map(Number) : [];

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (condition: () => boolean, what: string) => {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Gave up waiting for ${what}`);
};

// A model that never answers, ignores polite signals and has started a process of its own.
const hangForever = () =>
  box.whileThinking(
    `trap '' INT TERM HUP; sleep 60 & printf '%s\\n%s\\n' $$ $! > '${pidFile()}'; wait; wait`,
  );

const start = () => {
  const proc = spawn(CLI_COMMAND[0], [...CLI_COMMAND.slice(1), '--yes'], {
    cwd: box.repo,
    env: box.env(),
  });
  let output = '';
  proc.stdout.on('data', (chunk) => (output += chunk));
  proc.stderr.on('data', (chunk) => (output += chunk));
  const ended = new Promise<{ code: number | null; output: string }>((resolve) =>
    proc.on('close', (code) => resolve({ code, output })),
  );
  return { proc, ended };
};

describe('cancelling while the model writes', () => {
  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ] as const)(
    '%s stops the run and the model, and commits nothing',
    async (signal, exitCode) => {
      hangForever();
      const before = await box.snapshot();
      const { proc, ended } = start();
      await until(() => modelPids().length === 2, 'the model to start');

      proc.kill(signal);
      const { code, output } = await ended;

      expect(code).toBe(exitCode);
      expect(output).toContain('Cancelled');
      expect(output).not.toMatch(MODEL_FAILURE);
      await until(() => !modelPids().some(isAlive), 'the model processes to end');
      expect(await box.snapshot()).toEqual(before);
    },
    CLI_TIMEOUT_MS,
  );
});

describe('a model that does not answer in time', () => {
  it.each(['claude', 'codex'])(
    'is stopped, and nothing is committed (%s)',
    async (cli) => {
      hangForever();
      const codex = join(box.root, 'bin', 'codex');
      writeFileSync(codex, readFileSync(join(box.root, 'bin', 'claude')));
      chmodSync(codex, 0o755);
      const before = await box.snapshot();

      const { exitCode, stderr } = await box.run(['--yes', '--model', `${cli}/any`], {
        AICC_MODEL_TIMEOUT_MS: '1500',
      });

      expect(exitCode).toBe(1);
      expect(stderr).toContain('Calling model failed: Model call timed out after 1500ms');
      expect(modelPids()).toHaveLength(2);
      await until(() => !modelPids().some(isAlive), 'the model processes to end');
      expect(await box.snapshot()).toEqual(before);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'keeps the default limit when the setting makes no sense',
    async () => {
      const { exitCode } = await box.run(['--yes'], { AICC_MODEL_TIMEOUT_MS: 'soon' });
      expect(exitCode).toBe(0);
    },
    CLI_TIMEOUT_MS,
  );
});

it(
  'reports a model CLI that exits without reading its prompt',
  async () => {
    writeFileSync(join(box.root, 'bin', 'claude'), '#!/bin/sh\necho "not signed in" >&2\nexit 3\n');
    box.write('big.txt', 'line of text\n'.repeat(200_000));
    await box.git('add', 'big.txt');
    const { exitCode, stderr } = await box.run(['--yes']);
    expect(exitCode).toBe(1);
    expect(stderr).toContain('claude cli exited with code 3: not signed in');
  },
  CLI_TIMEOUT_MS,
);
