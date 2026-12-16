import { it, expect, beforeEach, afterEach } from 'vitest';
import { createSandbox, type Sandbox } from './helpers/sandbox.js';

let box: Sandbox;

beforeEach(async () => {
  box = await createSandbox();
});

afterEach(() => box.cleanup());

it.each([[[]], [['2']], [['--max', '3', '--yes']], [['--style', 'gitmoji', '-m', 'claude/haiku']]])(
  'split %j refuses before touching anything or calling a model',
  async (args) => {
    box.write('app.js', 'staged\n');
    box.write('other.js', 'other\n');
    await box.git('add', '-A');
    box.write('app.js', 'staged\nnot staged\n');
    const before = await box.snapshot();

    const { exitCode, stdout, stderr } = await box.run(['split', ...args]);

    expect(exitCode).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('split is switched off');
    expect(box.prompt()).toBeNull();
    expect(await box.snapshot()).toEqual(before);
  },
  30_000,
);
