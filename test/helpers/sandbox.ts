import { execa } from 'execa';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const CLI_COMMAND = [
  process.execPath,
  // As a loader rather than its own command, so a signal reaches the CLI itself.
  '--import',
  pathToFileURL(join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href,
  join(ROOT, 'src', 'index.ts'),
];

type Commit = { title: string; body?: string; files?: string[] };

// A throwaway repo with a `claude` stub first on PATH, so the real command runs end to end
// and no model is ever called. The stub saves the prompt it was given, runs `whileThinking`
// (a shell script standing in for whatever else happens meanwhile), then replies.
export const createSandbox = async () => {
  const root = mkdtempSync(join(tmpdir(), 'aicc-cli-'));
  const repo = join(root, 'repo');
  const promptFile = join(root, 'prompt.txt');
  const replyFile = join(root, 'reply.json');
  const meanwhileFile = join(root, 'meanwhile.sh');
  for (const dir of ['repo', 'bin', 'config', 'cache']) mkdirSync(join(root, dir));

  const stub = join(root, 'bin', 'claude');
  writeFileSync(
    stub,
    `#!/bin/sh\ncat > '${promptFile}'\n. '${meanwhileFile}'\ncat '${replyFile}'\n`,
  );
  chmodSync(stub, 0o755);

  const git = async (...args: string[]) => (await execa('git', args, { cwd: repo })).stdout;

  const write = (name: string, contents: string) => {
    mkdirSync(dirname(join(repo, name)), { recursive: true });
    writeFileSync(join(repo, name), contents);
  };

  const commitAll = async (message: string) => {
    await git('add', '-A');
    await git('commit', '-q', '-m', message);
  };

  const reply = (...commits: Commit[]) =>
    writeFileSync(
      replyFile,
      JSON.stringify({
        is_error: false,
        result: JSON.stringify({ commits: commits.map((c) => ({ body: '', score: 80, ...c })) }),
      }),
    );

  const whileThinking = (script: string) => writeFileSync(meanwhileFile, `${script}\n`);

  const installHook = (name: string, script: string) => {
    const hook = join(repo, '.git', 'hooks', name);
    writeFileSync(hook, `#!/bin/sh\n${script}\n`);
    chmodSync(hook, 0o755);
  };

  const env = (): NodeJS.ProcessEnv => ({
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('AICC_'))),
    PATH: [join(root, 'bin'), process.env.PATH].join(delimiter),
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_CACHE_HOME: join(root, 'cache'),
    AICC_MODEL: 'claude/haiku',
  });

  const run = (args: string[], extraEnv: Record<string, string> = {}) =>
    execa(CLI_COMMAND[0], [...CLI_COMMAND.slice(1), ...args], {
      stdin: 'ignore',
      cwd: repo,
      reject: false,
      extendEnv: false,
      env: { ...env(), ...extraEnv },
    });

  const snapshot = async () => ({
    head: await git('rev-parse', 'HEAD'),
    index: await git('ls-files', '--stage'),
    status: await git('status', '--porcelain'),
  });

  await git('init', '-q', '-b', 'main', '.');
  await git('config', 'user.email', 'test@example.com');
  await git('config', 'user.name', 'Test');
  await git('config', 'core.hooksPath', '.git/hooks');
  await git('config', 'commit.gpgsign', 'false');
  mkdirSync(join(repo, '.git', 'hooks'), { recursive: true });
  write('app.js', 'first\n');
  await commitAll('chore(repo): start');
  reply({ title: 'feat(app): proposed' });
  whileThinking(':');

  return {
    root,
    repo,
    git,
    write,
    commitAll,
    reply,
    whileThinking,
    installHook,
    env,
    run,
    snapshot,
    prompt: () => (existsSync(promptFile) ? readFileSync(promptFile, 'utf8') : null),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
};

export type Sandbox = Awaited<ReturnType<typeof createSandbox>>;
