import type { AppConfig } from './config.js';
import type { StyleProfile, CommitPlan } from './types.js';
import type { FileDiff } from './types.js';
import chalk from 'chalk';
import { redactDiff, redactText } from './redact.js';

const GLOB_TOKENS: Record<string, string> = {
  '**/': '(?:.*/)?', // any folder, or none: `**/yarn.lock` also means the one at the root
  '**': '.*',
  '*': '[^/]*',
  '?': '[^/]',
};

export const matchesPattern = (filePath: string, pattern: string): boolean => {
  const source = pattern
    .replace(/[.+^$()|[\]{}\\]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*|\?/g, (token) => GLOB_TOKENS[token]);
  return new RegExp(`^${source}$`).test(filePath);
};

const MAX_DIFF_CHARS = 80_000;

const tag = (module: string) => chalk.dim('[ai-cc]') + chalk.cyan(`[${module}]`);

const kv = (k: string, v: unknown) => chalk.dim(k + '=') + chalk.yellow(String(v));

const dbg = (module: string, msg: string, pairs: Record<string, unknown> = {}) => {
  if (process.env.AICC_DEBUG !== 'true') return;
  const kvStr = Object.entries(pairs)
    .map(([k, v]) => kv(k, v))
    .join(' ');
  console.error(tag(module), chalk.white(msg), kvStr || '');
};

const describeByName = (f: FileDiff): string => {
  const notes = ['environment file, content hidden'];
  if (f.deleted) notes.unshift('deleted');
  if (f.renamedFrom) notes.unshift(`renamed from ${f.renamedFrom}`);
  return `file: ${f.file} [${notes.join(', ')}]`;
};

export const summarizeDiffForPrompt = (
  files: FileDiff[],
  privacy: AppConfig['privacy'],
  maxFileLines: number,
  skipFilePatterns: string[],
): string => {
  const getTotalLines = (f: FileDiff): number => {
    return f.hunks.reduce((sum, h) => sum + h.lines.length, 0);
  };

  const shouldSkipFile = (filePath: string): boolean => {
    return (skipFilePatterns ?? []).some((pattern) => matchesPattern(filePath, pattern));
  };

  const describe = (render: (f: FileDiff) => string): string =>
    files.map((f) => (f.nameOnly ? describeByName(f) : render(f))).join('\n');

  const buildHigh = (): string =>
    describe((f) => {
      const totalLines = getTotalLines(f);
      const patternSkipped = shouldSkipFile(f.file);
      const sizeSkipped = totalLines > maxFileLines;
      const skipped = patternSkipped || sizeSkipped;
      const reason = patternSkipped ? 'generated/lock file' : 'large file';
      return `file: ${f.file} (+${f.additions} -${f.deletions}) hunks:${f.hunks.length}${skipped ? ` [${reason}, content skipped]` : ''}`;
    });

  if (privacy === 'high') {
    dbg('prompt', 'privacy=high', { files: files.length });
    return buildHigh();
  }

  const buildMedium = (): string =>
    describe((f) => {
      const totalLines = getTotalLines(f);
      const patternSkipped = shouldSkipFile(f.file);
      const sizeSkipped = totalLines > maxFileLines;
      if (patternSkipped || sizeSkipped) {
        const reason = patternSkipped ? 'generated/lock file' : 'large file';
        return `file: ${f.file} (+${f.additions} -${f.deletions}) hunks:${f.hunks.length} [${reason}, content skipped]`;
      }
      return (
        `file: ${f.file}\n` +
        f.hunks
          .map(
            (h) => `  hunk ${h.hash} context:${h.functionContext || ''} +${h.added} -${h.removed}`,
          )
          .join('\n')
      );
    });

  if (privacy === 'medium') {
    const result = buildMedium();
    dbg('prompt', 'privacy=medium', { chars: result.length, budget: MAX_DIFF_CHARS });
    if (result.length <= MAX_DIFF_CHARS) return result;
    dbg('prompt', chalk.red('medium exceeds budget → degrading to high'));
    return buildHigh();
  }

  const buildLow = (): string =>
    describe((f) => {
      const totalLines = getTotalLines(f);
      const patternSkipped = shouldSkipFile(f.file);
      const sizeSkipped = totalLines > maxFileLines;
      if (patternSkipped || sizeSkipped) {
        const reason = patternSkipped ? 'generated/lock file' : 'large file';
        return `file: ${f.file} (+${f.additions} -${f.deletions}) hunks:${f.hunks.length} [${reason}, content skipped]`;
      }
      return (
        `file: ${f.file}\n` +
        f.hunks
          .map(
            (h) =>
              `${h.header}\n${h.lines
                .slice(0, 40)
                .join('\n')}${h.lines.length > 40 ? '\n[truncated]' : ''}`,
          )
          .join('\n')
      );
    });

  const low = buildLow();
  dbg('prompt', 'privacy=low', { chars: low.length, budget: MAX_DIFF_CHARS });
  if (low.length <= MAX_DIFF_CHARS) return low;
  const medium = buildMedium();
  dbg('prompt', chalk.yellow('low exceeds budget → trying medium'), { chars: medium.length });
  if (medium.length <= MAX_DIFF_CHARS) return medium;
  dbg('prompt', chalk.red('medium exceeds budget → degrading to high'));
  return buildHigh();
};

