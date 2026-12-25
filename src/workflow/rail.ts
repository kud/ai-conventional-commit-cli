import chalk from 'chalk';
import {
  createTheme,
  createTimeline,
  TimelineInterruptedError,
  type Timeline,
  type TimelineEndState,
} from '@kud/ink-ui/timeline';

type Terminal = {
  env?: NodeJS.ProcessEnv;
  stdin?: NodeJS.ReadStream;
  stdout?: NodeJS.WriteStream;
};

// The timeline indents its notes this far, to line them up with the text of its steps.
const NOTE_INDENT = 14;

// One process has one terminal, so there is one rail at most. Without it everything is printed
// as plain lines, which is what pipes, CI and quiet runs get.
let rail: Timeline | undefined;
let width: () => number = () => Infinity;
let section: string[] = [];
let keyboard: NodeJS.ReadStream | undefined;

export const isRailOpen = () => rail !== undefined;

export const canDrawRail = ({ env = process.env, stdout = process.stdout }: Terminal = {}) =>
  stdout.isTTY === true && !env.CI && env.TERM !== 'dumb' && env.INK_SCREEN_READER !== 'true';

export const openRail = (
  { title, steps }: { title: string; steps?: string[] },
  { env = process.env, stdin = process.stdin, stdout = process.stdout }: Terminal = {},
) => {
  const theme = createTheme();
  const still = Boolean(env.AICC_NO_ANIMATION || env.AICC_NO_SPINNER_ANIM);
  if (still) theme.policy = { ...theme.policy, motion: false };
  width = () => (stdout.columns || 80) - NOTE_INDENT;
  section = [];
  keyboard = stdin;
  rail = createTimeline({ title, steps, theme, stdin, stdout });
};

/** Cells left for a line of text, or `Infinity` where lines are never folded. */
export const roomForText = () => (rail ? width() : Infinity);

// Lines are gathered and drawn as one note, because each note is set apart by a blank line.
export const flushRail = () => {
  const text = section.join('\n');
  section = [];
  rail?.note(text);
};

export const railSection = (label: string) => {
  flushRail();
  section.push(chalk.bold(label));
};

export const railLine = (text = '') => {
  section.push(text);
};

export const closeRail = async (state: TimelineEndState, text: string) => {
  flushRail();
  const closing = rail;
  rail = undefined;
  await closing?.end(state, text);
  // Drawing leaves the keyboard unable to keep the process alive, so a prompt opened after the
  // rail, such as the model picker, would end at once with nobody having answered.
  if (closing) keyboard?.ref?.();
};

export const isInterrupted = (error: unknown) => error instanceof TimelineInterruptedError;

type StepOptions = {
  trace?: boolean;
  terminal?: boolean;
  /** Closes the rail when the step fails or is interrupted. */
  failure?: string;
};

/** Run a step on the rail. A failure is drawn there and closes it. */
export const railStep = async <T>(
  label: string,
  run: () => Promise<T>,
  { failure = 'No commit created.', ...options }: StepOptions = {},
): Promise<T> => {
  if (!rail) return run();
  flushRail();
  try {
    return await rail.step(label, run, options);
  } catch (error) {
    await closeRail('stopped', failure);
    throw error;
  }
};

/**
 * Ask on the rail. `undefined` when it cannot ask: no rail, or no keyboard. Throws when
 * interrupted, so that Ctrl-C is never mistaken for an answer.
 */
export const railConfirm = async (question: string): Promise<boolean | undefined> => {
  if (!rail) return undefined;
  flushRail();
  if (!rail.interactive) return undefined;
  const accepted = await rail.confirm(question, { default: true });
  if (rail.signal.aborted) throw new TimelineInterruptedError();
  return accepted;
};
