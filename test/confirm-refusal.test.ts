import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execa } from 'execa';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CLI = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const CLI_TIMEOUT_MS = 30_000;
const PROMPT_RE =
  /Amend HEAD with this message\?|Apply rewrite \(history will change\)\?|Use the commit\?/;

const YES = '\r';
const ARROW_TO_NO = '\x1b[B\r';
const TYPED_NO = 'No\r';
const CTRL_C = '\x03';
const CLOSED_INPUT = null;

const PROPOSED_TITLE = 'feat(app): proposed by the model';
const SESSION = JSON.stringify({
  plan: { commits: [{ title: 'feat(app): second', body: '', score: 80 }] },
  mode: 'single',
});

let sandbox: string;
let repo: string;

const git = async (...args: string[]) => (await execa('git', args, { cwd: repo })).stdout;

const sessionFile = () => join(sandbox, 'cache', 'aicc', 'last-session.json');

const cliEnv = () => {
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('AICC_'));
  return {
    ...Object.fromEntries(inherited),
    PATH: [join(sandbox, 'bin'), process.env.PATH].join(delimiter),
    XDG_CACHE_HOME: join(sandbox, 'cache'),
    XDG_CONFIG_HOME: join(sandbox, 'config'),
    AICC_MODEL: 'claude/haiku',
    AICC_NO_ANIMATION: '1',
  };
};

const runAnswering = (args: string[], answer: string | null) =>
  new Promise<{ output: string; prompted: boolean }>((done, fail) => {
    const child = spawn(process.execPath, ['--import', TSX, CLI, ...args], {
      cwd: repo,
      env: cliEnv(),
    });
    let output = '';
    let prompted = false;
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (prompted || !PROMPT_RE.test(output)) return;
      prompted = true;
      if (answer === null) child.stdin.end();
      else child.stdin.write(answer);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', fail);
    child.on('close', () => done({ output, prompted }));
  });

const snapshot = async () => ({
  head: await git('rev-parse', 'HEAD'),
  branch: await git('symbolic-ref', 'HEAD'),
  index: await git('ls-files', '--stage'),
  status: await git('status', '--porcelain'),
  app: readFileSync(join(repo, 'app.js'), 'utf8'),
  readme: readFileSync(join(repo, 'README.md'), 'utf8'),
  session: readFileSync(sessionFile(), 'utf8'),
});

const commitAll = async (message: string) => {
  await git('add', '.');
  await git('commit', '-q', '-m', message);
};

const leaveWorkInProgress = async () => {
  writeFileSync(join(repo, 'README.md'), 'staged\n');
  await git('add', 'README.md');
  writeFileSync(join(repo, 'app.js'), 'not staged\n');
};

beforeEach(async () => {
  sandbox = mkdtempSync(join(tmpdir(), 'aicc-confirm-'));
  repo = join(sandbox, 'repo');
  for (const dir of ['repo', 'bin', 'config', 'cache/aicc'])
    mkdirSync(join(sandbox, dir), { recursive: true });

  const reply = join(sandbox, 'reply.json');
  writeFileSync(
    reply,
    JSON.stringify({
      is_error: false,
      result: JSON.stringify({ commits: [{ title: PROPOSED_TITLE, body: '', score: 80 }] }),
    }),
  );
  const stub = join(sandbox, 'bin', 'claude');
  writeFileSync(stub, `#!/bin/sh\ncat >/dev/null\ncat '${reply}'\n`);
  chmodSync(stub, 0o755);
  writeFileSync(sessionFile(), SESSION);

  await git('init', '-q', '.');
  await git('config', 'user.email', 'test@example.com');
  await git('config', 'user.name', 'Test');
  await git('config', 'core.hooksPath', '.git/hooks');
  await git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, 'README.md'), 'start\n');
  writeFileSync(join(repo, 'app.js'), 'first\n');
  await commitAll('chore(repo): first');
  writeFileSync(join(repo, 'app.js'), 'second\n');
  await commitAll('feat(app): second');
  writeFileSync(join(repo, 'app.js'), 'third\n');
  await commitAll('feat(app): third');
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

describe.each([
  ['choosing No', ARROW_TO_NO],
  ['typing No', TYPED_NO],
  ['Ctrl-C', CTRL_C],
  ['a closed input', CLOSED_INPUT],
])('%s', (_label, answer) => {
  const expectUntouched = async (args: string[]) => {
    const before = await snapshot();
    const { output, prompted } = await runAnswering(args, answer);
    expect(prompted).toBe(true);
    expect(await snapshot()).toEqual(before);
    expect(output).toContain('No commit created.');
  };

  it(
    'leaves HEAD, staged and unstaged work alone in reword HEAD',
    async () => {
      await leaveWorkInProgress();
      await expectUntouched(['reword', 'HEAD']);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'leaves history alone in reword of an older commit',
    async () => {
      await expectUntouched(['reword', 'HEAD~1']);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'leaves the repo and the saved message alone in refine',
    async () => {
      await leaveWorkInProgress();
      await expectUntouched(['refine', '--shorter']);
    },
    CLI_TIMEOUT_MS,
  );
});

describe('an explicit yes', () => {
  it(
    'still rewords HEAD',
    async () => {
      await runAnswering(['reword', 'HEAD'], YES);
      expect(await git('log', '-1', '--format=%s')).toBe(PROPOSED_TITLE);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'still rewords an older commit',
    async () => {
      await runAnswering(['reword', 'HEAD~1'], YES);
      expect((await git('log', '--format=%s')).split('\n')).toEqual([
        'feat(app): third',
        PROPOSED_TITLE,
        'chore(repo): first',
      ]);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'still saves the refined message',
    async () => {
      await runAnswering(['refine', '--shorter'], YES);
      expect(readFileSync(sessionFile(), 'utf8')).toContain(PROPOSED_TITLE);
    },
    CLI_TIMEOUT_MS,
  );
});