export const buildGenerationMessages = (opts: {
  files: FileDiff[];
  style: StyleProfile;
  config: AppConfig;
  mode: 'single' | 'split';
  desiredCommits?: number;
}): Array<{ role: 'system' | 'user'; content: string }> => {
  const { style, config, mode, desiredCommits } = opts;
  const { files } = redactDiff(opts.files);
  const diff = summarizeDiffForPrompt(
    files,
    config.privacy,
    config.maxFileLines,
    config.skipFilePatterns,
  );
  const TYPE_MAP = {
    feat: 'A new feature or capability added for the user',
    fix: 'A bug fix resolving incorrect behavior',
    chore: 'Internal change with no user-facing impact',
    docs: 'Documentation-only changes',
    refactor: 'Code change that neither fixes a bug nor adds a feature',
    test: 'Adding or improving tests only',
    ci: 'Changes to CI configuration or scripts',
    perf: 'Performance improvement',
    style: 'Formatting or stylistic change (no logic)',
    build: 'Build system or dependency changes',
    revert: 'Revert a previous commit',
    merge: 'Merge branches (rare; only if truly a merge commit)',
    security: 'Security-related change or hardening',
    release: 'Version bump or release meta change',
  } as const;

  const specLines: string[] = [];
  specLines.push(
    'Purpose: Generate high-quality Conventional Commit messages for the provided git diff.',
  );
  specLines.push('Locale: en');
  specLines.push(
    'Output JSON Schema: { "commits": [ { "title": string, "body": string, "score": 0-100, "files"?: string[] } ], "meta": { "splitRecommended": boolean } }',
  );
  specLines.push('Primary Output Field: commits[ ].title');
  specLines.push('Title Format (REQUIRED): <type>(<scope>): <subject>');
  specLines.push(
    'Title Length Guidance: Aim for <=50 chars ideal; absolute max 72 (do not exceed).',
  );
  specLines.push('Types (JSON mapping follows on next line)');
  specLines.push('TypeMap: ' + JSON.stringify(TYPE_MAP));
  specLines.push(
    'Scope Rules: ALWAYS include a concise lowercase kebab-case scope (derive from dominant directory, package, or feature); never omit.',
  );
  specLines.push(
    'Subject Rules: imperative mood, present tense, no leading capital unless proper noun, no trailing period.',
  );
  specLines.push(
    'Length Rule: Keep titles concise; prefer 50 or fewer chars; MUST be <=72 including type/scope.',
  );
  specLines.push(
    'Body Rules (REQUIRED for non-trivial changes): Populate "body" with 2-5 concise bullet points (each line starting with "- ") explaining WHAT changed and WHY, citing concrete files/functions. Leave "body" empty ONLY for genuinely trivial one-line changes (typo, version bump, pure formatting). Never omit the body for feat, fix, refactor, or multi-file changes, regardless of the repo\'s prevailing title-only style.',
  );
  specLines.push(
    'Emoji Rule: ' +
      (config.style === 'gitmoji' || config.style === 'gitmoji-pure'
        ? 'OPTIONAL single leading gitmoji BEFORE the type only if confidently adds clarity; do not invent or stack; omit if unsure.'
        : 'Disallow all emojis and gitmoji codes; output must start directly with the type.'),
  );
  specLines.push(
    'Forbidden: breaking changes notation, exclamation mark after type unless truly semver-major (avoid unless diff clearly indicates).',
  );
  specLines.push('Fallback Type: use chore when no other type clearly fits.');
  specLines.push(
    'Type Choice: decide the type from what the diff does (new exported function, command or option = feat). Only when two types fit equally well, prefer the one this repo uses more: ' +
      (style.topPrefixes.join(', ') || 'none recorded'),
  );
  specLines.push('Provide score (0-100) measuring clarity & specificity (higher is better).');
  specLines.push(
    'When mode is split, WHERE POSSIBLE add a "files" array per commit listing the most relevant changed file paths (1-6, minimize overlap across commits).',
  );

  specLines.push('Return ONLY the JSON object. No surrounding text or markdown.');
  specLines.push('Do not add fields not listed in schema.');
  specLines.push('Never fabricate content not present or implied by the diff.');
  specLines.push(
    'If mode is split and multiple logical changes exist, set meta.splitRecommended=true.',
  );

  const messages = [
    {
      role: 'system' as const,
      content: specLines.join('\n'),
    },
    {
      role: 'user' as const,
      content: `Mode: ${mode}\nRequestedCommitCount: ${desiredCommits || (mode === 'split' ? '2-6' : 1)}\nStyleFingerprint: ${JSON.stringify(style)}\nDiff:\n${diff}\nGenerate commit candidates now.`,
    },
  ];

  dbg('prompt', 'messages built', {
    systemChars: messages[0].content.length,
    userChars: messages[1].content.length,
    totalChars: messages[0].content.length + messages[1].content.length,
  });

  return messages;
};

