import { z } from 'zod';
import { createServer, type AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ChildProcess } from 'node:child_process';
import { createOpencodeClient } from '@opencode-ai/sdk/v2';
import Anthropic from '@anthropic-ai/sdk';
import chalk from 'chalk';
import { killTree, modelTimeoutMs, runModelProcess, spawnModelProcess } from './child.js';
import {
  generateText,
  oneOffAccess,
  readListeningLine,
  type ListeningServer,
} from './opencode-server.js';

const pTag = chalk.dim('[ai-cc]') + chalk.cyan('[provider]');
const pdbg = (msg: string, pairs: Record<string, unknown> = {}) => {
  const kvStr = Object.entries(pairs)
    .map(([k, v]) => chalk.dim(k + '=') + chalk.yellow(String(v)))
    .join(' ');
  console.error(pTag, chalk.white(msg), kvStr || '');
};

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface Provider {
  name(): string;
  warmup(): void;
  close(): Promise<void>;
  chat(
    messages: ChatMessage[],
    opts?: { maxTokens?: number; temperature?: number },
  ): Promise<string>;
}

// Clipanion prints an error carrying this marker as plain usage text and takes the
// heading from `name`; without both, a misconfiguration surfaces as "Internal Error"
// plus a stack trace. Importing its UsageError instead would pull the CLI framework
// into the model layer, and clipanion's ESM build then fails to resolve when the
// tests import this module.
const configError = (message: string) =>
  Object.assign(new Error(message), {
    name: 'ConfigurationError',
    clipanion: { type: 'usage' as const },
  });

export const validateModel = (model: string | undefined): string => {
  if (!model) {
    throw configError(
      'No model configured. Set one with any of:\n' +
        '  ai-conventional-commit --model claude/sonnet\n' +
        '  export AICC_MODEL=claude/sonnet\n' +
        '  ai-conventional-commit config set model claude/sonnet',
    );
  }

  if (!model.includes('/')) {
    throw configError(
      `Invalid model format "${model}". Expected "provider/model" (e.g. github-copilot/claude-sonnet-4.6, anthropic/claude-sonnet-4-6, claude/sonnet, codex/gpt-5.5).`,
    );
  }

  if (model.startsWith('anthropic/') && !process.env.ANTHROPIC_API_KEY) {
    throw configError(
      `Model "${model}" uses the Anthropic SDK but ANTHROPIC_API_KEY is not set.\n` +
        `Set it with: export ANTHROPIC_API_KEY=sk-ant-...`,
    );
  }

  return model;
};

export const createProvider = (model: string | undefined): Provider => {
  const resolved = validateModel(model);
  if (resolved.startsWith('claude/')) return new ClaudeCliProvider(resolved);
  if (resolved.startsWith('codex/')) return new CodexCliProvider(resolved);
  if (resolved.startsWith('anthropic/')) return new AnthropicProvider(resolved);
  return new OpenCodeProvider(resolved);
};

const gracefulKill = (proc: ChildProcess): Promise<void> => {
  if (proc.exitCode !== null || !proc.pid) return Promise.resolve();

  return new Promise<void>((resolve) => {
    const onExit = () => {
      clearTimeout(timer);
      resolve();
    };
    proc.once('exit', onExit);

    killTree(proc, 'SIGTERM');

    const timer = setTimeout(() => {
      proc.off('exit', onExit);
      proc.once('exit', () => resolve());
      killTree(proc, 'SIGKILL');
    }, 1000);
  });
};

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', (err) => {
      server.close();
      reject(err);
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

interface WarmContext {
  server: ListeningServer;
  // OpenCode 1 only: version 2 generates text without a session.
  session?: { client: ReturnType<typeof createOpencodeClient>; id: string };
}

