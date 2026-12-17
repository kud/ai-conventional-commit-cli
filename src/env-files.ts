import type { FileDiff } from './types.js';

const ENV_FILE = /^\.env(?:\..+)?$/i;
// The ending decides: `.env.local.example` is an example, `.env.example.local` is not.
const EXAMPLE = /\.(?:example|sample|template|dist)$/i;

export const isEnvFile = (path: string): boolean => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return ENV_FILE.test(name) && !EXAMPLE.test(name);
};

// Removing one is fine, and so is renaming it to something else: neither adds it to the history.
export const addedEnvFiles = (files: FileDiff[]): string[] =>
  files.filter((f) => !f.deleted && isEnvFile(f.file)).map((f) => f.file);

// The old name counts too: after a rename, the diff still quotes the original file.
export const holdsEnvContent = (f: FileDiff): boolean =>
  isEnvFile(f.file) || (f.renamedFrom !== undefined && isEnvFile(f.renamedFrom));
