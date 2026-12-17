import chalk from 'chalk';
import type { CommitFailure } from '../git.js';
import type { SecretFinding } from '../redact.js';

export function printHeader(model?: string) {
  const title = chalk.bold.hex('#9a4dff')('ai-conventional-commit');
  console.log('\n┌ ' + title + (model ? chalk.dim(` (using ${model})`) : ''));
}

export function borderLine(content?: string) {
  if (!content) console.log('│');
  else console.log('│ ' + content);
}

export function sectionTitle(label: string) {
  console.log('⊙ ' + chalk.bold(label));
}

export function abortMessage() {
  console.log('└ 🙅‍♀️ No commit created.');
  console.log();
}

export function commitFailureOutput(failure: CommitFailure) {
  // Hooks format and colour their own output, so it goes out untouched rather than
  // re-wrapped in a border that would mangle it.
  if (failure.output) process.stderr.write(failure.output + '\n');
}

export function commitFailureMessage(failure: CommitFailure) {
  if (failure.rejectedByHook) {
    console.log('└ 🙅‍♀️ A git hook refused the commit. Nothing was committed.');
  } else {
    console.log(`└ 💥 git commit failed (exit ${failure.exitCode}). Nothing was committed.`);
  }
  console.log();
}

export function commitFailed(failure: CommitFailure) {
  commitFailureOutput(failure);
  commitFailureMessage(failure);
}

// Quiet mode keeps stdout for the success line alone, so the whole failure goes to stderr.
export function commitFailedQuiet(failure: CommitFailure) {
  commitFailureOutput(failure);
  const reason = failure.rejectedByHook
    ? 'A git hook refused the commit. Nothing was committed.'
    : `git commit failed (exit ${failure.exitCode}). Nothing was committed.`;
  process.stderr.write(`✖ ${reason}\n`);
}

const MAX_LISTED_PATHS = 5;

// The reason goes to stderr in both modes, so a caller reading only errors still gets it.
export function stagedChangesMoved(paths: string[], opts: { quiet: boolean }) {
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
  if (!opts.quiet) abortMessage();
}

const alreadyShown = new WeakSet<object>();

const markShown = (error: unknown) => {
  if (typeof error === 'object' && error) alreadyShown.add(error);
};

// Turns whatever ended the run into one readable message and an exit code. A stack trace only
// helps whoever works on this tool, so it waits for AICC_DEBUG.
export function runFailed(error: any): number {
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

export function commitRefused(
  { envFiles, secrets }: { envFiles: string[]; secrets: SecretFinding[] },
  opts: { quiet: boolean },
) {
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
  if (!opts.quiet) abortMessage();
}

export function envFilesAllowed(files: string[]) {
  if (!files.length) return;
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
  if (lines.length) process.stderr.write(lines.join('\n') + '\n');
}

// Same contract as createPhasedSpinner, without the spinner: nothing is drawn while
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
    phase(_l: string) {},
    stop() {},
  };
}

export function finalSuccess(opts: { count: number; startedAt: number }) {
  const elapsedMs = Date.now() - opts.startedAt;
  const seconds = elapsedMs / 1000;
  const dur = seconds >= 0.1 ? seconds.toFixed(1) + 's' : elapsedMs + 'ms';
  const plural = opts.count !== 1;
  if (plural) console.log(`└ ✨ ${opts.count} commits created in ${dur}.`);
  else console.log(`└ ✨ commit created in ${dur}.`);
  console.log();
}

export function createPhasedSpinner(oraLib: any) {
  const useAnim =
    process.stdout.isTTY && !process.env.AICC_NO_ANIMATION && !process.env.AICC_NO_SPINNER_ANIM;
  const palette = [
    '#3a0d6d',
    '#5a1ea3',
    '#7a32d6',
    '#9a4dff',
    '#b267ff',
    '#c37dff',
    '#b267ff',
    '#9a4dff',
    '#7a32d6',
    '#5a1ea3',
  ];
  let label = 'Starting';
  let i = 0;
  const forceSpinner = Boolean(process.env.AICC_FORCE_SPINNER);
  const spinner = oraLib({
    text: chalk.bold(label),
    spinner: 'dots',
    // Otherwise ora puts the terminal in raw mode and Ctrl-C never becomes a signal.
    discardStdin: false,
    ...(forceSpinner ? { isEnabled: true } : {}),
  }).start();
  let interval: any = null;

  function frame() {
    if (!useAnim) return;
    spinner.text = chalk.bold.hex(palette[i])(label);
    i = (i + 1) % palette.length;
  }

  if (useAnim) {
    frame();
    interval = setInterval(frame, 80);
  }

  function setLabel(next: string) {
    label = next;
    if (useAnim) {
      i = 0; // restart cycle for new label
      frame();
    } else {
      spinner.text = chalk.bold(label);
    }
  }

  function stopAnim() {
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
  }

  return {
    spinner,
    async step<T>(l: string, fn: () => Promise<T>): Promise<T> {
      setLabel(l);
      try {
        return await fn();
      } catch (e: any) {
        stopAnim();
        const msg = `${l} failed: ${e?.message || e}`.replace(/^\s+/, '');
        spinner.fail(msg);
        markShown(e);
        throw e;
      }
    },
    phase(l: string) {
      setLabel(l);
    },
    stop() {
      stopAnim();
      spinner.stop();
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