export class OpenCodeProvider implements Provider {
  private warmPromise: Promise<WarmContext> | null = null;
  private ac = new AbortController();
  private readonly access = oneOffAccess();
  private readonly timeoutMs: number;
  private readonly startupTimeoutMs: number;
  private readonly debug: boolean;
  private serverProc: ChildProcess | null = null;
  private abortTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private model: string) {
    this.timeoutMs = modelTimeoutMs();
    this.startupTimeoutMs = parseInt(process.env.AICC_OPENCODE_STARTUP_TIMEOUT_MS || '30000', 10);
    this.debug = process.env.AICC_DEBUG === 'true';
    this.abortTimer = setTimeout(() => this.ac.abort(), this.timeoutMs);
    this.abortTimer.unref?.();
  }

  async close(): Promise<void> {
    if (this.abortTimer) {
      clearTimeout(this.abortTimer);
      this.abortTimer = null;
    }
    if (this.serverProc) {
      await gracefulKill(this.serverProc);
      this.serverProc = null;
    }
    this.ac.abort();
    this.warmPromise?.catch(() => {});
  }

  name() {
    return 'opencode';
  }

  warmup(): void {
    if (!this.warmPromise) {
      this.warmPromise = this._startServer();
      // Mark the promise handled so an early startup failure never surfaces as an
      // unhandled rejection. The real error still propagates to chat()/close()
      // callers that await this.warmPromise.
      this.warmPromise.catch(() => {});
    }
  }

  private async _startServer(): Promise<WarmContext> {
    if (this.debug) pdbg('starting opencode server');

    // Isolate opencode from the user's global MCP config by pointing
    // XDG_CONFIG_HOME to a temp dir with a minimal (MCP-free) config.
    const isolatedDir = join(tmpdir(), `aicc-${process.pid}`, 'opencode');
    mkdirSync(isolatedDir, { recursive: true });
    writeFileSync(join(isolatedDir, 'config.json'), '{"mcp":{}}');

    const port = await findFreePort();

    const originalXDG = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = join(tmpdir(), `aicc-${process.pid}`);

    const proc = spawnModelProcess(
      'opencode',
      ['serve', `--hostname=127.0.0.1`, `--port=${port}`],
      {
        // Away from the repository: it can read files, and the prompt is all it may see.
        cwd: isolatedDir,
        env: {
          ...process.env,
          ...this.access.env,
          OPENCODE_CONFIG_CONTENT: JSON.stringify({ mcp: {} }),
        },
      },
    );

    this.serverProc = proc;

    // Restore env immediately — the child already captured it at spawn time.
    if (originalXDG === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = originalXDG;

    const server = await new Promise<ListeningServer>((resolve, reject) => {
      const id = setTimeout(
        () =>
          reject(
            new Error(
              `Timeout waiting for opencode server after ${this.startupTimeoutMs / 1000}s. ` +
                `Set AICC_OPENCODE_STARTUP_TIMEOUT_MS to increase it (e.g. export AICC_OPENCODE_STARTUP_TIMEOUT_MS=60000).`,
            ),
          ),
        this.startupTimeoutMs,
      );
      let output = '';
      proc.stdout?.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        // The last piece may be half a line, and so half an address.
        for (const line of output.split('\n').slice(0, -1)) {
          try {
            const listening = readListeningLine(line, port);
            if (!listening) continue;
            clearTimeout(id);
            resolve(listening);
          } catch (error) {
            clearTimeout(id);
            reject(error);
          }
          return;
        }
      });
      proc.stderr?.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });
      proc.on('exit', (code) => {
        clearTimeout(id);
        reject(new Error(`Server exited with code ${code}\n${output}`));
      });
      proc.on('error', (err) => {
        clearTimeout(id);
        reject(err);
      });
      this.ac.signal.addEventListener('abort', () => {
        clearTimeout(id);
        killTree(proc, 'SIGKILL');
        reject(new Error('Aborted'));
      });
    });

    if (this.debug) pdbg('server ready', { url: server.url, api: server.api });
    if (server.api === 2) return { server };

    const client = createOpencodeClient({ baseUrl: server.url, headers: this.access.headers });

    if (this.debug) {
      const mcpStatusResult = await client.mcp.status();
      pdbg('mcp status', { status: JSON.stringify(mcpStatusResult.data) });
    }

    const sessionResult = await client.session.create({ title: 'aicc' });
    if (!sessionResult.data) {
      const errMsg =
        (sessionResult.error as any)?.message ?? JSON.stringify(sessionResult.error) ?? 'unknown';
      throw new Error(`Failed to create opencode session: ${errMsg}`);
    }

    if (this.debug) pdbg('session created', { id: sessionResult.data.id });

    return { server, session: { client, id: sessionResult.data.id } };
  }

  async chat(messages: ChatMessage[], _opts?: { maxTokens?: number; temperature?: number }) {
    const mockMode = process.env.AICC_DEBUG_PROVIDER === 'mock';

    if (mockMode) {
      if (this.debug) pdbg('mock mode — returning deterministic response');
      return JSON.stringify({
        commits: [
          {
            title: 'chore: mock commit from provider',
            body: '',
            score: 80,
            reasons: ['mock mode'],
          },
        ],
        meta: { splitRecommended: false },
      });
    }

    const userAggregate = messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');
    const fullPrompt = `Generate high-quality commit message candidates based on the staged git diff.\n\nContext:\n${userAggregate}`;

    const slashIdx = this.model.indexOf('/');
    const providerID = slashIdx !== -1 ? this.model.slice(0, slashIdx) : this.model;
    const modelID = slashIdx !== -1 ? this.model.slice(slashIdx + 1) : this.model;

    const start = Date.now();

    try {
      const ctx = await (this.warmPromise ?? this._startServer());

      if (this.debug) {
        pdbg('sending prompt', { model: this.model, promptChars: fullPrompt.length });
      }

      if (!ctx.session) {
        return await generateText({
          url: ctx.server.url,
          headers: this.access.headers,
          providerID,
          modelID,
          prompt: fullPrompt,
          signal: this.ac.signal,
        });
      }

      const result = await ctx.session.client.session.prompt({
        sessionID: ctx.session.id,
        model: { providerID, modelID },
        format: {
          type: 'json_schema',
          schema: COMMIT_PLAN_JSON_SCHEMA,
        },
        parts: [{ type: 'text', text: fullPrompt }],
      });

      if (this.debug) {
        const elapsed = Date.now() - start;
        pdbg('response received', {
          model: this.model,
          elapsedMs: elapsed,
          promptChars: fullPrompt.length,
        });
        pdbg('result.data', { json: JSON.stringify(result.data, null, 2) });
        if (result.error) pdbg('result.error', { json: JSON.stringify(result.error, null, 2) });
      }

      if (!result.data) {
        const error = result.error as any;
        const errMsg =
          error?.data?.message ?? error?.message ?? JSON.stringify(error) ?? 'no data returned';
        const errRef = error?.data?.ref;
        throw new Error(`opencode prompt failed: ${errMsg}${errRef ? ` (ref: ${errRef})` : ''}`);
      }

      const info = (result.data as any)?.info;
      const structured = info?.structured;

      if (structured == null) {
        if (this.debug) pdbg('no structured output', { info: JSON.stringify(info, null, 2) });

        const err = info?.error;
        if (err) throw new Error(`Model error: ${JSON.stringify(err)}`);

        // Some models return text instead of structured output — try to extract JSON from it.
        const textPart: string | undefined = Array.isArray(info?.parts)
          ? info.parts.find((p: any) => p.type === 'text')?.text
          : undefined;
        if (textPart) {
          if (this.debug)
            pdbg('no structured field — falling back to text extraction', {
              chars: textPart.length,
            });
          return textPart;
        }

        throw new Error(
          'No structured output in response.' +
            (this.debug
              ? ` result.data=${JSON.stringify(result.data)}`
              : ' Re-run with AICC_DEBUG=true for the full response.'),
        );
      }

      return JSON.stringify(structured);
    } catch (e: any) {
      if (this.ac.signal.aborted) {
        throw new Error(`Model call timed out after ${this.timeoutMs}ms`, { cause: e });
      }
      if (this.debug) pdbg(chalk.red('call failed'), { error: e.message });
      throw new Error(e.message || 'opencode SDK call failed', { cause: e });
    }
  }
}

