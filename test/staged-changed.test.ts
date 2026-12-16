import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSandbox, type Sandbox } from './helpers/sandbox.js';

const CLI_TIMEOUT_MS = 30_000;

let box: Sandbox;

beforeEach(async () => {
  box = await createSandbox();
  box.write('app.js', 'second\n');
  await box.git('add', 'app.js');
});

afterEach(() => box.cleanup());

const indexLeftBehind = () => join(box.root, 'index-left-behind');
const headTitle = () => box.git('log', '-1', '--format=%s');
const headFiles = () => box.git('show', '--name-only', '--format=', 'HEAD');

describe.each([
  [
    'another file is staged',
    `echo other > '%REPO%/other.js'; git -C '%REPO%' add other.js`,
    'other.js',
  ],
  [
    'the file is staged again',
    `echo third > '%REPO%/app.js'; git -C '%REPO%' add app.js`,
    'app.js',
  ],
  ['the file is unstaged', `git -C '%REPO%' reset -q -- app.js`, 'app.js'],
  [
    'someone else commits it',
    `git -C '%REPO%' commit -q -m 'feat(app): committed elsewhere'`,
    'app.js',
  ],
])('when %s while the model writes', (_label, script, changedFile) => {
  it.each([
    ['quiet', []],
    ['full output', ['--verbose']],
  ])(
    'commits nothing and leaves the index as it found it (%s)',
    async (_mode, flags) => {
      box.whileThinking(
        [
          script.replaceAll('%REPO%', box.repo),
          `git -C '${box.repo}' ls-files --stage > '${indexLeftBehind()}'`,
        ].join('\n'),
      );
      const { exitCode, stdout, stderr } = await box.run(['--yes', ...flags]);

      expect(exitCode).toBe(1);
      expect(stderr).toContain('The staged files changed while the message was being written');
      expect(stderr).toContain(changedFile);
      expect(stdout).not.toContain('✨');
      expect(await headTitle()).not.toBe('feat(app): proposed');
      expect(await box.git('ls-files', '--stage')).toBe(
        readFileSync(indexLeftBehind(), 'utf8').trimEnd(),
      );
    },
    CLI_TIMEOUT_MS,
  );
});

describe('when nothing that matters changed', () => {
  it(
    'still commits if someone else commits their own file meanwhile',
    async () => {
      box.write('other.js', 'other\n');
      box.whileThinking(
        `git -C '${box.repo}' add -N other.js; git -C '${box.repo}' commit -q --only other.js -m 'feat(other): theirs'`,
      );
      const { exitCode } = await box.run(['--yes']);
      expect(exitCode).toBe(0);
      expect(await headTitle()).toBe('feat(app): proposed');
      expect(await headFiles()).toBe('app.js');
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'still commits if a file is only edited, and leaves the edit unstaged',
    async () => {
      box.whileThinking(`echo later > '${box.repo}/app.js'`);
      const { exitCode } = await box.run(['--yes']);
      expect(exitCode).toBe(0);
      expect(await box.git('show', 'HEAD:app.js')).toBe('second');
      expect(await box.git('status', '--porcelain')).toBe(' M app.js');
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'still lets a pre-commit hook change what is staged',
    async () => {
      box.installHook('pre-commit', 'echo formatted > app.js; git add app.js');
      const { exitCode } = await box.run(['--yes']);
      expect(exitCode).toBe(0);
      expect(await box.git('show', 'HEAD:app.js')).toBe('formatted');
    },
    CLI_TIMEOUT_MS,
  );
});
