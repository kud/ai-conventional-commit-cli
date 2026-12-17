import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execa } from 'execa';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readListeningLine } from '../src/model/opencode-server.js';
import { CLI_COMMAND, createSandbox, type Sandbox } from './helpers/sandbox.js';

const CLI_TIMEOUT_MS = 30_000;
const FROM_USER = 'example';

describe('readListeningLine', () => {
  it.each([
    ['opencode server listening on http://127.0.0.1:41', { url: 'http://127.0.0.1:41', api: 1 }],
    ['server listening on http://127.0.0.1:41', { url: 'http://127.0.0.1:41', api: 2 }],
    ['server password made-up', null],
    ['see https://example.com/docs', null],
  ])('%s', (line, expected) => expect(readListeningLine(line, 41)).toEqual(expected));

  it('refuses a server that is up but unknown', () => {
    expect(() => readListeningLine('ready at http://127.0.0.1:41', 41)).toThrow(/not supported/);
  });
});

// A stand-in for `opencode serve`, answering as each version does. It records what it was sent.
const FAKE_OPENCODE = `
const http = require('node:http');
const fs = require('node:fs');
const { FAKE_MODE: mode, FAKE_SEEN: seen } = process.env;
const port = Number(process.argv.find((a) => a.startsWith('--port=')).slice(7));
const auth = 'Basic ' + Buffer.from('opencode:' + process.env.OPENCODE_PASSWORD).toString('base64');
const plan = { commits: [{ title: 'feat(app): from opencode', body: '', score: 80 }] };
let asked = 0;
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c)).on('end', () => {
    const send = (status, value) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (req.headers.authorization !== auth) return send(401, { _tag: 'UnauthorizedError', message: 'no' });
    const fromUser = [process.env.OPENCODE_PASSWORD, process.env.OPENCODE_SERVER_PASSWORD].includes('${FROM_USER}');
    fs.appendFileSync(seen, JSON.stringify({ url: req.url, cwd: process.cwd(), body, fromUser }) + '\\n');
    if (mode === 'v1') {
      if (req.url.endsWith('/message')) return send(200, { info: { structured: plan }, parts: [] });
      return send(200, { id: 'ses_1' });
    }
    if (mode === 'no-route') return send(404, {});
    if (mode === 'no-model' || ++asked <= 2)
      return send(404, { _tag: 'ModelNotFoundError', message: 'Model not found: fake/one' });
    send(200, { data: { text: JSON.stringify(plan) } });
  });
}).listen(port, '127.0.0.1', () => {
  const lead = { v1: 'opencode server listening on', unknown: 'ready at' }[mode] || 'server listening on';
  process.stdout.write(lead + ' http://127.0.0.1:');
  setTimeout(() => process.stdout.write(port + '\\n'), 50);
});
`;

describe('OpenCode models', () => {
  let box: Sandbox;
  let seen: string;

  beforeEach(async () => {
    box = await createSandbox();
    seen = join(box.root, 'seen.jsonl');
    const script = join(box.root, 'fake-opencode.cjs');
    writeFileSync(script, FAKE_OPENCODE);
    const bin = join(box.root, 'bin', 'opencode');
    writeFileSync(bin, `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`);
    chmodSync(bin, 0o755);
    box.write('app.js', 'second\n');
    await box.git('add', '-A');
  });
  afterEach(() => box.cleanup());

  const run = (mode: string, extraEnv: Record<string, string> = {}) =>
    execa(CLI_COMMAND[0], [...CLI_COMMAND.slice(1), '--yes', '-m', 'fake/one'], {
      cwd: box.repo,
      stdin: 'ignore',
      reject: false,
      extendEnv: false,
      env: { ...box.env(), FAKE_MODE: mode, FAKE_SEEN: seen, ...extraEnv },
    });

  const requests = () =>
    existsSync(seen)
      ? readFileSync(seen, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : [];

  it.each(['v1', 'v2'])(
    'commits with %s, under a password of its own',
    async (mode) => {
      const { exitCode, stdout, stderr } = await run(mode, {
        OPENCODE_PASSWORD: FROM_USER,
        OPENCODE_SERVER_PASSWORD: FROM_USER,
        OPENCODE_SERVER_USERNAME: FROM_USER,
      });
      expect(stderr).toBe('');
      expect(exitCode).toBe(0);
      expect(stdout).toContain('feat(app): from opencode');
      expect(requests().at(-1).body).toContain('+second');
      expect(requests().at(-1).fromUser).toBe(false);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'asks v2 for text only, from outside the repository',
    async () => {
      await run('v2');
      const last = requests().at(-1);
      expect(last.url).toBe('/api/experimental/generate/text');
      expect(Object.keys(JSON.parse(last.body)).sort()).toEqual(['model', 'prompt']);
      expect(JSON.parse(last.body).model).toEqual({ providerID: 'fake', id: 'one' });
      expect(last.cwd).not.toContain(box.root);
    },
    CLI_TIMEOUT_MS,
  );

  it.each([
    ['unknown', /this version of it is not supported/],
    ['no-route', /This version of OpenCode cannot generate text/],
  ])(
    'fails at once when it cannot talk to it (%s)',
    async (mode, message) => {
      const startedAt = Date.now();
      const { exitCode, stderr } = await run(mode);
      expect(exitCode).toBe(1);
      expect(stderr).toMatch(message);
      expect(Date.now() - startedAt).toBeLessThan(10_000);
    },
    CLI_TIMEOUT_MS,
  );

  it(
    'says so when the model does not exist',
    async () => {
      const { exitCode, stderr } = await run('no-model');
      expect(exitCode).toBe(1);
      expect(stderr).toContain('Calling model failed: OpenCode: Model not found: fake/one');
    },
    CLI_TIMEOUT_MS,
  );
});