const parseResultEnvelope = (raw: string): any | null => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

// A commit message needs the prompt and nothing else. Without these flags every
// call booted the user's whole Claude Code setup: each configured MCP server,
// plugins, hooks, skills and CLAUDE.md, about 33k tokens of context and several
// seconds per commit. `--bare` would be simpler but reads no OAuth credentials,
// so it fails for subscription users. The caller also runs it from a temp dir
// so no project CLAUDE.md or git status is picked up.
export function buildClaudeCliArgs(modelAlias: string): string[] {
  return [
    '-p',
    '--output-format',
    'json',
    '--no-session-persistence',
    '--model',
    modelAlias,
    '--strict-mcp-config',
    '--setting-sources',
    '',
    '--tools',
    '',
    '--disable-slash-commands',
    '--system-prompt',
    'You write git commit messages. Follow the instructions in the prompt and reply with exactly the output it asks for.',
  ];
}

// Claude Code thinks by default, which multiplied haiku's output ~10x for a few
// lines of JSON (measured: 490 output tokens and 5.7s API time, against 40 and
// 0.8s without). The telemetry and update checks it skips here cost ~1s of
// startup on every commit.
export function buildClaudeCliEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...base,
    MAX_THINKING_TOKENS: '0',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
}

export class ClaudeCliProvider implements Provider {
  private readonly modelAlias: string;
  private readonly debug: boolean;

