import { holdsEnvContent } from './env-files.js';
import type { DiffHunk, FileDiff } from './types.js';

export const PLACEHOLDER = '[secret removed]';

export type SecretFinding = {
  file: string;
  line: number;
  kind: string;
  // A known format, as opposed to a value that only sits where a secret would.
  certain: boolean;
};

type Rule = { kind: string; certain: boolean; pattern: RegExp };

// No rule may start with an open-ended repeat: on a long minified line that turns quadratic.
const TOKEN_RULES: Rule[] = (
  [
    ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/g],
    ['GitLab token', /\bglpat-[\w-]{20,}/g],
    ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
    ['Slack token', /\bxox[abeoprs]-[\w-]{20,}/g],
    ['Slack webhook', /\bhooks\.slack\.com\/services\/T\w+\/B\w+\/\w{16,}/g],
    ['Anthropic key', /\bsk-ant-[\w-]{20,}/g],
    ['OpenAI key', /\bsk-(?:(?:proj|svcacct|admin)-[\w-]{20,}|[A-Za-z0-9]{48}\b)/g],
    ['Stripe live key', /\b[sr]k_live_[A-Za-z0-9]{20,}/g],
    ['Google API key', /\bAIza[\w-]{35}/g],
    ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/g],
    ['PyPI token', /\bpypi-[\w-]{50,}/g],
    ['SendGrid key', /\bSG\.[\w-]{22}\.[\w-]{43}/g],
    ['Hugging Face token', /\bhf_[A-Za-z0-9]{34}\b/g],
  ] as const
).map(([kind, pattern]) => ({ kind, pattern, certain: true }));

// Only the named group is the value, so that the rest of the line still tells the model
// what changed.
const NAME = String.raw`(?:passw(?:or)?d|passphrase|secret|token|credentials?|(?:api|access|private|secret)[_-]?key)["'\x60]?`;
const UNQUOTED = String.raw`(?<value>[^\s"'\x60(){}[\]<>,;&]{6,})(?=$|[\s&"'\x60])`;

