import { simpleGit } from 'simple-git';
import { execa } from 'execa';
import crypto from 'node:crypto';
import type { FileDiff } from './types.js';

// simple-git hides most GIT_ variables from git by default. Without GIT_INDEX_FILE or GIT_DIR it
// would stage and reset in a different index from the one the execa calls below read.
export const openGit = (cwd?: string) =>
  simpleGit({
    baseDir: cwd,
    allowEnvironment: Object.keys(process.env).filter((name) => name.startsWith('GIT_')),
  });

const git = openGit();

// The parser below reads this exact format, so anything a git config could change about it
// (prefixes, quoting, an external diff tool, a limit to the current folder) is set here.
export const getStagedDiffRaw = async (): Promise<string> => {
  const { stdout } = await execa(
    'git',
    [
      '-c',
      'core.quotePath=false',
      'diff',
      '--cached',
      '--unified=3',
      '--no-color',
      '--no-ext-diff',
      '--no-relative',
      '--submodule=short',
      '--ignore-submodules=none',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      '-M',
    ],
    { maxBuffer: Infinity },
  );
  return stdout;
};

const ESCAPES: Record<string, string> = {
  a: '\x07',
  b: '\b',
  t: '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
};

// Git wraps a path holding a quote, a backslash or a control character in double quotes.
const unquotePath = (path: string): string =>
  path.startsWith('"') && path.endsWith('"')
    ? path
        .slice(1, -1)
        .replace(/\\([0-7]{3}|.)/g, (_, code: string) =>
          code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : (ESCAPES[code] ?? code),
        )
    : path;

// `a/x b/x`: both halves are the same unless the file was renamed, and then the exact name
// follows on its own `rename to` line.
const pathFromDiffHeader = (names: string): string => {
  const quoted = names.match(/"b\/(?:[^"\\]|\\.)*"$/);
  if (quoted) return unquotePath(quoted[0]).slice(2);
  const half = names.slice((names.length + 1) / 2);
  if (names === `a/${half.slice(2)} ${half}`) return half.slice(2);
  return names.slice(names.lastIndexOf(' b/') + 3);
};

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

export const parseDiffFromRaw = (raw: string): FileDiff[] => {
  const files: FileDiff[] = [];
  let currentFile: FileDiff | null = null;
  // Lines the current hunk still owes, by its own header. Until they are all read a line is
  // content whatever it looks like: a deleted SQL or Lua comment reads `--- comment`.
  let oldLeft = 0;
  let newLeft = 0;

  for (const line of raw.split('\n')) {
    const hunk = currentFile?.hunks.at(-1);
    if (currentFile && hunk && (oldLeft > 0 || newLeft > 0)) {
      hunk.lines.push(line);
      if (line.startsWith('+')) {
        currentFile.additions++;
        newLeft--;
      } else if (line.startsWith('-')) {
        currentFile.deletions++;
        oldLeft--;
      } else if (!line.startsWith('\\')) {
        oldLeft--;
        newLeft--;
      }
      continue;
    }

    if (line.startsWith('diff --git ')) {
      const file = pathFromDiffHeader(line.slice('diff --git '.length));
      currentFile = { file, hunks: [], additions: 0, deletions: 0 };
      files.push(currentFile);
      continue;
    }
    if (!currentFile) continue;

    if (line.startsWith('rename to ')) {
      currentFile.file = unquotePath(line.slice('rename to '.length));
    } else if (line.startsWith('rename from ')) {
      currentFile.renamedFrom = unquotePath(line.slice('rename from '.length));
    } else if (line.startsWith('deleted file mode ')) {
      currentFile.deleted = true;
    } else if (line.startsWith('\\')) {
      hunk?.lines.push(line);
    } else {
      const m = line.match(HUNK_HEADER_RE);
      if (!m) continue;
      oldLeft = parseInt(m[2] ?? '1', 10);
      newLeft = parseInt(m[4] ?? '1', 10);
      currentFile.hunks.push({
        file: currentFile.file,
        header: line,
        from: parseInt(m[1], 10),
        to: parseInt(m[3], 10),
        added: newLeft,
        removed: oldLeft,
        lines: [],
        hash: '',
        functionContext: m[5]?.trim() || undefined,
      });
    }
  }
  for (const f of files) {
    for (const h of f.hunks) {
      h.hash = crypto
        .createHash('sha1')
        .update(f.file + h.header + h.lines.join('\n'))
        .digest('hex')
        .slice(0, 8);
    }
  }
  return files;
};

export const getStagedFilesAndDiff = async (): Promise<{
  files: FileDiff[];
  hasStagedChanges: boolean;
}> => {
  const files = parseDiffFromRaw(await getStagedDiffRaw());
  return { files, hasStagedChanges: files.length > 0 };
};

