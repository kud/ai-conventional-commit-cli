import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import stripAnsi from 'strip-ansi';
import { CLI_COMMAND, createSandbox, type Sandbox } from './helpers/sandbox.js';

const CLI_TIMEOUT_MS = 30_000;
const CTRL_C = '\x03';
// Longer than the timeline ignores keys for, so an answer is not taken for typing ahead.
const READING_MS = 300;

let box: Sandbox;

beforeEach(async () => {
  box = await createSandbox();
  box.write('app.js', 'second\n');
  await box.git('add', 'app.js');
});

afterEach(() => box.cleanup());

// A container may never collect a killed process, which then stays listed as a zombie.
const isRunning = (pid: string) =>
  existsSync(`/proc/${pid}/stat`) && !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));

const quote = (arg: string) => `'${arg}'`;

type Keys = { after: string; keys: string };

// `script` gives the CLI a real terminal. The one on macOS takes other options.
const runInTerminal = (
  args: string[],
  {
    answer,
    env = {},
    redirect = '',
  }: { answer?: Keys; env?: NodeJS.ProcessEnv; redirect?: string },
) =>
  new Promise<{ code: number | null; screen: string }>((done, fail) => {
    const command = `${[...CLI_COMMAND, ...args].map(quote).join(' ')} ${redirect}`;
    const inherited = { ...box.env(), TERM: 'xterm-256color', CI: undefined };
    const proc = spawn('script', ['-qec', command, '/dev/null'], {
      cwd: box.repo,
      env: { ...inherited, ...env },
    });
    let screen = '';
    let typed = false;
    proc.stdout.on('data', (chunk) => {
      screen += chunk;
      if (!answer || typed || !stripAnsi(screen).includes(answer.after)) return;
      typed = true;
      setTimeout(() => proc.stdin.write(answer.keys), READING_MS);
    });
    proc.on('error', fail);
    proc.on('close', (code) => done({ code, screen: stripAnsi(screen) }));
  });

const QUESTION = 'Use the commit? (Y/n)';

describe.runIf(process.platform === 'linux')('in a terminal', () => {
  it.each([
    ['Enter', '\r'],
    ['y', 'y'],
  ])(
    'commits on %s',
    async (_label, keys) => {
      const { code, screen } = await runInTerminal([], { answer: { after: QUESTION, keys } });
      expect(code).toBe(0);
      expect(screen).toContain('1 commit created');
      expect(await box.git('log', '-1', '--format=%s')).toBe('feat(app): proposed');
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'commits nothing on n, and that is not a failure',
    async () => {
      const before = await box.snapshot();
      const { code, screen } = await runInTerminal([], { answer: { after: QUESTION, keys: 'n' } });
      expect(code).toBe(0);
      expect(screen).toContain('No commit created.');
      expect(await box.snapshot()).toEqual(before);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'exits 130 on Ctrl-C at the question',
    async () => {
      const before = await box.snapshot();
      const { code, screen } = await runInTerminal([], {
        answer: { after: QUESTION, keys: CTRL_C },
      });
      expect(code).toBe(130);
      expect(screen).toContain('Cancelled');
      expect(await box.snapshot()).toEqual(before);
    },
    CLI_TIMEOUT_MS,
  );

  it.each([[[]], [['reword', 'HEAD']]])(
    'exits 130 on Ctrl-C during the model call, and stops the model (%j)',
    async (args) => {
      const pidFile = join(box.root, 'pid');
      box.whileThinking(`echo $$ > '${pidFile}'; sleep 60`);
      const before = await box.snapshot();
      const { code, screen } = await runInTerminal(args, {
        answer: { after: 'running    Calling model', keys: CTRL_C },
      });
      expect(code).toBe(130);
      expect(screen).toContain('Cancelled');
      expect(screen).not.toContain('Calling model failed');
      expect(await box.snapshot()).toEqual(before);
      expect(isRunning(readFileSync(pidFile, 'utf8').trim())).toBe(false);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'waits for an answer in the picker that follows a model timing out',
    async () => {
      box.whileThinking('sleep 60');
      const { code, screen } = await runInTerminal([], {
        env: { AICC_MODEL_TIMEOUT_MS: '900' },
        answer: { after: 'pick another model to retry', keys: CTRL_C },
      });
      expect(screen).not.toContain('Nobody answered');
      expect(screen).toContain('Cancelled');
      expect(code).toBe(130);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'still reports a failure on stderr when that goes elsewhere',
    async () => {
      writeFileSync(
        join(box.root, 'reply.json'),
        JSON.stringify({ is_error: true, result: 'down' }),
      );
      const errors = join(box.root, 'errors.txt');
      const { code } = await runInTerminal(['--yes'], { redirect: `2>'${errors}'` });
      expect(code).toBe(1);
      expect(readFileSync(errors, 'utf8')).toContain(
        'Calling model failed: claude cli error: down',
      );
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'keeps the plain lines in CI',
    async () => {
      const { code, screen } = await runInTerminal(['--yes'], { env: { CI: 'true' } });
      expect(code).toBe(0);
      expect(screen).toContain('⊙ Files');
      expect(screen).toContain('└ ✨ commit created');
    },
    CLI_TIMEOUT_MS,
  );
});
