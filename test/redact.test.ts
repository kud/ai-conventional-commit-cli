import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { parseDiffFromRaw } from '../src/git.js';
import { buildGenerationMessages, buildRefineMessages } from '../src/prompt.js';
import { PLACEHOLDER, redactDiff, redactText } from '../src/redact.js';
import { createSandbox, type Sandbox } from './helpers/sandbox.js';

const CLI_TIMEOUT_MS = 30_000;

// Every value here is made up, reads as such, and is put together at run time so that no
// scanner takes this file for a leak.
const FAKE = 'NotARealSecret0123456789NotARealSecret0123456789';
const marker = (word: string) => `-----${word} ${['PRIVATE', 'KEY'].join(' ')}-----`;
const KEY_BODY = `${FAKE}${FAKE}`;
const KEY_BLOCK = [marker('BEGIN'), KEY_BODY, KEY_BODY, marker('END')];

const CERTAIN: Array<[string, string]> = [
  ['GitHub token', 'ghp' + '_' + FAKE.slice(0, 36)],
  ['GitHub token', 'github' + '_pat_' + FAKE],
  ['GitLab token', 'glpat' + '-' + FAKE.slice(0, 20)],
  ['AWS access key', 'AKIA' + 'NOTAREALKEY12345'],
  ['Slack token', 'xoxb' + '-' + FAKE.slice(0, 30)],
  ['Slack webhook', 'hooks.slack.com/' + 'services/T0FAKE/B0FAKE/' + FAKE.slice(0, 24)],
  ['Anthropic key', 'sk-' + 'ant-' + FAKE],
  ['OpenAI key', 'sk-' + 'proj-' + FAKE],
  ['Stripe live key', 'sk' + '_live_' + FAKE.slice(0, 24)],
  ['Google API key', 'AIza' + FAKE.slice(0, 35)],
  ['npm token', 'npm' + '_' + FAKE.slice(0, 36)],
  ['PyPI token', 'pypi' + '-' + FAKE + FAKE],
  ['SendGrid key', 'SG' + '.' + FAKE.slice(0, 22) + '.' + FAKE.slice(0, 43)],
  ['Hugging Face token', 'hf' + '_' + FAKE.slice(0, 34)],
];
const TOKEN = CERTAIN[0][1];
const VALUE = ['not', 'real', '1'].join('-');

const diffOf = (file: string, header: string, lines: string[]) =>
  parseDiffFromRaw([`diff --git a/${file} b/${file}`, header, ...lines].join('\n'));

const added = (...lines: string[]) =>
  diffOf(
    'f.txt',
    `@@ -0,0 +1,${lines.length} @@`,
    lines.map((l) => `+${l}`),
  );

describe('known formats', () => {
  it.each(CERTAIN)('hides a %s', (kind, value) => {
    const { files, added: found } = redactDiff(added(`const x = "${value}";`));
    expect(files[0].hunks[0].lines[0]).toBe(`+const x = "${PLACEHOLDER}";`);
    expect(found).toEqual([{ file: 'f.txt', line: 1, kind, certain: true }]);
  });

  it.each([
    ['over several lines', KEY_BLOCK],
    ['on one line', [`k = "${KEY_BLOCK.join('\\n')}"`]],
    ['as indented YAML', KEY_BLOCK.map((l) => `    ${l}`)],
  ])('hides a private key %s, and reports it once', (_label, lines) => {
    const { files, added: found } = redactDiff(added('before', ...lines, 'after'));
    const text = files[0].hunks[0].lines.join('\n');
    expect(text).not.toContain(FAKE);
    expect(text).toContain('+before');
    expect(text).toContain('+after');
    expect(found).toEqual([{ file: 'f.txt', line: 2, kind: 'private key', certain: true }]);
  });

  it('finds a key whose marker lines did not change', () => {
    const { files, added: found } = redactDiff(
      diffOf('k.txt', '@@ -10,3 +10,3 @@', [
        ` ${KEY_BLOCK[0]}`,
        `-OLD${KEY_BODY}`,
        `+${KEY_BODY}`,
        ` ${KEY_BLOCK[3]}`,
      ]),
    );
    expect(files[0].hunks[0].lines.join('\n')).not.toContain(FAKE);
    expect(found).toEqual([{ file: 'k.txt', line: 11, kind: 'private key', certain: true }]);
  });

  it('finds a key the hunk starts in the middle of', () => {
    const { files, added: found } = redactDiff(
      diffOf('k.txt', '@@ -4,2 +4,3 @@', [` ${KEY_BODY}`, `+${KEY_BODY}`, ` ${KEY_BLOCK[3]}`]),
    );
    expect(files[0].hunks[0].lines.join('\n')).not.toContain(FAKE);
    expect(found.map((f) => f.line)).toEqual([5]);
  });

  it.each([
    `if (text.includes('${KEY_BLOCK[0]}')) reject();`,
    `if (text.includes('${KEY_BLOCK[3]}')) accept();`,
    'ghp' + '_' + 'x'.repeat(36),
    'AKIA' + 'NOTREAL00' + 'EXAMPLE',
  ])('leaves a mention or a stand-in alone: %s', (line) => {
    const { files, added: found } = redactDiff(added(line, 'next();'));
    expect(found).toEqual([]);
    expect(files[0].hunks[0].lines[0]).toBe(`+${line}`);
  });
});

