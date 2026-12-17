import chalk from 'chalk';
import ora from 'ora';
import type { AppConfig } from '../config.js';
import { getCacheDir } from '../config.js';
import {
  getStagedFilesAndDiff,
  getRecentCommitMessages,
  createCommit,
  getBranchTicketPrefix,
  readStagedSnapshot,
  diffStagedSnapshots,
} from '../git.js';
import { buildStyleProfile } from '../style.js';
import { buildGenerationMessages, matchesPattern } from '../prompt.js';
import { redactDiff } from '../redact.js';
import { addedEnvFiles, isEnvFile } from '../env-files.js';
import type { Provider } from '../model/provider.js';
import { createProvider, extractJSON, validateModel } from '../model/provider.js';
import { isTimeoutError, pickModelOnTimeout } from '../model/picker.js';
import { loadPlugins, applyTransforms, runValidations } from '../plugins.js';
import { checkCandidate, splitTicketPrefix } from '../guardrails.js';
import { formatCommitTitle } from '../title-format.js';
import { discardTypeAhead } from './type-ahead.js';
import { truncateMiddle } from './util.js';
import { formatQuietLine, readHeadSummary } from './quiet.js';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { select } from '@inquirer/prompts';

import {
  printHeader,
  borderLine,
  sectionTitle,
  abortMessage,
  createPhasedSpinner,
  renderCommitBlock,
  finalSuccess,
  commitFailed,
  commitFailedQuiet,
  stagedChangesMoved,
  secretsHidden,
  commitRefused,
  envFilesAllowed,
  createQuietSteps,
} from './ui.js';

// An option of this run and not of the config, where one forgotten line would switch the
// refusal off for good.
export type GenerateOptions = { allowSecrets?: boolean };

export async function runGenerate(
  config: AppConfig,
  options: GenerateOptions = {},
): Promise<number | void> {
  const debug = process.env.AICC_DEBUG === 'true';
  const dbg = (msg: string, pairs: Record<string, unknown> = {}) => {
    if (!debug) return;
    const kvStr = Object.entries(pairs)
      .map(([k, v]) => chalk.dim(k + '=') + chalk.yellow(String(v)))
      .join(' ');
    console.error(chalk.dim('[ai-cc]') + chalk.cyan('[generate]'), chalk.white(msg), kvStr || '');
  };

  let model = validateModel(config.model);
  while (true) {
    const startedAt = Date.now();
    const provider = createProvider(model);
    provider.warmup();
    try {
      return await _runGenerate(provider, { ...config, model }, options, dbg, startedAt);
    } catch (e: any) {
      if (isTimeoutError(e) && process.stdout.isTTY) {
        const picked = await pickModelOnTimeout(model);
        if (picked != null) {
          model = picked;
          continue;
        }
      }
      throw e;
    } finally {
      await provider.close();
    }
  }
}

