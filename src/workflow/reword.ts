import chalk from 'chalk';
import type { AppConfig } from '../config.js';
import { createProvider, extractJSON } from '../model/provider.js';
import { formatCommitTitle } from '../title-format.js';
import { buildRefineMessages } from '../prompt.js';
import {
  startOutput,
  borderLine,
  sectionTitle,
  renderCommitBlock,
  abortMessage,
  finalSuccess,
  createSteps,
  commitFailed,
} from './ui.js';
import { confirmYes } from './confirm.js';
import { amendCommit, openGit } from '../git.js';
import type { CommitPlan } from '../types.js';
import { closeRail, isInterrupted, isRailOpen, railStep } from './rail.js';

const git = openGit();

async function getCommitMessage(
  hash: string,
): Promise<{ title: string; body?: string; parents: string[] } | null> {
  try {
    const raw = await git.show([`${hash}`, '--quiet', '--format=%P%n%B']);
    const lines = raw.split('\n');
    const parentsLine = lines.shift() || '';
    const parents = parentsLine.trim().length ? parentsLine.trim().split(/\s+/) : [];
    const message = lines.join('\n').trim();
    if (!message) return null;
    const [first, ...rest] = message.split('\n');
    const body = rest.join('\n').trim() || undefined;
    return { title: first, body, parents };
  } catch {
    return null;
  }
}

async function isAncestor(ancestor: string, head: string): Promise<boolean> {
  try {
    const mb = (await git.raw(['merge-base', ancestor, head])).trim();
    const anc = (await git.revparse([ancestor])).trim();
    return mb === anc;
  } catch {
    return false;
  }
}

