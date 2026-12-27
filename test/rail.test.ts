import { afterEach, describe, expect, it } from 'vitest';
import { PassThrough } from 'node:stream';
import stripAnsi from 'strip-ansi';
import {
  canDrawRail,
  closeRail,
  isRailOpen,
  openRail,
  railConfirm,
  railLine,
  railSection,
  railStep,
  roomForText,
} from '../src/workflow/rail.js';

const fakeTerminal = ({ keyboard = false } = {}) => {
  let drawn = '';
  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns: 80, rows: 24 });
  stdout.on('data', (chunk) => (drawn += chunk));
  const stdin = Object.assign(new PassThrough(), {
    isTTY: keyboard,
    setRawMode: () => stdin,
    ref: () => stdin,
    unref: () => stdin,
  });
  return {
    stdin: stdin as unknown as NodeJS.ReadStream,
    stdout: stdout as unknown as NodeJS.WriteStream,
    text: () => stripAnsi(drawn),
  };
};

afterEach(() => closeRail('done', 'over'));

describe('canDrawRail', () => {
  const stdout = { isTTY: true } as NodeJS.WriteStream;

  it('draws in a terminal', () => {
    expect(canDrawRail({ env: { TERM: 'xterm' }, stdout })).toBe(true);
  });

  it.each([
    ['CI', { CI: 'true' }],
    ['a dumb terminal', { TERM: 'dumb' }],
    ['a screen reader', { INK_SCREEN_READER: 'true' }],
  ])('leaves %s with plain lines', (_label, env) => {
    expect(canDrawRail({ env, stdout })).toBe(false);
  });

  it('leaves a pipe with plain lines', () => {
    expect(canDrawRail({ env: {}, stdout: { isTTY: false } as NodeJS.WriteStream })).toBe(false);
  });
});

describe('the rail', () => {
  it('draws the lines of a section together, in the order they came', async () => {
    const terminal = fakeTerminal();
    openRail({ title: 'acme' }, terminal);
    railSection('Files');
    railLine('cart.js');
    railLine('README.md');
    await railStep('Calling model', async () => 'reply', { trace: true });
    await closeRail('done', '1 commit created.');
    const lines = terminal.text().split('\n');
    const at = (text: string) => lines.findIndex((line) => line.includes(text));
    expect(at('cart.js')).toBe(at('Files') + 1);
    expect(at('README.md')).toBe(at('cart.js') + 1);
    expect(at('Calling model')).toBeGreaterThan(at('README.md'));
    expect(at('1 commit created.')).toBeGreaterThan(at('Calling model'));
    expect(isRailOpen()).toBe(false);
  });

  it('shows a failed step, closes, and hands the error on', async () => {
    const terminal = fakeTerminal();
    openRail({ title: 'acme', steps: ['Calling model'] }, terminal);
    const failing = railStep('Calling model', async () => {
      throw new Error('model unreachable');
    });
    await expect(failing).rejects.toThrow('model unreachable');
    expect(terminal.text()).toContain('model unreachable');
    expect(terminal.text()).toContain('No commit created.');
    expect(isRailOpen()).toBe(false);
  });

  it('lists the model call as not run when the run stops before it', async () => {
    const terminal = fakeTerminal();
    openRail({ title: 'acme', steps: ['Calling model'] }, terminal);
    await closeRail('stopped', 'No commit created.');
    expect(terminal.text()).toMatch(/not run\s+Calling model/);
  });

  it('knows how much room a line has', () => {
    expect(roomForText()).toBe(Infinity);
    openRail({ title: 'acme' }, fakeTerminal());
    expect(roomForText()).toBeLessThan(80);
  });

  it('leaves the question to the caller when there is no rail or no keyboard', async () => {
    expect(await railConfirm('Use the commit?')).toBeUndefined();
    openRail({ title: 'acme' }, fakeTerminal());
    expect(await railConfirm('Use the commit?')).toBeUndefined();
  });

  it('runs a step as it is when there is no rail', async () => {
    expect(await railStep('Calling model', async () => 'reply')).toBe('reply');
  });
});
