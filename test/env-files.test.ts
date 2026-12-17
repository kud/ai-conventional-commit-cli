import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execa } from 'execa';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { isEnvFile } from '../src/env-files.js';
import { parseDiffFromRaw } from '../src/git.js';
import { buildGenerationMessages } from '../src/prompt.js';
import { CLI_COMMAND, createSandbox, type Sandbox } from './helpers/sandbox.js';

const CLI_TIMEOUT_MS = 30_000;

// Names and values are put together at run time, so that no guard or scanner takes this file
// for a real one. Everything in it is made up.
const ENV = ['.', 'env'].join('');
const EXAMPLE = `${ENV}.example`;
const VALUE = ['made', 'up', 'value'].join('_');
const TOKEN = 'ghp' + '_' + 'NotARealSecret0123456789NotARealSecr';
const SETTINGS = ['ALPHA', 'BETA', 'GAMMA', 'DELTA'].map((n) => `${n}=${VALUE}_${n}\n`).join('');

describe('isEnvFile', () => {
  it.each([
    ENV,
    `${ENV}.local`,
    `${ENV}.production`,
    `${ENV}.production.local`,
    `apps/web/${ENV}`,
    `${EXAMPLE}/${ENV}`,
    `${EXAMPLE}.local`,
    `${ENV}.example2`,
    ENV.toUpperCase(),
  ])('%s is one', (path) => expect(isEnvFile(path)).toBe(true));

  it.each([
    EXAMPLE,
    `${ENV}.sample`,
    `${ENV}.template`,
    `${ENV}.dist`,
    `${ENV}.local.example`,
    `apps/web/${EXAMPLE}`,
    `${ENV}/pyvenv.cfg`,
    `${ENV}rc`,
    'env',
    'env.ts',
    'src/env.d.ts',
    `prod${ENV}`,
    'environment.yml',
  ])('%s is not', (path) => expect(isEnvFile(path)).toBe(false));
});

describe('the prompt', () => {
  const messages = (raw: string[], config: object) =>
    JSON.stringify(
      buildGenerationMessages({
        files: parseDiffFromRaw(raw.join('\n')),
        style: { topPrefixes: [] },
        config: { style: 'standard', maxFileLines: 1000, skipFilePatterns: [], ...config },
        mode: 'single',
      } as any),
    );

  it.each(['low', 'medium', 'high'])('holds only the name at privacy %s', (privacy) => {
    const sent = messages(
      [
        `diff --git a/${ENV} b/${ENV}`,
        `@@ -1,2 +1,2 @@ ${VALUE}`,
        ` KEEP=${VALUE}`,
        `-OLD=${VALUE}`,
        `+NEW=${VALUE}`,
      ],
      { privacy },
    );
    expect(sent).toContain(`file: ${ENV} [environment file, content hidden]`);
    expect(sent).not.toMatch(new RegExp(`${VALUE}|KEEP|OLD|NEW`));
  });
});