  constructor(model: string = 'claude/sonnet') {
    const slashIdx = model.indexOf('/');
    this.modelAlias = slashIdx !== -1 ? model.slice(slashIdx + 1) : model;
    this.debug = process.env.AICC_DEBUG === 'true';
  }

  name() {
    return 'claude-cli';
  }

  warmup(): void {}

  async close(): Promise<void> {}

  async chat(messages: ChatMessage[], _opts?: { maxTokens?: number; temperature?: number }) {
    if (process.env.AICC_DEBUG_PROVIDER === 'mock') {
      return JSON.stringify({
        commits: [
          {
            title: 'chore: mock commit from provider',
            body: '',
            score: 80,
            reasons: ['mock mode'],
          },
        ],
        meta: { splitRecommended: false },
      });
    }

    const prompt = messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');

    const args = buildClaudeCliArgs(this.modelAlias);

    if (this.debug)
      pdbg('spawning claude cli', { model: this.modelAlias, promptChars: prompt.length });

    const { code, stdout, stderr } = await runModelProcess('claude', args, {
      cwd: tmpdir(),
      env: buildClaudeCliEnv(process.env),
      input: prompt,
    });
    const envelope = parseResultEnvelope(stdout);

    if (envelope?.is_error) throw new Error(`claude cli error: ${envelope.result}`);
    if (code !== 0)
      throw new Error(`claude cli exited with code ${code}: ${stderr || stdout || '(no output)'}`);
    if (!envelope) throw new Error(`Failed to parse claude cli output:\n${stdout}`);

    const result =
      typeof envelope.result === 'string' ? envelope.result : JSON.stringify(envelope.result);
    if (this.debug) pdbg('claude cli response', { resultChars: result.length });
    return result;
  }
}

export class CodexCliProvider implements Provider {
  private readonly modelAlias: string;
  private readonly debug: boolean;

  constructor(model: string = 'codex/gpt-5.5') {
    const slashIdx = model.indexOf('/');
    this.modelAlias = slashIdx !== -1 ? model.slice(slashIdx + 1) : model;
    this.debug = process.env.AICC_DEBUG === 'true';
  }

  name() {
    return 'codex-cli';
  }

  warmup(): void {}

  async close(): Promise<void> {}