export async function runReword(config: AppConfig, hash: string): Promise<number | void> {
  const startedAt = Date.now();
  const commit = await getCommitMessage(hash);
  if (!commit) {
    console.log(`Commit not found: ${hash}`);
    return;
  }
  if (commit.parents.length > 1) {
    console.log('Refusing to reword a merge commit (multiple parents).');
    return;
  }

  startOutput(config.model, ['Calling model']);

  sectionTitle('Original commit');
  borderLine(chalk.yellow(commit.title));
  if (commit.body) {
    commit.body.split('\n').forEach((l) => (l.trim().length ? borderLine(l) : borderLine()));
  }
  borderLine();

  const instructions: string[] = [
    'Improve clarity & conformity to Conventional Commits while preserving meaning.',
  ];

  const syntheticPlan: CommitPlan = {
    commits: [
      {
        title: commit.title,
        body: commit.body,
        score: 0,
        reasons: [],
      },
    ],
  };

  const provider = createProvider(config.model);
  const phased = createSteps();
  let refined: CommitPlan | null;
  try {
    const messages = buildRefineMessages({
      originalPlan: syntheticPlan,
      index: 0,
      instructions,
      config,
    });
    const raw = await phased.step(
      'Calling model',
      () => provider.chat(messages, { maxTokens: config.maxTokens }),
      { trace: true, failedAs: 'Reword' },
    );
    refined = await phased.step('Parsing response', async () => extractJSON(raw), {
      failedAs: 'Reword',
    });
  } catch (e) {
    if (isInterrupted(e)) throw e;
    return;
  } finally {
    await provider.close();
  }

  if (!refined || !refined.commits.length) {
    if (isRailOpen()) await closeRail('stopped', 'No refined commit produced.');
    else console.log('No refined commit produced.');
    return;
  }
  const candidate = refined.commits[0];
  candidate.title = formatCommitTitle(candidate.title, {
    allowGitmoji: config.style === 'gitmoji' || config.style === 'gitmoji-pure',
    mode: config.style,
  });

  sectionTitle('Proposed commit');
  renderCommitBlock({
    title: chalk.yellow(candidate.title),
    body: candidate.body,
    hideMessageLabel: true,
  });
  borderLine();

  const resolvedHash = (await git.revparse([hash])).trim();
  const headHash = (await git.revparse(['HEAD'])).trim();
  const isHead = headHash === resolvedHash || headHash.startsWith(resolvedHash);

  const ok =
    config.yes ||
    (await confirmYes(
      isHead ? 'Amend HEAD with this message?' : 'Apply rewrite (history will change)?',
    ));
  if (!ok) {
    borderLine();
    await abortMessage();
    return;
  }

  const full = candidate.body ? `${candidate.title}\n\n${candidate.body}` : candidate.title;

  if (isHead) {
    const amended = await railStep('Amending', () => amendCommit(full), {
      trace: false,
      terminal: true,
      failure: 'Interrupted while amending. git log says whether it went through.',
    });
    if (!amended.ok) {
      borderLine();
      await commitFailed(amended.failure);
      return amended.failure.exitCode;
    }
    borderLine();
    await finalSuccess({ count: 1, startedAt });
    return;
  }

  // Non-HEAD: attempt automatic history rewrite if linear & no merge commits in range
  const ancestorOk = await isAncestor(resolvedHash, headHash);
  if (!ancestorOk) {
    borderLine('Selected commit is not an ancestor of HEAD.');
    borderLine('Cannot safely rewrite automatically.');
    borderLine();
    await abortMessage('stopped');
    return;
  }

  // Detect merges between target and HEAD (excluding target itself)
  let mergesRange = '';
  try {
    mergesRange = (await git.raw(['rev-list', '--merges', `${resolvedHash}..HEAD`])).trim();
  } catch (e: any) {
    if (config.verbose) {
      console.error('[ai-cc] Merge detection failed; assuming none: ' + (e?.message || e));
    }
  }

  if (mergesRange) {
    sectionTitle('Unsafe automatic rewrite');
    borderLine('Merge commits detected between target and HEAD.');
    borderLine('Falling back to manual instructions (preserving previous behavior).');
    borderLine();
    sectionTitle('Apply manually');
    borderLine(`1. git rebase -i ${resolvedHash}~1 --reword`);
    borderLine('2. Mark the line as reword if needed.');
    borderLine('3. Replace the message with:');
    borderLine();
    borderLine(candidate.title);
    if (candidate.body) candidate.body.split('\n').forEach((l) => borderLine(l || undefined));
    borderLine();
    await abortMessage('stopped');
    return;
  }

  // Build a new commit object with amended message, then rebase descendants onto it
  try {
    const tree = (await git.raw(['show', '-s', '--format=%T', resolvedHash])).trim();
    const parent = commit.parents[0];
    const args = ['commit-tree', tree];
    if (parent) args.push('-p', parent);
    args.push('-m', full);
    const newHash = (await git.raw(args)).trim();

    // Rebase descendants onto newHash (range: resolvedHash..branchTip)
    const currentBranch = (await git.revparse(['--abbrev-ref', 'HEAD'])).trim();
    const rebaseTarget = currentBranch === 'HEAD' ? 'HEAD' : currentBranch;
    // Handed back rather than thrown: what to do about it belongs on the rail, still open.
    const rebaseError = await railStep(
      'Rewriting history',
      () =>
        git.raw(['rebase', '--onto', newHash, resolvedHash, rebaseTarget]).then(
          () => undefined,
          (e: unknown) => e,
        ),
      {
        trace: false,
        terminal: true,
        failure: 'Interrupted while rewriting history. git status says where it stands.',
      },
    );
    if (rebaseError) throw rebaseError;

    // If git left us detached (observed in some versions), reattach to branch
    const afterBranch = (await git.revparse(['--abbrev-ref', 'HEAD'])).trim();
    if (afterBranch === 'HEAD' && rebaseTarget !== 'HEAD') {
      try {
        await git.checkout([rebaseTarget]);
      } catch {
        // ignore – safest fallback is remaining detached
      }
    }

    sectionTitle('Updated commit');
    borderLine(`Rewrote ${resolvedHash.slice(0, 7)} → ${newHash.slice(0, 7)}`);
    renderCommitBlock({ title: candidate.title, body: candidate.body, hideMessageLabel: true });
    borderLine();
    await finalSuccess({ count: 1, startedAt });
  } catch (e: any) {
    if (isInterrupted(e)) throw e;
    borderLine('Automatic rewrite failed: ' + (e?.message || e));
    borderLine('If a rebase is in progress, resolve conflicts then run: git rebase --continue');
    borderLine('Or abort with: git rebase --abort');
    borderLine();
    await abortMessage('stopped');
  }
}
