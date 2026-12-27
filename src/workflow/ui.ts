import chalk from 'chalk';
import type { CommitFailure } from '../git.js';
import type { SecretFinding } from '../redact.js';
import {
  canDrawRail,
  closeRail,
  flushRail,
  isInterrupted,
  isRailOpen,
  openRail,
  railLine,
  railSection,
  railStep,
} from './rail.js';

export function printHeader(model?: string) {
  const title = chalk.bold.hex('#9a4dff')('ai-conventional-commit');
  console.log('\n┌ ' + title + (model ? chalk.dim(` (using ${model})`) : ''));
}

// In a terminal a run is drawn as a timeline. Everywhere else the lines below stay as they are.
export function startOutput(model?: string, steps?: string[]) {
  if (canDrawRail()) {
    openRail({ title: `ai-conventional-commit${model ? ` (using ${model})` : ''}`, steps });
  } else if (process.stdout.isTTY) {
    printHeader(model);
    borderLine();
  }
}

export function borderLine(content?: string) {
  if (isRailOpen()) railLine(content);
  else if (!content) console.log('│');
  else console.log('│ ' + content);
}

export function sectionTitle(label: string) {
  if (isRailOpen()) railSection(label);
  else console.log('⊙ ' + chalk.bold(label));
}

// `stopped` when something went wrong, `skipped` when the answer was no.
export async function abortMessage(state: 'stopped' | 'skipped' = 'skipped') {
  if (isRailOpen()) return closeRail(state, 'No commit created.');
  console.log('└ 🙅‍♀️ No commit created.');
  console.log();
}

const commitFailureReason = (failure: CommitFailure) =>
  failure.rejectedByHook
    ? 'A git hook refused the commit. Nothing was committed.'
    : `git commit failed (exit ${failure.exitCode}). Nothing was committed.`;

export function commitFailureOutput(failure: CommitFailure) {
  // Hooks format and colour their own output, so it goes out untouched rather than
  // re-wrapped in a border that would mangle it.
  flushRail();
  if (failure.output) process.stderr.write(failure.output + '\n');
}

export async function commitFailureMessage(failure: CommitFailure) {
  if (isRailOpen()) return closeRail('stopped', commitFailureReason(failure));
  if (failure.rejectedByHook) {
    console.log('└ 🙅‍♀️ A git hook refused the commit. Nothing was committed.');
  } else {
    console.log(`└ 💥 git commit failed (exit ${failure.exitCode}). Nothing was committed.`);
  }
  console.log();
}

export async function commitFailed(failure: CommitFailure) {
  commitFailureOutput(failure);
  await commitFailureMessage(failure);
}

// Quiet mode keeps stdout for the success line alone, so the whole failure goes to stderr.
export function commitFailedQuiet(failure: CommitFailure) {
  commitFailureOutput(failure);
  process.stderr.write(`✖ ${commitFailureReason(failure)}\n`);
}

const MAX_LISTED_PATHS = 5;

// The reason goes to stderr in both modes, so a caller reading only errors still gets it.
export async function stagedChangesMoved(paths: string[], opts: { quiet: boolean }) {
  flushRail();
  const listed = paths.slice(0, MAX_LISTED_PATHS).map((p) => `  ${p}`);
  const hidden = paths.length - listed.length;
  if (hidden > 0) listed.push(`  and ${hidden} more`);
  process.stderr.write(
    [
      '✖ The staged files changed while the message was being written, so it no longer describes them:',
      ...listed,
      'Nothing was committed and nothing was unstaged. Check git status, then run it again.',
      '',
    ].join('\n'),
  );
  if (!opts.quiet) await abortMessage('stopped');
}

const alreadyShown = new WeakSet<object>();

const markShown = (error: unknown) => {
  if (typeof error === 'object' && error) alreadyShown.add(error);
};