export const buildRefineMessages = (opts: {
  originalPlan: CommitPlan;
  index: number;
  instructions: string[];
  config: AppConfig;
}): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> => {
  const { originalPlan, index, instructions, config } = opts;
  const original = originalPlan.commits[index];
  const target = {
    ...original,
    title: redactText(original.title),
    body: original.body && redactText(original.body),
  };
  const spec: string[] = [];
  spec.push('Purpose: Refine a single Conventional Commit message while preserving intent.');
  spec.push('Locale: en');
  spec.push('Input: one existing commit JSON object.');
  spec.push(
    'Output JSON Schema: { "commits": [ { "title": string, "body": string, "score": 0-100 } ] }',
  );
  spec.push('Title Format (REQUIRED): <type>(<scope>): <subject> (<=72 chars)');
  spec.push('Subject: imperative, present tense, no trailing period.');
  spec.push(
    'Emoji Rule: ' +
      (config.style === 'gitmoji' || config.style === 'gitmoji-pure'
        ? 'OPTIONAL single leading gitmoji BEFORE type if it adds clarity; omit if unsure.'
        : 'Disallow all emojis; start directly with the type.'),
  );
  spec.push(
    'Preserve semantic meaning; ensure a scope is present (infer one if missing); only improve clarity, brevity, conformity.',
  );
  spec.push('If instructions request scope or emoji, incorporate only if justified by content.');
  spec.push('Return ONLY JSON (commits array length=1).');

  return [
    { role: 'system', content: spec.join('\n') },
    {
      role: 'user',
      content: `Current commit object:\n${JSON.stringify(target, null, 2)}\nInstructions:\n${redactText(instructions.join('\n')) || 'None'}\nRefine now.`,
    },
  ];
};