  async chat(messages: ChatMessage[], _opts?: { maxTokens?: number; temperature?: number }) {
    if (process.env.AICC_DEBUG_PROVIDER === 'mock') {
      return JSON.stringify({
        commits: [
          {
            title: 'chore: mock commit from provider',
            body: '',
            score: 80,
            reasons: ['mock mode'],
          },
        ],
        meta: { splitRecommended: false },
      });
    }

    const prompt = messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');

    // `codex exec` is an agent whose stdout is a live trace, not a clean result,
    // so `--output-last-message` writes only the final message to a file and we
    // read the answer from disk. We deliberately do NOT pass `--output-schema`:
    // it feeds OpenAI strict structured outputs, which reject our shared schema
    // (they require additionalProperties:false on every object). Instead we rely
    // on the system prompt's embedded schema + "Return ONLY the JSON object",
    // exactly as the `claude` provider does, and let extractJSON parse it.
    // read-only + ephemeral keep it a pure completion that never writes or persists.
    const dir = join(tmpdir(), `codex-aicc-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const outPath = join(dir, 'last-message.txt');

    const args = [
      'exec',
      '--model',
      this.modelAlias,
      '--sandbox',
      'read-only',
      '--skip-git-repo-check',
      '--ephemeral',
      '--color',
      'never',
      '--output-last-message',
      outPath,
      '-', // read the prompt from stdin
    ];

    if (this.debug)
      pdbg('spawning codex cli', { model: this.modelAlias, promptChars: prompt.length });

    try {
      // stdout is the agent's live trace, ignored in favour of --output-last-message.
      // From its own empty folder: it can read files, and the prompt is all it may see.
      const { code, stderr } = await runModelProcess('codex', args, { cwd: dir, input: prompt });
      if (code !== 0) throw new Error(`codex cli exited with code ${code}: ${stderr}`);

      let result: string;
      try {
        result = readFileSync(outPath, 'utf8').trim();
      } catch (e: any) {
        throw new Error(`Failed to read codex cli output: ${e.message}\n${stderr}`, { cause: e });
      }
      if (!result) throw new Error(`codex cli produced no final message.\n${stderr}`);
      if (this.debug) pdbg('codex cli response', { resultChars: result.length });
      return result;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

export class AnthropicProvider implements Provider {
  private readonly modelID: string;
  private readonly debug: boolean;
  private readonly client: Anthropic;

  constructor(model: string) {
    const slashIdx = model.indexOf('/');
    this.modelID = slashIdx !== -1 ? model.slice(slashIdx + 1) : model;
    this.debug = process.env.AICC_DEBUG === 'true';
    this.client = new Anthropic();
  }

  name() {
    return 'anthropic';
  }

  warmup(): void {}

  async close(): Promise<void> {}

  async chat(messages: ChatMessage[], opts?: { maxTokens?: number }) {
    if (process.env.AICC_DEBUG_PROVIDER === 'mock') {
      return JSON.stringify({
        commits: [
          {
            title: 'chore: mock commit from provider',
            body: '',
            score: 80,
            reasons: ['mock mode'],
          },
        ],
        meta: { splitRecommended: false },
      });
    }

    const systemMsg = messages.find((m) => m.role === 'system');
    const conversationMsgs = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    if (this.debug) pdbg('anthropic call', { model: this.modelID, msgs: conversationMsgs.length });

    const response = await this.client.messages.create({
      model: this.modelID,
      max_tokens: opts?.maxTokens ?? 1024,
      system: systemMsg?.content,
      messages: conversationMsgs,
    });

    const text = response.content.find((b) => b.type === 'text')?.text ?? '';

    if (this.debug) pdbg('anthropic response', { chars: text.length });

    return text;
  }
}

const CommitSchema = z.object({
  title: z.string().min(5).max(150),
  body: z.string().optional().default(''),
  score: z.number().min(0).max(100),
  reasons: z.array(z.string()).optional().default([]),
  files: z.array(z.string()).optional().default([]),
});

export const PlanSchema = z.object({
  commits: z.array(CommitSchema).min(1),
  meta: z
    .object({
      splitRecommended: z.boolean().optional(),
    })
    .optional(),
});

export type CommitPlan = z.infer<typeof PlanSchema>;

const COMMIT_PLAN_JSON_SCHEMA = {
  type: 'object',
  required: ['commits'],
  properties: {
    commits: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['title', 'score'],
        properties: {
          title: { type: 'string' },
          body: { type: 'string' },
          score: { type: 'number', minimum: 0, maximum: 100 },
          files: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    meta: {
      type: 'object',
      properties: {
        splitRecommended: { type: 'boolean' },
      },
    },
  },
};

export const extractJSON = (raw: string): CommitPlan => {
  const trimmed = raw.trim();
  let jsonText: string | null = null;
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    jsonText = trimmed;
  } else {
    const match = raw.match(/\{[\s\S]*\}$/m);
    if (match) jsonText = match[0];
  }
  if (!jsonText) throw new Error('No JSON object detected.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid JSON parse');
  }
  return PlanSchema.parse(parsed);
};