// Turns whatever ended the run into one readable message and an exit code. A stack trace only
// helps whoever works on this tool, so it waits for AICC_DEBUG.
export function runFailed(error: any): number {
  if (isInterrupted(error)) {
    process.stderr.write('✖ Cancelled.\n');
    return 130;
  }
  if (error?.name === 'ExitPromptError') {
    const interrupted = /SIGINT/.test(error.message);
    process.stderr.write(
      interrupted
        ? '✖ Cancelled.\n'
        : '✖ Nobody answered, so nothing was committed. Use --yes to commit without asking.\n',
    );
    return interrupted ? 130 : 1;
  }
  if (!alreadyShown.has(error)) process.stderr.write(`✖ ${error?.message || error}\n`);
  if (process.env.AICC_DEBUG === 'true' && error?.stack) process.stderr.write(error.stack + '\n');
  return 1;
}

// For the commands whose errors nobody else turns into an exit code: Ctrl-C ends them with 130.
export const cancellable = async (run: () => Promise<number | void>): Promise<number | void> => {
  try {
    return await run();
  } catch (error) {
    await closeRailOnError(error);
    if (isInterrupted(error)) return runFailed(error);
    throw error;
  }
};

export const closeRailOnError = (error: unknown) =>
  closeRail('stopped', isInterrupted(error) ? 'No commit created.' : 'Stopped by an error.');

const MAX_LISTED_SECRETS = 10;

const listSecrets = (secrets: SecretFinding[]): string[] => {
  const listed = secrets
    .slice(0, MAX_LISTED_SECRETS)
    .map(({ file, line, kind }) => `  ${file}:${line} ${kind}`);
  const hidden = secrets.length - listed.length;
  return hidden > 0 ? [...listed, `  and ${hidden} more`] : listed;
};

// `:/` counts from the top of the repository, so the command works from any folder in it.
const unstageCommand = (files: string[]): string => {
  const paths = files.map((file) =>
    /^[\w./-]+$/.test(file) ? `:/${file}` : `':/${file.replaceAll("'", "'\\''")}'`,
  );
  return `git reset -- ${paths.join(' ')}`;
};

export async function commitRefused(
  { envFiles, secrets }: { envFiles: string[]; secrets: SecretFinding[] },
  opts: { quiet: boolean },
) {
  flushRail();
  const lines: string[] = [];
  if (envFiles.length) {
    lines.push(
      `✖ Environment ${envFiles.length === 1 ? 'file' : 'files'} refused: they usually hold secrets, so nothing was sent and nothing was committed:`,
      ...envFiles.map((file) => `  ${file}`),
      `To unstage: ${unstageCommand(envFiles)}`,
      'An example without real values can be committed as .env.example. To commit it as it is, run again with --allow-secrets.',
    );
  }
  if (secrets.length) {
    lines.push(
      '✖ Secret refused: this commit would add a secret, so nothing was sent and nothing was committed:',
      ...listSecrets(secrets),
      'Take it out of the staged files, or run again with --allow-secrets if it is meant to be there.',
    );
  }
  process.stderr.write(lines.join('\n') + '\n');
  if (!opts.quiet) await abortMessage('stopped');
}

export function envFilesAllowed(files: string[]) {
  if (!files.length) return;
  flushRail();
  process.stderr.write(
    [
      `⚠ Secret warning: this commit contains ${files.length === 1 ? 'an environment file' : 'environment files'}. The model was only given the name, but the content is in the commit:`,
      ...files.map((file) => `  ${file}`),
      '',
    ].join('\n'),
  );
}

export function splitRefused() {
  process.stderr.write(
    [
      '✖ split is switched off: it could commit changes you had not staged, leave files out, and put them under the wrong message.',
      'Nothing was changed. Stage one group of changes at a time with git add, and run ai-conventional-commit for each.',
      '',
    ].join('\n'),
  );
}

// On stderr and before the model is called, so that it shows whatever happens next. The value
// itself never appears here.
export function secretsHidden(added: SecretFinding[], hiddenElsewhere: number) {
  const lines: string[] = [];
  if (added.length) {
    const some = added.some((secret) => secret.certain);
    lines.push(
      `⚠ Secret warning: this commit ${some ? 'contains a secret' : 'may contain a secret'}. It was hidden from the model, but it is still in the commit:`,
      ...listSecrets(added),
    );
  } else if (hiddenElsewhere > 0) {
    lines.push(
      `ℹ Hid ${hiddenElsewhere} possible ${hiddenElsewhere === 1 ? 'secret' : 'secrets'} in removed or unchanged lines from the model.`,
    );
  }
  if (!lines.length) return;
  flushRail();
  process.stderr.write(lines.join('\n') + '\n');
}

