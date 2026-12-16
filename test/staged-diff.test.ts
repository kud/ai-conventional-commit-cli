import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { parseDiffFromRaw } from '../src/git.js';
import { matchesPattern } from '../src/prompt.js';
import { createSandbox, type Sandbox } from './helpers/sandbox.js';

const CLI_TIMEOUT_MS = 30_000;

let box: Sandbox;

beforeEach(async () => {
  box = await createSandbox();
});

afterEach(() => box.cleanup());

const promptFor = async () => {
  await box.git('add', '-A');
  const { exitCode, stderr } = await box.run(['--yes']);
  expect(stderr).toBe('');
  expect(exitCode).toBe(0);
  return box.prompt() ?? '';
};

describe('what the model is shown', () => {
  it.each([
    ['accents', 'café.js'],
    ['a space', 'two words.js'],
    ['a double quote', 'say "hi".js'],
    ['a tab', 'tab\there.js'],
    ['a folder called b', 'a b/b b/c.js'],
  ])(
    'names a file with %s, with its own content under it',
    async (_label, name) => {
      box.write('app.js', 'changed\n');
      box.write(name, 'special content\n');
      const prompt = await promptFor();
      const section = prompt.split(`file: ${name}\n`)[1]?.split('\nfile: ')[0];
      expect(section).toContain('+special content');
      expect(section).not.toContain('+changed');
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'keeps lines that look like diff headers',
    async () => {
      box.write('query.lua', '-- old comment\nselect 1;\n');
      await box.commitAll('chore(db): query');
      box.write('query.lua', '++ new marker\nselect 1;\n');
      const prompt = await promptFor();
      expect(prompt).toContain('--- old comment');
      expect(prompt).toContain('+++ new marker');
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'reads the diff whatever the git config says about its format',
    async () => {
      await box.git('config', 'diff.noprefix', 'true');
      await box.git('config', 'diff.mnemonicPrefix', 'true');
      await box.git('config', 'diff.external', 'false');
      box.write('app.js', 'changed\n');
      expect(await promptFor()).toContain('file: app.js\n');
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'leaves out the content of generated files, at the root and below',
    async () => {
      box.write('package-lock.json', 'root lock\n');
      box.write('packages/api/yarn.lock', 'nested lock\n');
      box.write('dist/app.js', 'built\n');
      box.write('src/types.d.ts', 'declared\n');
      box.write('src/app.ts', 'written\n');
      const prompt = await promptFor();
      for (const content of ['root lock', 'nested lock', 'built', 'declared'])
        expect(prompt).not.toContain(`+${content}`);
      expect(prompt).toContain('file: dist/app.js (+1 -0) hunks:1 [generated/lock file');
      expect(prompt).toContain('+written');
    },
    CLI_TIMEOUT_MS,
  );
});

it(
  'commits a file that only became a symlink',
  async () => {
    box.write('link.js', 'plain\n');
    await box.commitAll('chore(link): start');
    unlinkSync(join(box.repo, 'link.js'));
    symlinkSync('app.js', join(box.repo, 'link.js'));
    await promptFor();
    expect(await box.git('log', '-1', '--format=%s')).toBe('feat(app): proposed');
    expect(await box.git('status', '--porcelain')).toBe('');
  },
  CLI_TIMEOUT_MS,
);

describe('parseDiffFromRaw', () => {
  it('counts every line of a hunk and nothing after it', () => {
    const [first, second] = parseDiffFromRaw(
      [
        'diff --git a/a.sql b/a.sql',
        'index 1..2 100644',
        '--- a/a.sql',
        '+++ b/a.sql',
        '@@ -1,2 +1 @@ header',
        '--- gone',
        '-select 1;',
        '+++ kept',
        '\\ No newline at end of file',
        'diff --git a/b.sql b/b.sql',
        'old mode 100644',
        'new mode 100755',
        '',
      ].join('\n'),
    );
    expect(first).toMatchObject({ file: 'a.sql', additions: 1, deletions: 2 });
    expect(first.hunks[0].lines).toHaveLength(4);
    expect(second).toMatchObject({ file: 'b.sql', hunks: [], additions: 0, deletions: 0 });
  });
});

describe('matchesPattern', () => {
  it.each([
    ['yarn.lock', '**/yarn.lock', true],
    ['a/b/yarn.lock', '**/yarn.lock', true],
    ['my-yarn.lock', '**/yarn.lock', false],
    ['yarnxlock', '**/yarn.lock', false],
    ['dist/a/b.js', '**/dist/**', true],
    ['redist/a.js', '**/dist/**', false],
    ['src/a.js', 'src/*.js', true],
    ['src/b/a.js', 'src/*.js', false],
    ['a1.js', 'a?.js', true],
    ['app/[slug].tsx', 'app/[slug].tsx', true],
  ])('%s against %s: %s', (path, pattern, expected) => {
    expect(matchesPattern(path, pattern)).toBe(expected);
  });
});