describe('guesses', () => {
  it.each([
    [`password=${VALUE}`, `password=${PLACEHOLDER}`],
    [`DB_PASSWORD="${VALUE}"`, `DB_PASSWORD="${PLACEHOLDER}"`],
    [`"apiKey": "${VALUE}",`, `"apiKey": "${PLACEHOLDER}",`],
    [`authToken: '${VALUE}',`, `authToken: '${PLACEHOLDER}',`],
    [`password: ${VALUE}`, `password: ${PLACEHOLDER}`],
    [`postgres://app:${VALUE}@db/shop`, `postgres://app:${PLACEHOLDER}@db/shop`],
    [`Authorization: Bearer ${FAKE}`, `Authorization: Bearer ${PLACEHOLDER}`],
  ])('hides the value in %s', (line, expected) => {
    const { files, added: found } = redactDiff(added(line));
    expect(files[0].hunks[0].lines[0]).toBe(`+${expected}`);
    expect(found).toHaveLength(1);
    expect(found[0].certain).toBe(false);
  });

  it.each([
    'token: string;',
    'token: AccessToken',
    'const token = await getToken();',
    'password: process.env.DB_PASSWORD,',
    'password="$DB_PASSWORD"',
    'token: ${{ secrets.NPM_TOKEN }}',
    'apiKey: "your-api-key"',
    'password: props.password',
    'maxTokens: 512000,',
    'label: "Enter password"',
    'https://example.com:8080/a@b',
  ])('says nothing about %s', (line) => {
    const { files, added: found } = redactDiff(added(line));
    expect(found).toEqual([]);
    expect(files[0].hunks[0].lines[0]).toBe(`+${line}`);
  });
});

it('gives the line in the new file, and only reports what is added', () => {
  const {
    files,
    added: found,
    hiddenElsewhere,
  } = redactDiff(
    diffOf('a.ini', '@@ -5,3 +5,3 @@ password="in-the-header"', [
      ' password=unchanged1',
      '-password=removed1',
      '+password=added1',
      ' last',
    ]),
  );
  expect(found.map(({ file, line }) => `${file}:${line}`)).toEqual(['a.ini:6']);
  expect(hiddenElsewhere).toBe(2);
  expect(JSON.stringify(files)).not.toMatch(/unchanged1|removed1|added1|in-the-header/);
});

it('stays fast on a very long line', () => {
  const start = Date.now();
  redactDiff(added(`${'password'.repeat(50_000)} ${'a:/'.repeat(100_000)} ${'x'.repeat(500_000)}`));
  expect(Date.now() - start).toBeLessThan(2_000);
});

describe('what is sent', () => {
  const config = { privacy: 'low', style: 'standard', maxFileLines: 1000, skipFilePatterns: [] };

  it.each(['low', 'medium', 'high'])('holds no secret at privacy %s', (privacy) => {
    const messages = buildGenerationMessages({
      files: diffOf('a.js', `@@ -1 +1 @@ const t = "${TOKEN}"`, ['-old', `+"${TOKEN}"`]),
      style: { topPrefixes: [] },
      config: { ...config, privacy },
      mode: 'single',
    } as any);
    expect(JSON.stringify(messages)).not.toContain(TOKEN);
  });

  it('holds none when refining a message either', () => {
    const messages = buildRefineMessages({
      originalPlan: { commits: [{ title: `fix: ${TOKEN}`, body: `- ${TOKEN}`, score: 1 }] },
      index: 0,
      instructions: [`use ${TOKEN}`],
      config: config as any,
    });
    expect(JSON.stringify(messages)).not.toContain(TOKEN);
  });

  it('keeps ordinary text as it is', () => {
    const text = 'fix(auth): refresh the token\n\n- password: now required';
    expect(redactText(text)).toBe(text);
  });
});