export type StagedSnapshot = Map<string, string>;

// Every staged path with the exact modes and blobs that would be committed. Comparing two of
// these, rather than HEAD or the whole index, still lets a commit through when somebody else
// sharing the checkout only committed files of their own meanwhile.
export const readStagedSnapshot = async (): Promise<StagedSnapshot> => {
  const { stdout } = await execa('git', [
    'diff',
    '--cached',
    '--raw',
    '-z',
    '--no-abbrev',
    '--no-renames',
    '--no-relative',
    '--ignore-submodules=none',
  ]);
  const fields = stdout.split('\0');
  const snapshot: StagedSnapshot = new Map();
  for (let i = 0; i + 1 < fields.length; i += 2) snapshot.set(fields[i + 1], fields[i]);
  return snapshot;
};

export const diffStagedSnapshots = (before: StagedSnapshot, after: StagedSnapshot): string[] =>
  [...new Set([...before.keys(), ...after.keys()])].filter(
    (path) => before.get(path) !== after.get(path),
  );

const hasCommits = async (): Promise<boolean> => {
  try {
    await execa('git', ['rev-parse', '--verify', '--quiet', 'HEAD']);
    return true;
  } catch {
    return false;
  }
};

// A fresh repository has no history to learn a style from, and `git log` fails
// outright on an unborn branch, so the first commit gets the default profile.
export const getRecentCommitMessages = async (limit: number): Promise<string[]> => {
  if (!(await hasCommits())) return [];
  const log = await git.log({ maxCount: limit });
  return log.all.map((e) => e.message);
};

// Commits run through execa rather than simple-git. simple-git's error-detection plugin
// collapses a failed command into `new GitError(undefined, stdout + stderr)` and discards
// the exit code, but the exit code is what separates a hook refusing the commit (git
// collapses any non-zero hook exit to 1) from git itself failing (128, always with a
// `fatal:` line). Losing that made a working guard read as a fault in this tool.
const GIT_FATAL_EXIT_CODE = 128;
const GIT_FATAL_LINE = /^fatal: /m;

export type CommitFailure = {
  output: string;
  exitCode: number;
  rejectedByHook: boolean;
};

export type CommitResult = { ok: true } | { ok: false; failure: CommitFailure };

const isHookRejection = (exitCode: number, output: string) =>
  exitCode !== GIT_FATAL_EXIT_CODE && !GIT_FATAL_LINE.test(output);

const runCommit = async (args: string[]): Promise<CommitResult> => {
  try {
    await execa('git', ['commit', ...args]);
    return { ok: true };
  } catch (e: any) {
    // No exit code means git never ran (missing binary, spawn failure) — a genuine fault,
    // so let it propagate rather than dressing it up as a rejected commit.
    if (typeof e?.exitCode !== 'number') throw e;
    // git forwards a hook's stdout onto its own stderr, so stderr carries the whole hook
    // report; stdout is appended only for the rare git message that lands there.
    const output = [e.stderr, e.stdout].filter(Boolean).join('\n').trimEnd();
    return {
      ok: false,
      failure: {
        output,
        exitCode: e.exitCode,
        rejectedByHook: isHookRejection(e.exitCode, output),
      },
    };
  }
};

export const createCommit = async (title: string, body?: string): Promise<CommitResult> =>
  runCommit(['-m', body ? [title, body].join('\n\n') : title]);

// `--only` with no path changes the message alone; without it, anything staged would be
// folded into the commit as well.
export const amendCommit = async (message: string): Promise<CommitResult> =>
  runCommit(['--amend', '--only', '-m', message]);

// Helpers for multi-commit split staging
export const resetIndex = async () => {
  await git.reset(['--mixed']);
};

export const stageFiles = async (files: string[]) => {
  if (!files.length) return;
  await git.add(files);
};

export const getStagedFiles = async (): Promise<string[]> => {
  const status = await git.status();
  return [...status.staged, ...status.renamed.map((r) => r.to)];
};

// Extract ticket prefix(es) from branch name (e.g., "SHOP-1234/feature" -> "SHOP-1234")
// Multiple prefixes are joined with " / " to match the conventional commit format.
const BRANCH_TICKET_RE = /^((?:[A-Z][A-Z0-9]+-\d+)(?:\/(?:[A-Z][A-Z0-9]+-\d+))*)(?:\/|$)/;

export const getBranchTicketPrefix = async (cwd?: string): Promise<string | null> => {
  try {
    const g = cwd ? openGit(cwd) : git;
    const branch = (await g.revparse(['--abbrev-ref', 'HEAD'])).trim();
    const match = branch.match(BRANCH_TICKET_RE);
    if (match) {
      return match[1].replace(/\//g, ' / ');
    }
  } catch {
    // Ignore errors (not a git repo, etc.)
  }
  return null;
};