// Same contract as createSteps, without the steps: nothing is drawn while
// steps succeed, and a failing step still names itself on stderr.
export function createQuietSteps() {
  return {
    async step<T>(l: string, fn: () => Promise<T>): Promise<T> {
      try {
        return await fn();
      } catch (e: any) {
        process.stderr.write(chalk.red('✖') + ` ${l} failed: ${e?.message || e}\n`);
        markShown(e);
        throw e;
      }
    },
  };
}

export async function finalSuccess(opts: { count: number; startedAt: number }) {
  const elapsedMs = Date.now() - opts.startedAt;
  const seconds = elapsedMs / 1000;
  const dur = seconds >= 0.1 ? seconds.toFixed(1) + 's' : elapsedMs + 'ms';
  const plural = opts.count !== 1;
  if (isRailOpen())
    return closeRail('done', `${opts.count} ${plural ? 'commits' : 'commit'} created in ${dur}.`);
  if (plural) console.log(`└ ✨ ${opts.count} commits created in ${dur}.`);
  else console.log(`└ ✨ commit created in ${dur}.`);
  console.log();
}

type Step = { trace?: boolean; failedAs?: string };

// On the rail only a traced step leaves a line: the others take no time. Without a rail, one
// line says that the work has started, and a failure names its step on stderr.
export function createSteps() {
  if (!isRailOpen()) process.stderr.write('- Starting\n');
  return {
    async step<T>(l: string, fn: () => Promise<T>, { trace = false, failedAs = l }: Step = {}) {
      const drawn = isRailOpen();
      try {
        return await railStep(l, fn, { trace });
      } catch (e: any) {
        // The rail is on stdout, and whoever reads stderr apart still has to learn of a failure.
        if (!isInterrupted(e) && !(drawn && process.stderr.isTTY))
          process.stderr.write(`${chalk.red('✖')} ${failedAs} failed: ${e?.message || e}\n`);
        markShown(e);
        throw e;
      }
    },
  };
}

export function renderCommitBlock(opts: {
  messageLabelColor?: (s: string) => string;
  descriptionLabelColor?: (s: string) => string;
  title: string;
  body?: string;
  indexPrefix?: string; // legacy numeric prefix
  titleColor?: (s: string) => string;
  bodyFirstLineColor?: (s: string) => string;
  bodyLineColor?: (s: string) => string;
  heading?: string; // e.g. "Commit 1"
  fancy?: boolean; // enable fancy frame style
  hideMessageLabel?: boolean;
}) {
  const dim = (s: string) => chalk.dim(s);
  const white = (s: string) => chalk.white(s);
  const msgColor = opts.messageLabelColor || dim;
  const descColor = opts.descriptionLabelColor || dim;
  const titleColor = opts.titleColor || white;
  const bodyFirst = opts.bodyFirstLineColor || white;
  const bodyRest = opts.bodyLineColor || white;

  if (opts.fancy) {
    // Fancy card heading + explicit Title: label for multi-commit mode
    const heading = opts.heading ? chalk.hex('#9a4dff').bold(opts.heading) : undefined;
    if (heading) borderLine(heading);
    borderLine(msgColor('Title:') + ' ' + titleColor(`${opts.indexPrefix || ''}${opts.title}`));
  } else {
    if (opts.heading) borderLine(chalk.bold(opts.heading));
    if (!opts.hideMessageLabel)
      borderLine(msgColor('Message:') + ' ' + titleColor(`${opts.indexPrefix || ''}${opts.title}`));
    else
      borderLine(msgColor('Title:') + ' ' + titleColor(`${opts.indexPrefix || ''}${opts.title}`));
  }
  borderLine();
  if (opts.body) {
    const lines = opts.body.split('\n');
    lines.forEach((line, i) => {
      if (line.trim().length === 0) borderLine();
      else if (i === 0) {
        borderLine(descColor('Description:'));
        borderLine(bodyFirst(line));
      } else borderLine(bodyRest(line));
    });
  }
}