describe('the command', () => {
  let box: Sandbox;
  beforeEach(async () => {
    box = await createSandbox();
  });
  afterEach(() => box.cleanup());

  it.each([
    ['quiet', []],
    ['full output', ['--verbose']],
  ])(
    'refuses a known format with file and line, never the value (%s)',
    async (_mode, flags) => {
      box.write('src/client.js', `const a = 1;\nconst t = "${TOKEN}";\n`);
      box.write('settings.ini', `password=${VALUE}\n`);
      await box.git('add', '-A');
      const before = await box.snapshot();
      const { exitCode, stdout, stderr } = await box.run(['--yes', ...flags]);

      expect(exitCode).toBe(1);
      expect(stderr).toContain('✖ Secret refused');
      expect(stderr).toContain('src/client.js:2 GitHub token');
      expect(stderr).toContain('--allow-secrets');
      expect(stdout + stderr).not.toMatch(/(Calling model|Parsing response) failed/);
      expect(stdout + stderr).not.toContain(TOKEN);
      expect(box.prompt()).toBeNull();
      expect(await box.snapshot()).toEqual(before);
    },
    CLI_TIMEOUT_MS,
  );

  it.each([
    ['quiet', []],
    ['full output', ['--verbose']],
  ])(
    'commits with --allow-secrets, and warns instead (%s)',
    async (_mode, flags) => {
      box.write('src/client.js', `const a = 1;\nconst t = "${TOKEN}";\n`);
      box.write('settings.ini', `password=${VALUE}\n`);
      await box.git('add', '-A');
      const { exitCode, stdout, stderr } = await box.run(['--yes', '--allow-secrets', ...flags]);

      expect(exitCode).toBe(0);
      expect(stderr).toContain('this commit contains a secret');
      expect(stderr).toContain('it is still in the commit');
      expect(stderr).toContain('src/client.js:2 GitHub token');
      expect(stderr).toContain('settings.ini:1 possible password or key');
      for (const text of [stdout, stderr, box.prompt()]) {
        expect(text).not.toContain(TOKEN);
        expect(text).not.toContain(VALUE);
      }
      expect(await box.git('show', 'HEAD:src/client.js')).toContain(TOKEN);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'lets a guess through with a warning',
    async () => {
      box.write('settings.ini', `password=${VALUE}\n`);
      await box.git('add', '-A');
      const { exitCode, stderr } = await box.run(['--yes']);
      expect(exitCode).toBe(0);
      expect(stderr).toContain('this commit may contain a secret');
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'lets a commit that removes a secret through',
    async () => {
      box.write('client.js', `const t = "${TOKEN}";\n`);
      await box.commitAll('chore(client): start');
      box.write('client.js', 'const t = read();\n');
      await box.git('add', '-A');
      const { exitCode, stderr } = await box.run(['--yes']);
      expect(exitCode).toBe(0);
      expect(stderr).toContain('Hid 1 possible secret');
      expect(box.prompt()).not.toContain(TOKEN);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'cannot be switched off from the config',
    async () => {
      box.write('client.js', `const t = "${TOKEN}";\n`);
      box.write('.aiccrc.json', '{"allowSecrets": true}');
      await box.git('add', '-A');
      expect((await box.run(['--yes'])).exitCode).toBe(1);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'ignores guesses in generated files, but not known formats',
    async () => {
      box.write('dist/app.js', `password="${VALUE}"\nx="${TOKEN}"\n`);
      await box.git('add', '-A', '-f');
      const { stderr } = await box.run(['--yes']);
      expect(stderr).toContain('dist/app.js:2 GitHub token');
      expect(stderr).not.toContain('dist/app.js:1');
    },
    CLI_TIMEOUT_MS,
  );
});
