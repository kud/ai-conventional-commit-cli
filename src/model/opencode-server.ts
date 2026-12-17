import { randomBytes } from 'node:crypto';

const PROVIDERS_LOAD_MS = 5_000;
const RETRY_EVERY_MS = 250;

// Made up for one run and given to our own server only, so that nothing else on this machine
// can use it. Whatever password the user set for their own OpenCode is neither read nor used.
export const oneOffAccess = () => {
  const password = randomBytes(24).toString('hex');
  return {
    // The first name is OpenCode 2's, the other two are OpenCode 1's.
    env: {
      OPENCODE_PASSWORD: password,
      OPENCODE_SERVER_PASSWORD: password,
      OPENCODE_SERVER_USERNAME: 'opencode',
    },
    headers: {
      Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`,
    },
  };
};

export type ListeningServer = { url: string; api: 1 | 2 };

// OpenCode 1 says "opencode server listening on <url>", OpenCode 2 "server listening on <url>".
// Any other line with our address means a server that is up and that we do not know how to
// talk to, which is worth saying at once rather than after the whole startup timeout.
export const readListeningLine = (line: string, port: number): ListeningServer | null => {
  const match = /^(opencode )?server listening on\s+(https?:\/\/\S+)/.exec(line);
  if (match) return { url: match[2], api: match[1] ? 1 : 2 };
  if (new RegExp(`https?://\\S+:${port}\\b`).test(line)) {
    throw new Error(
      'OpenCode started, but this version of it is not supported. Use a claude/* or codex/* model, or another version of OpenCode.',
    );
  }
  return null;
};

type GenerateOptions = {
  url: string;
  headers: Record<string, string>;
  providerID: string;
  modelID: string;
  prompt: string;
  signal: AbortSignal;
  providersLoadMs?: number;
};

// OpenCode 2's plain text generation: no session is kept and the model gets no tools.
export const generateText = async ({
  url,
  headers,
  providerID,
  modelID,
  prompt,
  signal,
  providersLoadMs = PROVIDERS_LOAD_MS,
}: GenerateOptions): Promise<string> => {
  const giveUpAt = Date.now() + providersLoadMs;

  while (true) {
    const response = await fetch(new URL('/api/experimental/generate/text', url), {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ prompt, model: { providerID, id: modelID } }),
      signal,
    });
    const answer: any = await response.json().catch(() => null);

    if (response.ok && typeof answer?.data?.text === 'string') return answer.data.text;

    // The server answers before its providers are loaded, and knows no model until then.
    const unknownModel = ['ModelNotFoundError', 'ProviderNotFoundError'].includes(answer?._tag);
    if (unknownModel && Date.now() < giveUpAt) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_EVERY_MS));
      signal.throwIfAborted();
      continue;
    }
    if (response.status === 404 && !answer?._tag) {
      throw new Error(
        'This version of OpenCode cannot generate text the way this tool asks for it. Use a claude/* or codex/* model, or another version of OpenCode.',
      );
    }
    throw new Error(
      answer?.message
        ? `OpenCode: ${answer.message}`
        : `OpenCode gave an unexpected answer (HTTP ${response.status}).`,
    );
  }
};