async function _runGenerate(
  provider: Provider,
  config: AppConfig,
  { allowSecrets }: GenerateOptions,
  dbg: (msg: string, pairs?: Record<string, unknown>) => void,
  startedAt: number,
): Promise<number | void> {
  // Read before the diff: a change landing between the two then counts as a change.
  const described = await readStagedSnapshot();
  const { files, hasStagedChanges } = await getStagedFilesAndDiff();
  dbg('staged files', { files: files.length, hasStagedChanges });
  if (!hasStagedChanges) {
    console.log('No staged changes.');
    return;
  }
  if (!files.length) {
    console.log('No diff content detected after staging. Aborting.');
    return;
  }

  const quiet = config.quiet === true;
  // Quiet still shows the suggestion when it is about to ask for confirmation.
  const showSuggestion = !quiet || !config.yes;

  if (process.stdout.isTTY && !quiet) {
    printHeader(config.model);
    borderLine(); // blank spacer with left border
  }

  if (!quiet) renderDiffStat();
  function renderDiffStat() {
    sectionTitle('Files');
    const BAR_WIDTH = 32;
    const nameLens = files.map((f) => f.file.length);
    const maxName = Math.min(Math.max(...nameLens, 0), 50);
    const deltas = files.map((f) => (f.additions || 0) + (f.deletions || 0));
    const maxDelta = Math.max(...deltas, 1);

    borderLine(
      chalk.dim(`Detected ${files.length} staged ${files.length === 1 ? 'file' : 'files'}:`),
    );

    let totalAdd = 0;
    let totalDel = 0;

    files.forEach((f) => {
      const add = f.additions || 0;
      const del = f.deletions || 0;
      totalAdd += add;
      totalDel += del;

      const name = truncateMiddle(f.file, maxName);
      let line = name.padEnd(maxName) + ' | ';

      if ((f as any).deleted) {
        line += chalk.red('[deleted]');
      } else {
        const delta = add + del;
        const counts = chalk.green('+' + add) + ' ' + chalk.red('-' + del);
        line += counts.padEnd(12);
        if (delta > 0) {
          const barLen = Math.max(1, Math.round((delta / maxDelta) * BAR_WIDTH));
          const addPortion = Math.min(barLen, Math.round(barLen * (add / (delta || 1))));
          const delPortion = barLen - addPortion;
          const bar = chalk.green('+'.repeat(addPortion)) + chalk.red('-'.repeat(delPortion));
          line += ' ' + bar;
        }
      }
      borderLine(line);
    });

    borderLine(
      chalk.dim(
        `${files.length} file${files.length === 1 ? '' : 's'} changed, ` +
          `${totalAdd} insertion${totalAdd === 1 ? '' : 's'}(+), ` +
          `${totalDel} deletion${totalDel === 1 ? '' : 's'}(-)`,
      ),
    );
    borderLine();
  }

  const envFiles = addedEnvFiles(files);
  const { added: found, hiddenElsewhere } = redactDiff(files);
  // What an environment file holds is covered by the message about the file itself.
  const added = found.filter((secret) => !isEnvFile(secret.file));
  const known = added.filter((secret) => secret.certain);
  if ((envFiles.length || known.length) && !allowSecrets) {
    if (!quiet) borderLine();
    commitRefused({ envFiles, secrets: known }, { quiet });
    return 1;
  }
  envFilesAllowed(envFiles);
  // Generated files are full of look-alikes, so only a known format counts there.
  const generated = (file: string) =>
    config.skipFilePatterns.some((pattern) => matchesPattern(file, pattern));
  secretsHidden(
    added.filter((secret) => secret.certain || !generated(secret.file)),
    hiddenElsewhere,
  );

  const phased = quiet ? createQuietSteps() : createPhasedSpinner(ora);
  const runStep = <T>(label: string, fn: () => Promise<T>) => phased.step(label, fn);

  const [style, plugins] = await runStep('Profiling style', async () => {
    const t = Date.now();
    const result = await Promise.all([
      getRecentCommitMessages(config.styleSamples).then(buildStyleProfile),
      loadPlugins(config),
    ]);
    dbg('profiling done', { ms: Date.now() - t });
    return result;
  });
  const messages = await runStep('Building prompt', async () => {
    const t = Date.now();
    const result = buildGenerationMessages({ files, style, config, mode: 'single' });
    dbg('prompt built', { ms: Date.now() - t });
    return result;
  });
  const raw = await runStep('Calling model', async () => {
    const t = Date.now();
    dbg('model call start', { model: config.model });
    const result = await provider.chat(messages, { maxTokens: config.maxTokens });
    dbg('model call done', { ms: Date.now() - t, responseChars: result.length });
    return result;
  });
  const plan = await runStep('Parsing response', async () => extractJSON(raw));
  let candidates = await runStep('Analyzing changes', async () =>
    applyTransforms(plan.commits, plugins, { cwd: process.cwd(), env: process.env }),
  );

  // Suggested commit step
  phased.phase('Suggested commit');
  phased.stop();
  if (showSuggestion) sectionTitle('Suggested commit');

  candidates = candidates.map((c) => ({
    ...c,
    title: formatCommitTitle(c.title, {
      allowGitmoji: config.style === 'gitmoji' || config.style === 'gitmoji-pure',
      mode: config.style,
    }),
  }));

  // Prepend ticket prefix from branch if enabled
  if (config.ticketFromBranch) {
    const branchTicket = await getBranchTicketPrefix(process.cwd());
    if (branchTicket) {
      const prefix = `${branchTicket}: `;
      candidates = candidates.map((c) => {
        const { prefix: existingPrefix } = splitTicketPrefix(c.title);
        if (!existingPrefix) {
          return { ...c, title: prefix + c.title };
        }
        return c;
      });
    }
  }

  const chosen = candidates[0];

  if (showSuggestion) renderCommitBlock({ title: chosen.title, body: chosen.body });

  const pluginErrors = await runValidations(chosen, plugins, {
    cwd: process.cwd(),
    env: process.env,
  });
  const guardErrors = checkCandidate(chosen);
  const errors = [...pluginErrors, ...guardErrors];

  if (errors.length && !showSuggestion) {
    process.stderr.write(['Validation issues:', ...errors.map((e) => '• ' + e)].join('\n') + '\n');
  } else if (errors.length) {
    borderLine();
    console.log('⊙ ' + chalk.bold('Checks'));
    const errorLines = ['Validation issues:', ...errors.map((e) => chalk.red('• ' + e))];
    errorLines.forEach((l) => borderLine(l));
  }
  if (showSuggestion) borderLine();
  const yn = config.yes || (await selectYesNo());
  if (!yn) {
    borderLine();
    abortMessage();
    return;
  }
  const moved = diffStagedSnapshots(described, await readStagedSnapshot());
  if (moved.length) {
    if (!quiet) borderLine();
    stagedChangesMoved(moved, { quiet });
    return 1;
  }
  const commit = await createCommit(chosen.title, chosen.body);
  if (!commit.ok) {
    if (quiet) {
      commitFailedQuiet(commit.failure);
      return commit.failure.exitCode;
    }
    borderLine();
    commitFailed(commit.failure);
    return commit.failure.exitCode;
  }
  saveSession({ plan, chosen, mode: 'single' });
  if (quiet) {
    console.log(formatQuietLine(await readHeadSummary()));
    return;
  }
  borderLine();
  finalSuccess({ count: 1, startedAt });
}

function saveSession(data: any) {
  const dir = getCacheDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'last-session.json'), JSON.stringify(data, null, 2));
}

async function selectYesNo(): Promise<boolean> {
  await discardTypeAhead();
  const choice = await select({
    message: 'Use the commit?',
    choices: [
      { name: 'Yes', value: true },
      { name: 'No', value: false },
    ],
    default: true,
  });
  return choice;
}