describe('the command', () => {
  let box: Sandbox;
  beforeEach(async () => {
    box = await createSandbox();
  });
  afterEach(() => box.cleanup());

  const stage = async (name: string, contents: string) => {
    box.write(name, contents);
    await box.git('add', '-f', '--', name);
  };

  const track = async (name: string, contents = SETTINGS) => {
    await stage(name, contents);
    await box.git('commit', '-q', '-m', 'chore(repo): track it');
  };

  const expectRefused = async (args: string[], ...names: string[]) => {
    const before = await box.snapshot();
    const { exitCode, stdout, stderr } = await box.run(args);
    expect(exitCode).toBe(1);
    expect(stderr).toMatch(/✖ Environment files? refused: /);
    for (const name of names) expect(stderr).toContain(`\n  ${name}\n`);
    expect(stdout + stderr).not.toMatch(new RegExp(`${VALUE}|ALPHA|DELTA`));
    // The phrases a caller may take for a model that is down, and commit past.
    expect(stdout + stderr).not.toMatch(/(Calling model|Parsing response) failed/);
    expect(box.prompt()).toBeNull();
    expect(await box.snapshot()).toEqual(before);
    return stderr;
  };

  const expectCommitted = async (...args: string[]) => {
    const { exitCode, stdout, stderr } = await box.run(['--yes', ...args]);
    expect(stderr).not.toContain('✖');
    expect(exitCode).toBe(0);
    expect(await box.git('status', '--porcelain')).toBe('');
    return { prompt: box.prompt() ?? '', output: stdout + stderr };
  };

  it.each([
    ['quiet', ENV, ['--yes']],
    ['full output', ENV, ['--yes', '--verbose']],
    ['generate', ENV, ['generate', '--yes']],
    ['in a folder', `apps/web/${ENV}.local`, ['--yes']],
    ['with an odd name', `my app's/${ENV}`, ['--yes']],
  ])(
    'refuses a new one (%s)',
    async (_label, name, args) => {
      await stage(name, SETTINGS);
      await stage('other.js', 'other\n');
      await expectRefused(args, name);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'refuses a changed one, an empty one and a change of mode',
    async () => {
      await track(ENV);
      await stage(ENV, `${SETTINGS}MORE=${VALUE}\n`);
      await stage(`${ENV}.empty`, '');
      await expectRefused(['--yes'], ENV, `${ENV}.empty`);
      await box.git('reset', '-q', '--hard');
      await box.git('update-index', '--chmod=+x', ENV);
      await expectRefused(['--yes'], ENV);
    },
    CLI_TIMEOUT_MS,
  );

  it.each([
    ['in a repository with commits', false],
    ['before the first commit', true],
  ])(
    'gives a command that unstages it, from any folder (%s)',
    async (_label, unborn) => {
      if (unborn) await box.git('update-ref', '-d', 'HEAD');
      const names = [ENV, `my app's/${ENV}`];
      for (const name of names) await stage(name, SETTINGS);
      await stage('sub/other.js', 'other\n');

      const { stderr } = await box.run(['--yes']);
      const command = /^To unstage: (.+)$/m.exec(stderr)?.[1] ?? '';
      await execa('sh', ['-c', command], { cwd: join(box.repo, 'sub') });

      const staged = await box.git('ls-files', '-z');
      for (const name of names) expect(staged.split('\0')).not.toContain(name);
      expect(staged).toContain('sub/other.js');
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'names the secrets in other files as well',
    async () => {
      await stage(ENV, `T=${TOKEN}\n`);
      await stage('client.js', `const t = "${TOKEN}";\n`);
      const stderr = await expectRefused(['--yes'], ENV);
      expect(stderr).toContain('client.js:1 GitHub token');
      expect(stderr).not.toContain(`${ENV}:1`);
      expect(stderr).not.toContain(TOKEN);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'accepts an example, still checked for secrets',
    async () => {
      await stage(EXAMPLE, 'ALPHA=\n');
      expect((await expectCommitted()).prompt).toContain('+ALPHA=');

      await stage(EXAMPLE, `ALPHA=${TOKEN}\n`);
      const { exitCode, stderr } = await box.run(['--yes']);
      expect(exitCode).toBe(1);
      expect(stderr).toContain(`${EXAMPLE}:1 GitHub token`);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'commits a deletion, and only names it to the model',
    async () => {
      await track(ENV);
      await box.git('rm', '-q', ENV);
      const { prompt, output } = await expectCommitted();
      expect(prompt).toContain(`file: ${ENV} [deleted, environment file, content hidden]`);
      expect(prompt + output).not.toContain(VALUE);
      expect(await box.git('ls-files')).toBe('app.js');
    },
    CLI_TIMEOUT_MS,
  );

  it.each([EXAMPLE, 'settings.txt'])(
    'commits a rename to %s, and only names it to the model',
    async (name) => {
      await track(ENV);
      await box.git('mv', ENV, name);
      await stage(name, SETTINGS.replace(`${VALUE}_DELTA`, ''));
      const { prompt, output } = await expectCommitted();
      expect(prompt).toContain(`file: ${name} [renamed from ${ENV}, environment file`);
      expect(prompt + output).not.toContain(VALUE);
    },
    CLI_TIMEOUT_MS,
  );

  it.each([EXAMPLE, 'settings.txt'])(
    'refuses a rename from %s',
    async (name) => {
      await track(name);
      await box.git('mv', name, ENV);
      await expectRefused(['--yes'], ENV);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'commits with --allow-secrets, and only names it to the model',
    async () => {
      await stage(ENV, `${SETTINGS}T=${TOKEN}\n`);
      const { prompt, output } = await expectCommitted('--allow-secrets');
      expect(output).toContain('⚠ Secret warning: this commit contains an environment file.');
      expect(output).toContain(`\n  ${ENV}`);
      expect(prompt).toContain(`file: ${ENV} [environment file, content hidden]`);
      expect(prompt + output).not.toMatch(new RegExp(`${VALUE}|ALPHA|${TOKEN}`));
      expect(await box.git('show', '--name-only', '--format=', 'HEAD')).toBe(ENV);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'does not start codex where it could read the file',
    async () => {
      const seen = join(box.root, 'folder.txt');
      const codex = join(box.root, 'bin', 'codex');
      writeFileSync(codex, `#!/bin/sh\ncat > /dev/null\n{ pwd; ls -A; } > '${seen}'\nexit 1\n`);
      chmodSync(codex, 0o755);
      await stage('other.js', 'other\n');
      await execa(CLI_COMMAND[0], [...CLI_COMMAND.slice(1), '--yes', '-m', 'codex/any'], {
        cwd: box.repo,
        stdin: 'ignore',
        reject: false,
        extendEnv: false,
        env: box.env(),
      });
      const { stdout } = await execa('cat', [seen]);
      expect(stdout).toMatch(/codex-aicc-\d+$/);
    },
    CLI_TIMEOUT_MS,
  );
});
