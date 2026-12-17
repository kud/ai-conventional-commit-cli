# Changelog

All notable changes to this project are documented here.

---

## 6.0.1 — 2026-12-17

### Fixes

- OpenCode models work again with OpenCode 2, where every commit failed after 30 seconds. OpenCode 1 still works. With version 2 the model is only asked for text and gets no tools. That request is one OpenCode marks as experimental, so a later version may change it. ([4c47a55](https://github.com/kud/ai-conventional-commit-cli/commit/4c47a557dff639836ce2d60d8026e505b2a8e636))
- If OpenCode starts but is a version this tool cannot talk to, the run now stops at once and says so. ([4c47a55](https://github.com/kud/ai-conventional-commit-cli/commit/4c47a557dff639836ce2d60d8026e505b2a8e636))

---

## 6.0.0 — 2026-12-17

### Breaking Changes

- A commit that adds or changes a `.env` file is now refused, whatever is in it. This covers `.env` and `.env.<anything>`, in any folder. Nothing is sent to the model, nothing is committed, and the message gives the file name and the command to unstage it. To commit it anyway, run again with `--allow-secrets`: the model is then only given the file's name. Examples such as `.env.example` are still accepted, and so is deleting a `.env` file. ([0f8a3d4](https://github.com/kud/ai-conventional-commit-cli/commit/0f8a3d42df4531e8ee9e84d72cbf6fe8d453f099))
- `codex/*` and OpenCode models now run outside your repository, so they cannot open its files by themselves. A Codex or OpenCode config kept inside the repository is no longer read. ([0f8a3d4](https://github.com/kud/ai-conventional-commit-cli/commit/0f8a3d42df4531e8ee9e84d72cbf6fe8d453f099))

---

## 5.0.0 — 2026-12-17

### Breaking Changes

- A commit that adds a private key or a token with a known format is now refused. Nothing is sent to the model, nothing is committed, the staged files stay as they are, and the run exits 1 with the file and line, never the value. To commit it anyway, run again with `--allow-secrets`. Guesses such as `password=` still only give a warning. ([edc0442](https://github.com/kud/ai-conventional-commit-cli/commit/edc0442995bf440d3ec2257ab780f85e476a7c27))
- `split` is switched off, because it could commit changes you had not staged, leave files out, and put them under the wrong message. It now says so, changes nothing and exits 1, and no option turns it back on. Stage each group of changes with `git add` or `git add -p` and commit it on its own. ([e531836](https://github.com/kud/ai-conventional-commit-cli/commit/e53183600d9da99711f26344f1e57c2d48e82eda))

---

## 4.5.0 — 2026-12-16

### Highlights

- Values that look like secrets are now hidden from the model. If the commit adds one, a warning gives the file and line, never the value. It is only a warning: the secret is still in the commit. The privacy page lists what the check cannot see. ([647ca07](https://github.com/kud/ai-conventional-commit-cli/commit/647ca07f05a6c9ec26f4e7c68f6f89c5b8072b79))

### Fixes

- If the staged files change while the message is being written, nothing is committed and the run says which files changed. ([4f36483](https://github.com/kud/ai-conventional-commit-cli/commit/4f3648312ab9a33ba7a011cd688bb050ce58ce92))
- Ctrl-C stops the run and the model at once, and stopping the run any other way no longer leaves the model working behind it. ([c42a9db](https://github.com/kud/ai-conventional-commit-cli/commit/c42a9db1e7c889fe1e8b032cb813b55ef2cb56a9))
- `claude/*` and `codex/*` models now have a time limit: two minutes, or `AICC_MODEL_TIMEOUT_MS`. ([c42a9db](https://github.com/kud/ai-conventional-commit-cli/commit/c42a9db1e7c889fe1e8b032cb813b55ef2cb56a9))
- An Enter pressed while waiting no longer accepts a suggestion you have not seen. ([c42a9db](https://github.com/kud/ai-conventional-commit-cli/commit/c42a9db1e7c889fe1e8b032cb813b55ef2cb56a9))
- Lock files, build output and other generated files are really left out of what the model reads, as the privacy page says. ([8866c35](https://github.com/kud/ai-conventional-commit-cli/commit/8866c353ac5cfef0926f4ccbd0df6c0877e8fc61))
- File names with accents or quotes, and lines starting with `--` or `++`, now reach the model correctly. ([8866c35](https://github.com/kud/ai-conventional-commit-cli/commit/8866c353ac5cfef0926f4ccbd0df6c0877e8fc61))
- A file that only turned into a symlink can be committed. ([8866c35](https://github.com/kud/ai-conventional-commit-cli/commit/8866c353ac5cfef0926f4ccbd0df6c0877e8fc61))
- `reword HEAD` leaves staged work staged instead of adding it to the commit. ([2365e90](https://github.com/kud/ai-conventional-commit-cli/commit/2365e90d16e8cbc0f12d0c6629344bb618298bb5))
- A failed run gives its reason once, without a stack trace. ([2365e90](https://github.com/kud/ai-conventional-commit-cli/commit/2365e90d16e8cbc0f12d0c6629344bb618298bb5))

### Performance

- Runs in a terminal start 0.6 seconds sooner, without the title animation. ([2365e90](https://github.com/kud/ai-conventional-commit-cli/commit/2365e90d16e8cbc0f12d0c6629344bb618298bb5))

---

## 4.4.2 — 2026-12-16

### Fixes

- Answering "No" in `reword` or `refine` now really means no: before, it went ahead anyway, amending the commit or rewriting history. Ctrl-C also counts as no. ([10d4fe8](https://github.com/kud/ai-conventional-commit-cli/commit/10d4fe86d7f1aca57b88fed7dc525472850e7b8e))

<details>
<summary>Internal (7 commits)</summary>

- Dependency updates, weekly grouped update checks, ignored env files and a shared leak check in CI.

</details>

---

## 4.4.1 — 2026-11-18

### Fixes

- Lowercase subjects such as `utf-8:` or `x86-64:` are no longer mistaken for ticket keys, while mixed-case keys like `aBC-1234` are still restored to `ABC-1234`. ([e771437](https://github.com/kud/ai-conventional-commit-cli/commit/e7714376bf13b10af5e9b32bf2c89fdc75ccf509))

### Documentation

- The getting-started guide now lists `-q` and `--verbose` in the flags table. ([8faad28](https://github.com/kud/ai-conventional-commit-cli/commit/8faad28b22fd9bb3bc458011d3ac1bec0b1640dc))

---

## 4.4.0 — 2026-11-12

### Highlights

- New quiet mode prints a single result line after committing, and it is the default when stdout is not a terminal, so scripts and non-interactive runs get clean output. Opt in or out with `-q`/`--quiet`, `--verbose`, `AICC_QUIET` or the `quiet` config key. ([728b6c4](https://github.com/kud/ai-conventional-commit-cli/commit/728b6c40f4bc89156032e3382bae147b0e63829c))
- Failures in quiet mode are still printed in full on stderr, so errors are never silent. ([728b6c4](https://github.com/kud/ai-conventional-commit-cli/commit/728b6c40f4bc89156032e3382bae147b0e63829c))

---

## 4.3.0 — 2026-10-30

### Highlights

- New `AICC_FORCE_SPINNER` setting keeps the live spinner when stderr is not a terminal, for example when a wrapper tees stderr to read failures. ([42f990b](https://github.com/kud/ai-conventional-commit-cli/commit/42f990b9644bf713c5d8ae1b7e2a9d77f42b7986))

### Fixes

- Lowercase ticket keys such as `shop-1234` are now recognised, and a leading gitmoji is moved after the key instead of sitting in front of it. ([63ac5c3](https://github.com/kud/ai-conventional-commit-cli/commit/63ac5c31799c30fa060695e3132c21378241a3b3))

---

## 4.2.3 — 2026-09-30

### Fixes

- Repos with a gitmoji or ticket-key history now get the right commit type and scope, instead of drifting towards a scopeless `chore`. ([f8725bb](https://github.com/kud/ai-conventional-commit-cli/commit/f8725bb6aca20e2a38626c66fe802c179e88113c))

---

## 4.2.2 — 2026-09-30

### Performance

- Commit generation is about a third faster, as the model no longer writes reasoning the tool never used. ([5ef8a82](https://github.com/kud/ai-conventional-commit-cli/commit/5ef8a82d60c8e2f111a642f944f199e73ed0b8ba))

---

## 4.2.1 — 2026-09-30

### Fixes

- The first commit in a brand-new repository no longer crashes. ([a5604d8](https://github.com/kud/ai-conventional-commit-cli/commit/a5604d851b115f52b6f8c9e74836f0a462fc84b6))
- Gitmoji like `♻️` and `⚡️` no longer get split in two with a stray `chore:` wedged in the gap ([#7](https://github.com/kud/ai-conventional-commit-cli/issues/7)). ([13e3e58](https://github.com/kud/ai-conventional-commit-cli/commit/13e3e58a7d4cb6e67ea6d53108635643dd4cc24a))

---

## 4.2.0 — 2026-09-30

### Highlights

- Commit generation through the Claude CLI provider is about four times faster: a full commit on a one-file diff dropped from roughly 16.5s to roughly 4.1s. The provider used to launch `claude -p` with your entire Claude Code setup, meaning every MCP server, plugin, hook and skill, your `CLAUDE.md` and the default system prompt (around 33k tokens of context), with extended thinking on by default. It now runs with `--strict-mcp-config --setting-sources "" --tools "" --disable-slash-commands`, a short `--system-prompt`, the OS temp directory as its working directory (so no project `CLAUDE.md` or git status leaks in), and `MAX_THINKING_TOKENS=0` plus `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`. Haiku output on the same diff fell from about 490 tokens to about 40. `--bare` was deliberately avoided because it ignores OAuth and would break subscription users. ([f2c233d](https://github.com/kud/ai-conventional-commit-cli/commit/f2c233d9ec4d2ad26ec772a133d2ce1ee6367638))
- New opt-in `ticketFromBranch` setting (`AICC_TICKET_FROM_BRANCH`) that prepends the tracker key found in your branch name to the generated commit title, so `SHOP-1234/add-cart` yields `SHOP-1234: ✨ feat(cart): …`. It works in both `generate` and `split`, and leaves the title alone if it already carries the prefix. ([f6a32b5](https://github.com/kud/ai-conventional-commit-cli/commit/f6a32b5fdeaaeea1f88049e22c9725864b722c64))
- Branches naming several tickets now produce all of them, joined with `/` (`SHOP-1 / SHOP-2: …`), and `refine` applies the branch ticket prefix too when the option is on, so refining a message no longer drops the key. ([fd5549f](https://github.com/kud/ai-conventional-commit-cli/commit/fd5549fb4d8a9f7ef118738783fcd29331169c5e))

### Docs

- The new option is documented in the provider docs and CLI help, `AICC_TICKET_FROM_BRANCH` is added to `.env.example`, and the docs now spell out that `AICC_YES` set in the environment applies globally, unlike the per-invocation `-y` flag. ([fd5549f](https://github.com/kud/ai-conventional-commit-cli/commit/fd5549fb4d8a9f7ef118738783fcd29331169c5e))

---

## 4.1.0 — 2026-09-28

### Highlights

- `models` now discovers models across providers instead of only OpenCode's list: it adds the `claude/fable`, `claude/opus` and `claude/sonnet` aliases when the Claude CLI is on `PATH`, and lists `anthropic/*` model ids straight from the Anthropic API when `ANTHROPIC_API_KEY` is set. Each id still prints one per line, and a provider that can't be reached (no CLI, no key, a failed call) is skipped silently on stdout and reported on stderr instead of breaking the list. ([28721ea](https://github.com/kud/ai-conventional-commit-cli/commit/28721ea38abb8e91789fe8dbdcf580d16d3018c5))
- The model pickers no longer drop ids with extra structure: nested ids like `openrouter/<vendor>/<model>` and version-tagged ids like `<provider>/<model>@<version>` were filtered out entirely, which on a well-stocked OpenCode setup was most of the list. The timeout fallback picker now draws from the same provider-aware list as `models`. ([28721ea](https://github.com/kud/ai-conventional-commit-cli/commit/28721ea38abb8e91789fe8dbdcf580d16d3018c5))

### Docs

- The environment-variable table no longer claims `AICC_MODEL` defaults to `github-copilot/claude-sonnet-4.6`. The CLI never had a built-in model default; the table now matches the code and the provider docs. ([5942a1b](https://github.com/kud/ai-conventional-commit-cli/commit/5942a1b3b84380cdada1433b3da11d4de006689b))

---

## 4.0.3 — 2026-09-28

### Fixes

- A commit title led by a tracker key — `SHOP-1234: ✨ feat(cart): …` or `SHOP-1 / SHOP-2: …` — was being mangled into `🧹 chore: sHOP-1234: …`: the ticket prefix got folded into the type/subject and the original glyph and type were lost. The conventional-title guard now recognises the ticket prefix, strips it before validating the rest of the title, and passes it through unchanged, so the key, glyph and type all survive. ([e30e8d5](https://github.com/kud/ai-conventional-commit-cli/commit/e30e8d56e135209ab747c42263b3a33f48e00a17))

---

## 4.0.2 — 2026-08-13

### Fixes

- A git hook refusing a commit is now reported as what it is, rather than as a fault in this tool. It previously printed `Internal Error` followed by a `simple-git` stack trace, which buried the hook's own message — the only part you can act on. The hook's output now passes through untouched, followed by a plain line saying a hook refused the commit, and the run exits non-zero with no stack trace. ([eb02d38](https://github.com/kud/ai-conventional-commit-cli/commit/eb02d38fb0221650cd93d1721396fdf4ff4bfab2))
- Genuine git failures — a held `index.lock`, a bad ref — stay loud, and are no longer indistinguishable from a hook doing its job. ([eb02d38](https://github.com/kud/ai-conventional-commit-cli/commit/eb02d38fb0221650cd93d1721396fdf4ff4bfab2))
- `split` no longer hides a failed commit's explanation behind `--verbose`. A hook that refuses every proposed commit now explains itself once instead of once per commit. ([eb02d38](https://github.com/kud/ai-conventional-commit-cli/commit/eb02d38fb0221650cd93d1721396fdf4ff4bfab2))
- Rewording a commit no longer collapses a multi-line hook report into a single truncated line. ([eb02d38](https://github.com/kud/ai-conventional-commit-cli/commit/eb02d38fb0221650cd93d1721396fdf4ff4bfab2))

### Notes

- The CLI now exits non-zero whenever a commit fails, where some of these cases previously exited 0. Anything scripting `ai-conventional-commit` and checking its exit status will start seeing failures it was silently ignoring. ([eb02d38](https://github.com/kud/ai-conventional-commit-cli/commit/eb02d38fb0221650cd93d1721396fdf4ff4bfab2))

---

## 4.0.1 — 2026-07-31

Documentation-only release — `CHANGELOG.md` isn't part of the published npm package, so the 4.0.1 tarball is identical to 4.0.0.

### Documentation

- Backfilled ten previously undocumented releases — 0.7.0, 0.7.3, 0.12.5, 3.4.1, 3.4.2, 3.4.3, 3.6.1, 3.6.2, 3.7.0, and 3.7.1 — so the changelog now covers all 78 tags. ([ce1b992](https://github.com/kud/ai-conventional-commit-cli/commit/ce1b992c665ca05dc232b6308ba5d332f931e6d2))
- Fixed a dead commit link in the 3.8.0 entry: it cited a hash that doesn't exist in this repository. The work it described — moving config to `~/.config/aicc` and cache to `~/.cache/aicc` — actually shipped in 3.6.1, so that bullet moved there with the correct hash. ([ce1b992](https://github.com/kud/ai-conventional-commit-cli/commit/ce1b992c665ca05dc232b6308ba5d332f931e6d2))
- Unified three divergent heading styles into one (`## X.Y.Z — YYYY-MM-DD`), dropped emoji from section headings, renamed "Bug Fixes" to "Fixes", shortened hash link labels to 7 characters, stripped a stray `#` prefix from 150 commit links that made them read as issue references, and moved the "All notable changes…" preamble back under the title after successive prepends had buried it mid-file. ([ce1b992](https://github.com/kud/ai-conventional-commit-cli/commit/ce1b992c665ca05dc232b6308ba5d332f931e6d2))

---

## 4.0.0 — 2026-07-31

### Breaking Changes

- **The built-in default model has been removed.** The CLI used to silently fall back to `github-copilot/claude-sonnet-4.6` whenever no model was configured; `model` is now optional in config and nothing is chosen on your behalf. Running without a configured model fails fast with a usage error listing the three ways to set one — a config file, `AICC_MODEL`, or `--model`. **Before upgrading**, set a model explicitly: `ai-conventional-commit config set model <provider>/<model>`, `export AICC_MODEL=<provider>/<model>`, or pass `--model <provider>/<model>` on each run. `OPENCODE_FREE_MODEL` is also no longer consulted — it was tied to the removed default and has no replacement. ([ad97bb3](https://github.com/kud/ai-conventional-commit-cli/commit/ad97bb367877cf960cbcaa270a89cb13d7d050f6))

### Fixes

- Claude CLI failures now surface their real error message instead of a bare exit code — the provider parses the JSON error envelope before deciding whether the run failed. ([ad97bb3](https://github.com/kud/ai-conventional-commit-cli/commit/ad97bb367877cf960cbcaa270a89cb13d7d050f6))
- A missing or invalid model configuration now prints clean usage text instead of "Internal Error" and a stack trace. ([ad97bb3](https://github.com/kud/ai-conventional-commit-cli/commit/ad97bb367877cf960cbcaa270a89cb13d7d050f6))

---

## 3.9.0 — 2026-07-05

### Highlights

- **New Codex CLI provider.** Generate commit messages via OpenAI Codex (`codex/<model>`, default `codex/gpt-5.5`), authenticated through your existing ChatGPT plan — no API key required, since it shells out to `codex exec` under the hood. ([fb70158](https://github.com/kud/ai-conventional-commit-cli/commit/fb70158fd1beffa258e9f5002aff357d7bf8fd77))
- **Commit bodies are no longer optional for real changes.** The shared generation prompt now requires a body for non-trivial diffs (feat/fix/refactor/multi-file), so every provider — not just Codex — reliably writes a description instead of a bare subject line. ([fb70158](https://github.com/kud/ai-conventional-commit-cli/commit/fb70158fd1beffa258e9f5002aff357d7bf8fd77))

### Documentation

- README restructured to match the canonical kud-site layout, bringing it in line with docs across other kud projects. ([19afd15](https://github.com/kud/ai-conventional-commit-cli/commit/19afd155384e0f7cbc6acd2b53af792ba3d6d185))

<details>
<summary>Internal (3 commits)</summary>

- Added a CI workflow to run tests, build, and lint on every push and pull request.
- Fixed the npm OIDC publish pattern in the release workflow.
- Removed the obsolete GitHub Pages workflow now that docs live on kud.io/projects.

</details>

---

## 3.8.0 — 2026-06-18

A reliability, security, and tooling pass — no changes to everyday usage.

### Highlights

- **More dependable model sessions.** The opencode provider no longer leaks its startup timer or hangs the process after a commit, and a flaky server start can no longer crash the CLI with an unhandled error. Failed commits during a split and merge-detection problems are now surfaced instead of silently dropped. ([312f49a](https://github.com/kud/ai-conventional-commit-cli/commit/312f49a))
- **Safer configuration.** A typo in a numeric setting such as `AICC_MAX_TOKENS` now falls back to the default with a warning instead of quietly breaking. ([312f49a](https://github.com/kud/ai-conventional-commit-cli/commit/312f49a))

### Security

- Updated the opencode and Anthropic SDKs (clearing a published advisory) and refreshed the toolchain. `npm audit` dropped from 13 vulnerabilities to 1 (dev-only). ([0a2f873](https://github.com/kud/ai-conventional-commit-cli/commit/0a2f873))

<details>
<summary>Internal (2 commits)</summary>

- Restored linting by migrating to the ESLint 10 flat config, and hardened the test suite so it no longer reads or deletes your real config. ([19cc526](https://github.com/kud/ai-conventional-commit-cli/commit/19cc526), [515e095](https://github.com/kud/ai-conventional-commit-cli/commit/515e095))

</details>

---

## 3.7.1 — 2026-06-18

### Documentation

- The README is now a slim front page, with the full documentation split into multi-page docs hosted on kud.io. ([e5aef1b](https://github.com/kud/ai-conventional-commit-cli/commit/e5aef1b), [de50d30](https://github.com/kud/ai-conventional-commit-cli/commit/de50d30), [ce6cd21](https://github.com/kud/ai-conventional-commit-cli/commit/ce6cd21), [4e7e369](https://github.com/kud/ai-conventional-commit-cli/commit/4e7e369))

<details>
<summary>Internal (1 commit)</summary>

- Removed the old GitHub Pages site now that docs live on kud.io. ([160d8d7](https://github.com/kud/ai-conventional-commit-cli/commit/160d8d7))

</details>

---

## 3.7.0 — 2026-06-15

Version bump only — no functional changes. Tagged the same day as 3.6.2.

---

## 3.6.2 — 2026-06-15

### Highlights

- **Model strings are validated before a run starts.** A malformed `--model` value now fails immediately with a clear message rather than surfacing as an obscure provider error mid-generation. The opencode server startup timeout also became configurable via `AICC_OPENCODE_STARTUP_TIMEOUT_MS`, for slower machines where the default 30s was too tight. ([047d6f6](https://github.com/kud/ai-conventional-commit-cli/commit/047d6f6))
- Default model updated to `claude-sonnet-4.6`. ([c9dfe69](https://github.com/kud/ai-conventional-commit-cli/commit/c9dfe69))

---

## 3.6.1 — 2026-04-28

### Highlights

- **Config moved to `~/.config/aicc` and `~/.cache/aicc`.** Fixes a crash in git worktrees where `.git` is a file rather than a directory; the old paths still work with a deprecation notice until removed in a future version. ([7575d0f](https://github.com/kud/ai-conventional-commit-cli/commit/7575d0f))

---

## 3.6.0 — 2026-04-19

<details>
<summary>Internal (1 commits)</summary>

- style(docs): increase nav max-width and prevent wrap ([50990cc](https://github.com/kud/ai-conventional-commit-cli/commit/50990cc))

</details>

---

## 3.5.0 — 2026-04-19

### Features

- Add ClaudeCliProvider and provider factory ([bd22d1f](https://github.com/kud/ai-conventional-commit-cli/commit/bd22d1f))

---

## 3.4.3 — 2026-04-18

### Documentation

- Added a feature-highlights section to the README and dropped the stale mock dev-run section. ([d4a6017](https://github.com/kud/ai-conventional-commit-cli/commit/d4a6017), [f32dba8](https://github.com/kud/ai-conventional-commit-cli/commit/f32dba8))

---

## 3.4.2 — 2026-04-18

### Documentation

- Increased the project icon display size across the README and docs site. ([dd43874](https://github.com/kud/ai-conventional-commit-cli/commit/dd43874))

---

## 3.4.1 — 2026-04-18

### Documentation

- Added the project icon to the README and docs site. ([02d1b17](https://github.com/kud/ai-conventional-commit-cli/commit/02d1b17))

---

## 3.4.0 — 2026-04-18

### Features

- Add truncateMiddle and tests for mid-string truncation ([4b39e39](https://github.com/kud/ai-conventional-commit-cli/commit/4b39e39))

<details>
<summary>Internal (2 commits)</summary>

- test(truncate-middle): refine fixture path tail case ([90a1272](https://github.com/kud/ai-conventional-commit-cli/commit/90a1272))
- 🏗️ build(pages): add version injection to docs and release trigger ([d7817b1](https://github.com/kud/ai-conventional-commit-cli/commit/d7817b1))

</details>

---

## 3.3.2 — 2026-04-12

### Features

- Add retry logic for transient errors ([e9c05a9](https://github.com/kud/ai-conventional-commit-cli/commit/e9c05a9))
- Add picker for model timeout recovery ([a713940](https://github.com/kud/ai-conventional-commit-cli/commit/a713940))
- Add robust killWithFallback for server shutdown ([ee37ab1](https://github.com/kud/ai-conventional-commit-cli/commit/ee37ab1))
- Gracefully close server on process exit ([e6d4588](https://github.com/kud/ai-conventional-commit-cli/commit/e6d4588))
- Expand skipFilePatterns defaults ([023a82e](https://github.com/kud/ai-conventional-commit-cli/commit/023a82e))
- Parallelise git diff and style profile ([763dcc8](https://github.com/kud/ai-conventional-commit-cli/commit/763dcc8))
- Add debug logs for MCP disconnect ([67e2555](https://github.com/kud/ai-conventional-commit-cli/commit/67e2555))
- Expand .env.example and update model provider logic ([c124d4e](https://github.com/kud/ai-conventional-commit-cli/commit/c124d4e))
- Replace inquirer with @inquirer/prompts select ([bf761d1](https://github.com/kud/ai-conventional-commit-cli/commit/bf761d1))
- Update dependencies and provider logic ([9ef52bd](https://github.com/kud/ai-conventional-commit-cli/commit/9ef52bd))
- Add provider re-export file ([6603270](https://github.com/kud/ai-conventional-commit-cli/commit/6603270))
- Reuse running opencode server if available ([ad46c3c](https://github.com/kud/ai-conventional-commit-cli/commit/ad46c3c))
- Migrate to opencode SDK provider ([14865e6](https://github.com/kud/ai-conventional-commit-cli/commit/14865e6))
- Switch to @opencode-ai/sdk for OpenCodeProvider ([9542714](https://github.com/kud/ai-conventional-commit-cli/commit/9542714))
- Support OPENCODE_FREE_MODEL as default ([f5ffa8f](https://github.com/kud/ai-conventional-commit-cli/commit/f5ffa8f))
- Document --yes flag for auto-confirm ([23b4a6b](https://github.com/kud/ai-conventional-commit-cli/commit/23b4a6b))
- Add @inquirer/prompts for improved selection ([0e0c61a](https://github.com/kud/ai-conventional-commit-cli/commit/0e0c61a))
- Replace confirm with list for yes/no prompts ([5efee79](https://github.com/kud/ai-conventional-commit-cli/commit/5efee79))
- Simplify yes/no prompt to confirm ([6324a64](https://github.com/kud/ai-conventional-commit-cli/commit/6324a64))
- Improve diff summary for deleted files ([033e9c7](https://github.com/kud/ai-conventional-commit-cli/commit/033e9c7))
- Handle renamed files in staged status ([9d55ed0](https://github.com/kud/ai-conventional-commit-cli/commit/9d55ed0))
- Handle renamed files in diff parsing ([e7c7328](https://github.com/kud/ai-conventional-commit-cli/commit/e7c7328))
- Handle zero-diff files in summary bar ([f0bf4e5](https://github.com/kud/ai-conventional-commit-cli/commit/f0bf4e5))
- Improve commit reword output formatting ([b6166da](https://github.com/kud/ai-conventional-commit-cli/commit/b6166da))
- Load package version at runtime ([b178594](https://github.com/kud/ai-conventional-commit-cli/commit/b178594))
- Add style and model override options to RewordCommand ([67de645](https://github.com/kud/ai-conventional-commit-cli/commit/67de645))
- Add reword command for AI-assisted commit message updates ([966ba8b](https://github.com/kud/ai-conventional-commit-cli/commit/966ba8b))
- Enforce required scope in title format ([c1d0a0c](https://github.com/kud/ai-conventional-commit-cli/commit/c1d0a0c))
- Add diffstat bar chart to file summary ([9942b54](https://github.com/kud/ai-conventional-commit-cli/commit/9942b54))
- Handle staged files with no diff output ([f5ae952](https://github.com/kud/ai-conventional-commit-cli/commit/f5ae952))
- Improve commit block description formatting ([13f7281](https://github.com/kud/ai-conventional-commit-cli/commit/13f7281))
- Update default model to github-copilot/gpt-4.1 ([ef10bc7](https://github.com/kud/ai-conventional-commit-cli/commit/ef10bc7))
- Display model name in animated header ([a861378](https://github.com/kud/ai-conventional-commit-cli/commit/a861378))
- Add help/version commands, files field, new UI; remove reasoning ([aa07e2e](https://github.com/kud/ai-conventional-commit-cli/commit/aa07e2e))
- Add animated header and improve generate CLI output ([3f9ca7f](https://github.com/kud/ai-conventional-commit-cli/commit/3f9ca7f))
- TypeScript CLI with plugin system and split/refine workflows ([ab8ca1e](https://github.com/kud/ai-conventional-commit-cli/commit/ab8ca1e))

### Fixes

- Ensure server process group killed reliably ([da1cc3a](https://github.com/kud/ai-conventional-commit-cli/commit/da1cc3a))
- Ensure tidy kill of server process on close ([6b7062d](https://github.com/kud/ai-conventional-commit-cli/commit/6b7062d))
- Ensure opencode server closes on exit ([3d39a4f](https://github.com/kud/ai-conventional-commit-cli/commit/3d39a4f))
- Abort process and close server cleanly ([9c760bb](https://github.com/kud/ai-conventional-commit-cli/commit/9c760bb))
- Prevent context overflow on large diffs ([1da34df](https://github.com/kud/ai-conventional-commit-cli/commit/1da34df))
- Reattach branch after rebase if detached ([e9ed56b](https://github.com/kud/ai-conventional-commit-cli/commit/e9ed56b))
- Prevent detached HEAD after reword rebase ([5c19afd](https://github.com/kud/ai-conventional-commit-cli/commit/5c19afd))
- Update default model timeout to 120000ms ([50b3081](https://github.com/kud/ai-conventional-commit-cli/commit/50b3081))

### Refactoring

- Extract code generation logic ([ab9c145](https://github.com/kud/ai-conventional-commit-cli/commit/ab9c145))
- Improve error handling for commit workflow ([a33928d](https://github.com/kud/ai-conventional-commit-cli/commit/a33928d))
- Launch OpenCode server via child process ([9fbd432](https://github.com/kud/ai-conventional-commit-cli/commit/9fbd432))
- Streamline file summary line construction ([7fc5de4](https://github.com/kud/ai-conventional-commit-cli/commit/7fc5de4))
- Remove zero-change file borderLine output ([9f5d9f2](https://github.com/kud/ai-conventional-commit-cli/commit/9f5d9f2))
- Remove programmatic title length enforcement ([761924e](https://github.com/kud/ai-conventional-commit-cli/commit/761924e))

### Documentation

- Update smoke test for MAX_DIFF_CHARS budget ([3edef75](https://github.com/kud/ai-conventional-commit-cli/commit/3edef75))
- Document OpenCode MCP disconnection behaviour ([cd977c7](https://github.com/kud/ai-conventional-commit-cli/commit/cd977c7))
- Document maxFileLines and skipFilePatterns ([f941438](https://github.com/kud/ai-conventional-commit-cli/commit/f941438))
- Clarify reword command usage examples ([0e5112f](https://github.com/kud/ai-conventional-commit-cli/commit/0e5112f))
- Add reword command usage and details ([a4058c9](https://github.com/kud/ai-conventional-commit-cli/commit/a4058c9))
- Update CLI flags and config instructions for style option ([268d0fc](https://github.com/kud/ai-conventional-commit-cli/commit/268d0fc))
- Enrich README with badges, TOC, plugin example & workflow ([01257df](https://github.com/kud/ai-conventional-commit-cli/commit/01257df))
- Update README for ai-conventional-commit rename and alias ([71581c5](https://github.com/kud/ai-conventional-commit-cli/commit/71581c5))

### Other

- Bump version to 0.7.0 ([a965dae](https://github.com/kud/ai-conventional-commit-cli/commit/a965dae))
- Add trailing blank line after final success/abort messages ([241197b](https://github.com/kud/ai-conventional-commit-cli/commit/241197b))

<details>
<summary>Internal (14 commits)</summary>

- 🧹 chore(package): update homepage URL ([e6a1f29](https://github.com/kud/ai-conventional-commit-cli/commit/e6a1f29))
- 🤖 ci(pages): add GitHub Pages deploy workflow and docs ([3569cfc](https://github.com/kud/ai-conventional-commit-cli/commit/3569cfc))
- 🤖 ci(github-actions): add release pipeline for tag publishing ([1dd8d46](https://github.com/kud/ai-conventional-commit-cli/commit/1dd8d46))
- chore(debug): add structured debug logging utilities ([6fcd8a0](https://github.com/kud/ai-conventional-commit-cli/commit/6fcd8a0))
- 🎨 style(index): improve formatting and exit handling ([3d00df6](https://github.com/kud/ai-conventional-commit-cli/commit/3d00df6))
- 🧹 chore: feat/git: indicate deleted files in diff summary ([5c5eb77](https://github.com/kud/ai-conventional-commit-cli/commit/5c5eb77))
- 🧹 chore: update minimum Node.js version to 20.0.0 ([a647202](https://github.com/kud/ai-conventional-commit-cli/commit/a647202))
- 🧹 chore: bump zod dependency to 4.1.8 ([d121375](https://github.com/kud/ai-conventional-commit-cli/commit/d121375))
- 🧹 chore: update dependencies for inquirer, chalk, keyv, strip-ansi, zod ([0787184](https://github.com/kud/ai-conventional-commit-cli/commit/0787184))
- 🏗️ build: remove deprecated aicc CLI alias ([9a11f94](https://github.com/kud/ai-conventional-commit-cli/commit/9a11f94))
- 🧹 chore: add repository, bugs and homepage fields to package.json ([530aad4](https://github.com/kud/ai-conventional-commit-cli/commit/530aad4))
- 🧹 chore: remove legacy aicc alias references and align binary/log namin ([9773929](https://github.com/kud/ai-conventional-commit-cli/commit/9773929))
- 📦 build: add prepublish script, restrict files, drop aicc binary ([6477e45](https://github.com/kud/ai-conventional-commit-cli/commit/6477e45))
- 🧪 test: add coverage for diff parsing, normalization, prompt messages ([92779af](https://github.com/kud/ai-conventional-commit-cli/commit/92779af))

</details>

---

## 3.3.1 — 2026-04-12

<details>
<summary>Internal (1 commits)</summary>

- 🧹 chore(package): update homepage URL ([e6a1f29](https://github.com/kud/ai-conventional-commit-cli/commit/e6a1f29))

</details>

---

## 3.3.0 — 2026-04-06

### Features

- Add retry logic for transient errors ([e9c05a9](https://github.com/kud/ai-conventional-commit-cli/commit/e9c05a9))

<details>
<summary>Internal (1 commits)</summary>

- 🤖 ci(pages): add GitHub Pages deploy workflow and docs ([3569cfc](https://github.com/kud/ai-conventional-commit-cli/commit/3569cfc))

</details>

---

## 3.2.9 — 2026-04-04

### Features

- Add picker for model timeout recovery ([a713940](https://github.com/kud/ai-conventional-commit-cli/commit/a713940))

---

## 3.2.8 — 2026-04-03

<details>
<summary>Internal (1 commits)</summary>

- 🤖 ci(github-actions): add release pipeline for tag publishing ([1dd8d46](https://github.com/kud/ai-conventional-commit-cli/commit/1dd8d46))

</details>

---

## 3.2.7 — 2026-04-03

### Fixes

- Ensure server process group killed reliably ([da1cc3a](https://github.com/kud/ai-conventional-commit-cli/commit/da1cc3a))

### Documentation

- Update smoke test for MAX_DIFF_CHARS budget ([3edef75](https://github.com/kud/ai-conventional-commit-cli/commit/3edef75))

---

## 3.2.6 — 2026-04-03

### Fixes

- Ensure tidy kill of server process on close ([6b7062d](https://github.com/kud/ai-conventional-commit-cli/commit/6b7062d))

---

## 3.2.5 — 2026-04-02

### Features

- Add robust killWithFallback for server shutdown ([ee37ab1](https://github.com/kud/ai-conventional-commit-cli/commit/ee37ab1))

---

## 3.2.4 — 2026-04-02

### Refactoring

- Extract code generation logic ([ab9c145](https://github.com/kud/ai-conventional-commit-cli/commit/ab9c145))

---

## 3.2.3 — 2026-04-01

### Refactoring

- Improve error handling for commit workflow ([a33928d](https://github.com/kud/ai-conventional-commit-cli/commit/a33928d))

---

## 3.2.2 — 2026-04-01

### Refactoring

- Launch OpenCode server via child process ([9fbd432](https://github.com/kud/ai-conventional-commit-cli/commit/9fbd432))

---

## 3.2.1 — 2026-03-31

### Fixes

- Ensure opencode server closes on exit ([3d39a4f](https://github.com/kud/ai-conventional-commit-cli/commit/3d39a4f))

---

## 3.2.0 — 2026-03-31

### Fixes

- Abort process and close server cleanly ([9c760bb](https://github.com/kud/ai-conventional-commit-cli/commit/9c760bb))

---

## 3.1.1 — 2026-03-31

### Fixes

- Prevent context overflow on large diffs ([1da34df](https://github.com/kud/ai-conventional-commit-cli/commit/1da34df))

<details>
<summary>Internal (1 commits)</summary>

- chore(debug): add structured debug logging utilities ([6fcd8a0](https://github.com/kud/ai-conventional-commit-cli/commit/6fcd8a0))

</details>

---

## 3.1.0 — 2026-03-31

### Features

- Gracefully close server on process exit ([e6d4588](https://github.com/kud/ai-conventional-commit-cli/commit/e6d4588))

---

## 3.0.3 — 2026-03-30

### Features

- Expand skipFilePatterns defaults ([023a82e](https://github.com/kud/ai-conventional-commit-cli/commit/023a82e))

---

## 3.0.2 — 2026-03-30

### Features

- Parallelise git diff and style profile ([763dcc8](https://github.com/kud/ai-conventional-commit-cli/commit/763dcc8))

---

## 3.0.1 — 2026-03-30

### Features

- Add debug logs for MCP disconnect ([67e2555](https://github.com/kud/ai-conventional-commit-cli/commit/67e2555))

---

## 3.0.0 — 2026-03-30

### Documentation

- Document OpenCode MCP disconnection behaviour ([cd977c7](https://github.com/kud/ai-conventional-commit-cli/commit/cd977c7))

---

## 2.0.3 — 2026-03-30

### Features

- Expand .env.example and update model provider logic ([c124d4e](https://github.com/kud/ai-conventional-commit-cli/commit/c124d4e))
- Replace inquirer with @inquirer/prompts select ([bf761d1](https://github.com/kud/ai-conventional-commit-cli/commit/bf761d1))

---

## 2.0.2 — 2026-03-28

### Features

- Update dependencies and provider logic ([9ef52bd](https://github.com/kud/ai-conventional-commit-cli/commit/9ef52bd))

---

## 2.0.1 — 2026-03-27

<details>
<summary>Internal (1 commits)</summary>

- 🎨 style(index): improve formatting and exit handling ([3d00df6](https://github.com/kud/ai-conventional-commit-cli/commit/3d00df6))

</details>

---

## 2.0.0 — 2026-03-27

### Features

- Add provider re-export file ([6603270](https://github.com/kud/ai-conventional-commit-cli/commit/6603270))

---

## 1.1.1 — 2026-03-27

### Features

- Reuse running opencode server if available ([ad46c3c](https://github.com/kud/ai-conventional-commit-cli/commit/ad46c3c))
- Migrate to opencode SDK provider ([14865e6](https://github.com/kud/ai-conventional-commit-cli/commit/14865e6))
- Switch to @opencode-ai/sdk for OpenCodeProvider ([9542714](https://github.com/kud/ai-conventional-commit-cli/commit/9542714))

---

## 1.1.0 — 2025-11-27

### Features

- Support OPENCODE_FREE_MODEL as default ([f5ffa8f](https://github.com/kud/ai-conventional-commit-cli/commit/f5ffa8f))

---

## 1.0.1 — 2025-11-19

### Features

- Document --yes flag for auto-confirm ([23b4a6b](https://github.com/kud/ai-conventional-commit-cli/commit/23b4a6b))

---

## 1.0.0 — 2025-11-18

### Features

- Add @inquirer/prompts for improved selection ([0e0c61a](https://github.com/kud/ai-conventional-commit-cli/commit/0e0c61a))
- Replace confirm with list for yes/no prompts ([5efee79](https://github.com/kud/ai-conventional-commit-cli/commit/5efee79))

---

## 0.13.2 — 2025-11-17

### Features

- Simplify yes/no prompt to confirm ([6324a64](https://github.com/kud/ai-conventional-commit-cli/commit/6324a64))
- Improve diff summary for deleted files ([033e9c7](https://github.com/kud/ai-conventional-commit-cli/commit/033e9c7))

---

## 0.13.1 — 2025-11-17

### Features

- Handle renamed files in staged status ([9d55ed0](https://github.com/kud/ai-conventional-commit-cli/commit/9d55ed0))

---

## 0.13.0 — 2025-10-27

### Features

- Handle renamed files in diff parsing ([e7c7328](https://github.com/kud/ai-conventional-commit-cli/commit/e7c7328))

---

## 0.12.13 — 2026-03-27

### Documentation

- Document maxFileLines and skipFilePatterns ([f941438](https://github.com/kud/ai-conventional-commit-cli/commit/f941438))

---

## 0.12.12 — 2025-10-08

### Features

- Support OPENCODE_FREE_MODEL as default ([2c9308d](https://github.com/kud/ai-conventional-commit-cli/commit/2c9308d))

---

## 0.12.11 — 2025-10-08

### Features

- Handle zero-diff files in summary bar ([f0bf4e5](https://github.com/kud/ai-conventional-commit-cli/commit/f0bf4e5))

---

## 0.12.10 — 2025-10-08

### Refactoring

- Streamline file summary line construction ([7fc5de4](https://github.com/kud/ai-conventional-commit-cli/commit/7fc5de4))

---

## 0.12.9 — 2025-10-08

<details>
<summary>Internal (1 commits)</summary>

- 🧹 chore: feat/git: indicate deleted files in diff summary ([5c5eb77](https://github.com/kud/ai-conventional-commit-cli/commit/5c5eb77))

</details>

---

## 0.12.8 — 2025-10-08

### Refactoring

- Remove zero-change file borderLine output ([9f5d9f2](https://github.com/kud/ai-conventional-commit-cli/commit/9f5d9f2))

---

## 0.12.7 — 2025-10-08

### Fixes

- Reattach branch after rebase if detached ([e9ed56b](https://github.com/kud/ai-conventional-commit-cli/commit/e9ed56b))

---

## 0.12.6 — 2025-10-08

### Fixes

- Prevent detached HEAD after reword rebase ([5c19afd](https://github.com/kud/ai-conventional-commit-cli/commit/5c19afd))

---

## 0.12.5 — 2025-10-08

### Highlights

- `reword` now prints the updated commit once it has been applied, so you can confirm the result without a follow-up `git log`. ([93eeabd](https://github.com/kud/ai-conventional-commit-cli/commit/93eeabd))

---

## 0.12.4 — 2025-10-08

### Features

- Improve commit reword output formatting ([b6166da](https://github.com/kud/ai-conventional-commit-cli/commit/b6166da))

---

## 0.12.3 — 2025-10-08

### Documentation

- Clarify reword command usage examples ([0e5112f](https://github.com/kud/ai-conventional-commit-cli/commit/0e5112f))

---

## 0.12.2 — 2025-10-08

### Features

- Load package version at runtime ([b178594](https://github.com/kud/ai-conventional-commit-cli/commit/b178594))

---

## 0.12.1 — 2025-10-08

### Documentation

- Add reword command usage and details ([a4058c9](https://github.com/kud/ai-conventional-commit-cli/commit/a4058c9))

---

## 0.12.0 — 2025-10-08

### Features

- Add style and model override options to RewordCommand ([67de645](https://github.com/kud/ai-conventional-commit-cli/commit/67de645))

---

## 0.11.1 — 2025-10-04

### Features

- Add reword command for AI-assisted commit message updates ([966ba8b](https://github.com/kud/ai-conventional-commit-cli/commit/966ba8b))

---

## 0.11.0 — 2025-10-04

### Features

- Enforce required scope in title format ([c1d0a0c](https://github.com/kud/ai-conventional-commit-cli/commit/c1d0a0c))

---

## 0.10.0 — 2025-10-04

<details>
<summary>Internal (1 commits)</summary>

- 🧹 chore: update minimum Node.js version to 20.0.0 ([a647202](https://github.com/kud/ai-conventional-commit-cli/commit/a647202))

</details>

---

## 0.9.0 — 2025-09-30

### Features

- Add diffstat bar chart to file summary ([9942b54](https://github.com/kud/ai-conventional-commit-cli/commit/9942b54))

---

## 0.8.2 — 2025-09-29

### Refactoring

- Remove programmatic title length enforcement ([761924e](https://github.com/kud/ai-conventional-commit-cli/commit/761924e))

---

## 0.8.1 — 2025-09-12

### Features

- Handle staged files with no diff output ([f5ae952](https://github.com/kud/ai-conventional-commit-cli/commit/f5ae952))

---

## 0.8.0 — 2025-09-11

<details>
<summary>Internal (1 commits)</summary>

- 🧹 chore: bump zod dependency to 4.1.8 ([d121375](https://github.com/kud/ai-conventional-commit-cli/commit/d121375))

</details>

---

## 0.7.3 — 2025-09-11

Version bump only — no functional changes.

---

## 0.7.2 — 2025-09-11

<details>
<summary>Internal (1 commits)</summary>

- 🧹 chore: update dependencies for inquirer, chalk, keyv, strip-ansi, zod ([0787184](https://github.com/kud/ai-conventional-commit-cli/commit/0787184))

</details>

---

## 0.7.1 — 2025-09-11

### Fixes

- Update default model timeout to 120000ms ([50b3081](https://github.com/kud/ai-conventional-commit-cli/commit/50b3081))

---

## 0.7.0 — 2025-09-08

### Documentation

- Documented the `--style` flag and its config-file equivalent. ([268d0fc](https://github.com/kud/ai-conventional-commit-cli/commit/268d0fc))

---

## 0.6.0 — 2025-09-08

### Features

- Improve commit block description formatting ([13f7281](https://github.com/kud/ai-conventional-commit-cli/commit/13f7281))

### Documentation

- Update CLI flags and config instructions for style option ([268d0fc](https://github.com/kud/ai-conventional-commit-cli/commit/268d0fc))

### Other

- Bump version to 0.7.0 ([a965dae](https://github.com/kud/ai-conventional-commit-cli/commit/a965dae))

---

## 0.5.0 — 2025-09-08

### Features

- Update default model to github-copilot/gpt-4.1 ([ef10bc7](https://github.com/kud/ai-conventional-commit-cli/commit/ef10bc7))

---

## 0.4.4 — 2025-09-08

### Features

- Display model name in animated header ([a861378](https://github.com/kud/ai-conventional-commit-cli/commit/a861378))

---

## 0.4.3 — 2025-09-08

<details>
<summary>Internal (1 commits)</summary>

- 🏗️ build: remove deprecated aicc CLI alias ([9a11f94](https://github.com/kud/ai-conventional-commit-cli/commit/9a11f94))

</details>

---

## 0.4.2 — 2025-09-08

### Other

- Add trailing blank line after final success/abort messages ([241197b](https://github.com/kud/ai-conventional-commit-cli/commit/241197b))

---

## 0.4.1 — 2025-09-08

### Documentation

- Enrich README with badges, TOC, plugin example & workflow ([01257df](https://github.com/kud/ai-conventional-commit-cli/commit/01257df))

---

## 0.4.0 — 2025-09-08

<details>
<summary>Internal (1 commits)</summary>

- 🧹 chore: add repository, bugs and homepage fields to package.json ([530aad4](https://github.com/kud/ai-conventional-commit-cli/commit/530aad4))

</details>

---

## 0.3.0 — 2025-09-07

### Features

- Add help/version commands, files field, new UI; remove reasoning ([aa07e2e](https://github.com/kud/ai-conventional-commit-cli/commit/aa07e2e))

---

## 0.2.1 — 2025-09-06

### Features

- Add animated header and improve generate CLI output ([3f9ca7f](https://github.com/kud/ai-conventional-commit-cli/commit/3f9ca7f))

---

## 0.2.0 — 2025-09-06

<details>
<summary>Internal (1 commits)</summary>

- 🧹 chore: remove legacy aicc alias references and align binary/log namin ([9773929](https://github.com/kud/ai-conventional-commit-cli/commit/9773929))

</details>

---