const GUESS_RULES: Rule[] = (
  [
    [
      'possible password or key',
      new RegExp(String.raw`${NAME}\s*(?:=>|:=|=|:)\s*(["'\x60])(?<value>[^\s"'\x60]{6,})\1`, 'gi'),
    ],
    ['possible password or key', new RegExp(`${NAME}=${UNQUOTED}`, 'gi')],
    // YAML. Plain letters after the colon are more likely a type: `token: AccessToken`.
    [
      'possible password or key',
      new RegExp(String.raw`${NAME}:\s+(?=\S*[\d!@#$%^*])${UNQUOTED}`, 'gi'),
    ],
    ['possible password in a URL', /:\/\/[^\s:/@"']{0,100}:(?<value>[^\s:/@"']{3,200})@/g],
    ['possible access token', /\bBearer\s+(?<value>[\w.~+/=-]{20,})/g],
    ['possible access token', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g],
  ] as const
).map(([kind, pattern]) => ({ kind, pattern, certain: false }));

// Stand-ins and references to a value kept elsewhere, not the value itself.
const NOT_A_VALUE =
  /^(?:[$%<{[*]|\.{3}|x{3}|(?:your|example|changeme|placeholder|redacted|dummy|fake)|(?:string|number|boolean|undefined|optional|required|unknown)\b|(?:process|import|os|env|config|props|this|self|secrets|vars|var|local|data)\.)/i;
const MEMBER_ACCESS = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+$/;
const MIN_DISTINCT_CHARS = 8;

const isStandIn = (rule: Rule, value: string): boolean =>
  rule.certain
    ? /EXAMPLE/i.test(value) || new Set(value.slice(-16)).size < MIN_DISTINCT_CHARS
    : NOT_A_VALUE.test(value) || MEMBER_ACCESS.test(value);

type Match = Pick<SecretFinding, 'kind' | 'certain'>;

const redactLine = (line: string): { text: string; matches: Match[] } => {
  const matches: Match[] = [];
  let text = line;
  for (const rule of [...TOKEN_RULES, ...GUESS_RULES]) {
    text = text.replace(rule.pattern, (whole: string, ...rest: unknown[]) => {
      const groups = rest.at(-1);
      const value =
        typeof groups === 'object' && groups ? (groups as Record<string, string>).value : whole;
      if (isStandIn(rule, value)) return whole;
      matches.push({ kind: rule.kind, certain: rule.certain });
      const at = whole.lastIndexOf(value);
      return whole.slice(0, at) + PLACEHOLDER + whole.slice(at + value.length);
    });
  }
  return { text, matches };
};

const KEY_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
// What surrounds the marker lines of a real key. Code that merely mentions them has none.
const KEY_MATERIAL =
  /^(?:\\[rn]|["'\x60\s,+])*(?:[A-Za-z0-9+/=]{16,}|Proc-Type:|Version:|Comment:)/;

type RedactedLine = { text: string; matches: Match[]; inKey: boolean; opensKey: boolean };

// A hunk can open in the middle of a key, whose end is then the first marker in it.
const startsInsideKey = (lines: string[]): boolean => {
  const first = lines.findIndex((line) => KEY_BEGIN.test(line) || KEY_END.test(line));
  return (
    first > 0 &&
    !KEY_BEGIN.test(lines[first]) &&
    lines.slice(Math.max(0, first - 3), first).some((line) => KEY_MATERIAL.test(line))
  );
};

const redactLines = (lines: string[]): RedactedLine[] => {
  let inKey = startsInsideKey(lines);

  return lines.map((line, i) => {
    if (inKey) {
      inKey = !KEY_END.test(line);
      return { text: PLACEHOLDER, matches: [], inKey: true, opensKey: false };
    }
    const begin = KEY_BEGIN.exec(line);
    if (begin) {
      const after = line.slice(begin.index + begin[0].length);
      if ([after, ...lines.slice(i + 1, i + 3)].some((text) => KEY_MATERIAL.test(text))) {
        const end = KEY_END.exec(after);
        inKey = !end;
        const rest = end ? after.slice(end.index + end[0].length) : '';
        const text = line.slice(0, begin.index) + PLACEHOLDER + rest;
        return { text, matches: [], inKey: true, opensKey: true };
      }
    }
    return { ...redactLine(line), inKey: false, opensKey: false };
  });
};

export const redactText = (text: string): string =>
  redactLines(text.split('\n'))
    .map((line) => line.text)
    .join('\n');

// `added` are the secrets this commit would bring in. Those in removed or unchanged lines are
// hidden from the model as well, but the commit does not add them.
export const redactDiff = (
  files: FileDiff[],
): { files: FileDiff[]; added: SecretFinding[]; hiddenElsewhere: number } => {
  const added: SecretFinding[] = [];
  let hiddenElsewhere = 0;

  const redactHunk = (file: string, hunk: DiffHunk): DiffHunk => {
    const signs = hunk.lines.map((line) => line.slice(0, 1));
    const redacted = redactLines(hunk.lines.map((line) => line.slice(1)));
    let line = hunk.to;
    // Reported once per key, on the first added line of it: the marker lines may be unchanged.
    let keyReported = false;

    redacted.forEach(({ matches, inKey, opensKey }, i) => {
      if (!inKey || opensKey) keyReported = false;
      if (signs[i] === '+') {
        added.push(...matches.map((match) => ({ file, line, ...match })));
        if (inKey && !keyReported) {
          added.push({ file, line, kind: 'private key', certain: true });
          keyReported = true;
        }
      } else {
        hiddenElsewhere += matches.length + (opensKey ? 1 : 0);
      }
      if (signs[i] !== '-' && signs[i] !== '\\') line++;
    });

    return {
      ...hunk,
      lines: redacted.map(({ text }, i) => signs[i] + text),
      header: redactText(hunk.header),
      functionContext: hunk.functionContext && redactText(hunk.functionContext),
    };
  };

  const redacted = files.map((file) => {
    const hunks = file.hunks.map((hunk) => redactHunk(file.file, hunk));
    return holdsEnvContent(file)
      ? { ...file, hunks: [], additions: 0, deletions: 0, nameOnly: true }
      : { ...file, hunks };
  });
  return { files: redacted, added, hiddenElsewhere };
};
