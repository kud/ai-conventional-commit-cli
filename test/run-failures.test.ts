import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { writeFileSync } from 'node:fs';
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

const modelSays = (text: string) =>
  writeFileSync(
    join(box.root, 'reply.json'),
    JSON.stringify({ is_error: text === 'down', result: text }),
  );

describe.each([
  ['quiet', []],
  ['full output', ['--verbose']],
])('a run that fails (%s)', (_mode, flags) => {
  it.each([
    ['the model fails', 'down', 'Calling model failed: claude cli error: down'],
    ['the reply is not usable', 'Sorry, no.', 'Parsing response failed: No JSON object detected.'],
  ])(
    'says so once and plainly when %s',
    async (_label, reply, message) => {
      modelSays(reply);
      const before = await box.snapshot();
      const { exitCode, stdout, stderr } = await box.run(['--yes', ...flags]);
      expect(exitCode).toBe(1);
      expect(stderr.split(message)).toHaveLength(2);
      expect(stdout + stderr).not.toMatch(/Internal Error|\n\s+at /);
      expect(await box.snapshot()).toEqual(before);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'explains itself when nobody can answer the question',
    async () => {
      const before = await box.snapshot();
      const { exitCode, stdout, stderr } = await box.run([...flags], {});
      expect(exitCode).toBe(1);
      expect(stderr).toContain('Use --yes to commit without asking');
      expect(stdout + stderr).not.toMatch(/Prompt Error|Internal Error|\n\s+at /);
      expect(await box.snapshot()).toEqual(before);
    },
    CLI_TIMEOUT_MS,
  );
});

it(
  'still gives the stack when debugging',
  async () => {
    modelSays('down');
    const { stderr } = await box.run(['--yes'], { AICC_DEBUG: 'true' });
    expect(stderr).toMatch(/\n\s+at /);
  },
  CLI_TIMEOUT_MS,
);

it(
  'reword changes the message and leaves staged work staged',
  async () => {
    const tree = await box.git('rev-parse', 'HEAD^{tree}');
    const { exitCode } = await box.run(['reword', 'HEAD', '--yes']);
    expect(exitCode).toBe(0);
    expect(await box.git('log', '-1', '--format=%s')).toBe('feat(app): proposed');
    expect(await box.git('rev-parse', 'HEAD^{tree}')).toBe(tree);
    expect(await box.git('diff', '--cached', '--name-only')).toBe('app.js');
  },
  CLI_TIMEOUT_MS,
);
