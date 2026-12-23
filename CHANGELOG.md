# Changelog

## Unreleased

- `pipets follow` explains denied file and service access and unavailable tools. Direct Bash activity no longer prints command text before authorization.

- `pipets follow` reports agent failures, tool-requested termination and interrupted post-answer tasks. When the orchestrator finishes, it reports how many delegated tasks failed in this turn.

- `pipets follow` shows nested tool outcomes when a Codemode script finishes, including calls recorded before a timeout. Check for partial changes before retrying.

- Updated the agent runtime and Antigravity sidecar to [Pi 1.11.0](https://github.com/earendil-works/pi/releases/tag/v1.11.0). Rebuild the agent image with `pipets containers build`. If you use Antigravity, run `pipets auth login antigravity-acp` to rebuild its sidecar.

## 1.2.0 — 2026-12-14

- Updated the agent runtime and Antigravity sidecar to [Pi 1.10.0](https://github.com/earendil-works/pi/releases/tag/v1.10.0), adding `gpt-6.3-astra` for `openai` and `openai-codex`. Finish interrupted Codemode runs on the old image before rebuilding with `pipets containers build`: a script started under Pi 1.9 cannot resume under 1.10.

- MCP servers connect in parallel. On new runs, Codemode can call tools by name while their server is still connecting. If a server is unavailable, `pipets follow` warns and Codemode agents can continue. Agents using MCP without Codemode still require successful discovery.
- `pipets follow` warns when a tool may have partially run or Codemode cannot replay an interrupted script.

## 1.1.0 — 2026-12-11

- Updated the agent runtime and Antigravity sidecar to [Pi 1.9.0](https://github.com/earendil-works/pi/releases/tag/v1.9.0). Codemode agents can look up their enabled tools with `api()`; Durable no longer resends unchanged prompt sections or tool declarations just because their order changed. Rebuild the agent image with `pipets containers build`.

- `pipets follow` shows when model and context-compaction retries are due and, when known, the full backoff duration. The UTC deadline remains useful when reading earlier progress.
- `pipets follow` waits for the worker to release its lock before reporting completion. The installer no longer prints preliminary image-check errors.

## 1.0.0 — 2026-12-09

- The repository is now `pi-pets`, the npm package is `@riddlerrr/pi-pets`, and the CLI is `pipets`. This is a fresh installation, not an update to pi-stick. Existing installations and runs stay under the old CLI.
- The new default homes are `~/pi-pets` and `~/pi-pets-dev`. Use `PI_PETS_*` for configuration and hooks. Docker resources and the shipped host skill use the new name.

The entries below describe historical pi-stick releases.

## 0.10.0 — 2026-12-09

- Configure Streamable HTTP MCP tools per project with `mcp.json` or per run with `--mcp-config FILE`. Rebuild the agent image with `pistick containers build` for the updated host protocol.

## 0.9.0 — 2026-12-09

- `projects/<name>` can now link to a project directory in a separate trusted configuration repository. Use the link name in CLI commands and keep the application clone in the target’s `repo/`. Symlink rules inside action and skill bundles are unchanged.

## 0.8.0 — 2026-12-04

- Updated the agent runtime and Antigravity sidecar to [Pi 1.8.0](https://github.com/earendil-works/pi/releases/tag/v1.8.0). Rebuild the agent image with `pistick containers build`. Pi migrates existing SQLite sessions when it opens them; back up sessions before resuming if you need to roll back to Pi 1.7.0.

- Large screenshots and photos now use Pi Images for resizing before they reach the model, reducing memory use. Resized images still report their original and final dimensions.

## 0.7.2 — 2026-12-01

- Fix `pistick auth login antigravity-acp` failing before it displays the Google sign-in URL. The login helper now runs from a private temporary directory; `/tmp` remains non-executable. Auth checks, review containers, and stored credentials are unchanged.

## 0.7.1 — 2026-12-01

- Fix `EACCES` opening `/app/service.mjs` before Google login when the Antigravity image is built from private installer files. The container still runs as a non-root user; credential permissions are unchanged. After updating, rerun `pistick auth login antigravity-acp` to rebuild the image.

## 0.7.0 — 2026-12-01

- Linux x64: run actions with `--model antigravity-acp/<model-id>`, including `gemini-4-carbon`. Antigravity uses a dedicated Docker profile; review commands still run through the action’s permitted tools. Unavailable models fail without fallback.
- Use `pistick auth login antigravity-acp` to sign in with Google and `pistick auth check antigravity-acp/gemini-4-carbon` to verify access with a live model call. No host Pi refresh token or Google API key is required.

## 0.6.0 — 2026-11-30

- `pistick run` accepts `--model PROVIDER/MODEL` for the run default and repeatable `--agent-model NAME=PROVIDER/MODEL` for individual agents. `resume` and `continue` retain those choices.

## 0.5.0 — 2026-11-29

- Managed Linux installations can now run `pistick update` to verify and activate the latest stable CLI and its matching runtime files together. Finish active tasks first. Settings, projects, actions, and run history stay in place.
- `pistick update` also checks the agent image, even when the CLI is already current. If a rebuild fails, the CLI update still succeeds; retry with `pistick containers build` before starting a task.

**Upgrading from 0.4.x or earlier:** There is no automatic migration. Move the old launcher and installation aside, run the 0.5.0 `scripts/install.sh` into a new directory, and restore your settings and user data, not the old CLI or `share/`. Source, npm, and manually unpacked installations still update manually.

## 0.4.0 — 2026-11-29

- Action agents discover skills from the action, operator project, pi-stick home, and selected Git commit. Repository skills are **on by default**; set `"repoSkills": false` for actions that should not advertise repository guidance (for example, external PR review). Use `requiredSkills` to include a pinned skill in an individual agent’s instructions, and `pistick show RUN_ID` to see which skills were selected or skipped. Existing runs keep their original skills.

- Host agents can use the shipped `share/skills/pi-stick/SKILL.md` for CLI guidance. `pistick create project` prints the path to the project setup skill.

- Projects can provide a trusted `prepare-runner-build` hook to stage the runner’s Docker build context from the selected task checkout.

- Updated the agent runtime from [Pi 1.6.1 to 1.7.0](https://github.com/earendil-works/pi/releases/tag/v1.7.0). Copilot preserves reasoning across turns on its OpenAI Completions models, and Bedrock honors the selected thinking level for Kimi K3.1 and GLM 5.3. Check actions pinned to retired model IDs (for example, Qwen Token Plan Individual’s `qwen4-max-preview` is now `qwen4-max`). Rebuild with `pistick containers build`; this does not update the host Pi CLI.

- Customize agent guidance with `SYSTEM.md` and `APPEND_SYSTEM.md` in the pi-stick home. New runs snapshot the text for every agent. Rebuild the agent image once after upgrading for the new run protocol; later prompt edits need no rebuild.

## 0.3.1 — 2026-11-26

- Codemode gets structured results from `find` and `grep`; direct model calls still get text. `find.query` is a literal path substring and `grep` no longer takes an offset. Narrow truncated searches instead of paging.

- `pistick resume` restores interrupted delegations instead of abandoning the batch. In both stages and delegations, workers that finished keep their answers; a worker whose request already failed before interruption gets a new attempt in the same conversation.

- `pistick follow` reports model retry waits and context compaction. Failed submissions report a reason such as `turn_limit` without exposing raw provider errors.

- A report writer that returns no text gets one reminder in the same conversation. A read-only orchestrator without delegation warns if tracked-file status changes during its turn.

- Runs can be inspected and stopped even if their original project directory is no longer present. Tool images are fitted before entering the model transcript.

Rebuild the agent image with `pistick containers build` and start new runs; existing sessions are not migrated.

## 0.3.0 — 2026-11-25

- Use `pistick projects` to list workspaces and `pistick show RUN_ID` to inspect the current phase, session usage and latest published report. Public run commands accept an unambiguous prefix of at least eight lowercase hex digits.

- Each `continue` preserves earlier reports and subagent outputs in `turns/<n>/`; `resume` stays in the same turn. The top-level `report.md` and `outputs/` point to the latest published result.

- Runs pin the entire action directory. Hooks can use sibling scripts and templates even after the original action is changed or removed. Symlinks and special files in actions are rejected. Nested prepared context files are listed by relative path.

- Actions can pass all earlier stage results with `stageContext: all`, configure per-agent thinking levels, or use a single final-stage agent's answer as the report without an orchestrator.

- The agent-facing `exec` tool is now `bash`: update explicit tool lists and prompts. Bash can target permitted Compose services, supports timeouts, and spills long output to scratch. `grep` and `find` are opt-in.

- Dev installs use atomic, owner-only settings files. `--fresh` refuses to wipe unknown task stacks rather than guessing their Compose project names.

- Updated `pi-durable` and its companion Pi runtime packages to `1.6.1`. Rebuild the agent image with `pistick containers build` to use the upgrade.

- The Linux installer now takes the CLI and runtime from the same release archive. Upgrades no longer mix release files with the local checkout or allow per-file selection.

- Run recovery now uses one versioned `run.json` checkpoint. A follow-up is accepted atomically, and a failed final Compose stop can be retried without restarting the stack. Start a new run for tasks created with the previous format; their files are not migrated or deleted.

- The agent mounts the task workspace rather than the nested checkout path and rejects a missing or symlinked checkout at startup. Rebuild the agent image to enable the startup check. The checkout path remains `/workspace/repo`.

- Added `pistick kill RUN_ID` to interrupt an active task while preserving its workspace and session for inspection or resume.

- Moved `pistick stop` and `pistick update` to `pistick containers stop` and `pistick containers build`. The build uses the shipped lockfile without updating dependencies or changing installed files. `containers status`, `doctor`, and the installers check the image’s build-input fingerprint to detect when a rebuild is needed. The old commands are no longer accepted.

- Agent file tools and runner `exec` now share the checkout path `/workspace/repo`. Rebuild locally built agent images and update any custom agent instructions that use absolute `/workspace/<file>` paths. Repo-relative paths are unchanged.

## 0.2.0 — 2026-11-21

Platform pivot to an action-agnostic, multi-agent isolated Docker workspace runner:

- Renamed the CLI command to `pistick` (and dev wrapper to `pistick-dev`) while keeping the `pi-stick` package name.
- Replaced hardcoded PR-review commands (`pull`, `review`, `review-method.md`) with a user-extensible actions system (`action.json` + Markdown rules + trusted host `prepare`/`after` hooks).
- Replaced the persistent agent container with hardened ephemeral per-task agent containers (`docker run --rm --read-only --cap-drop ALL`) attached to each task's Docker Compose network with scoped `/workspace`, `/scratch`, `/context:ro`, and `/sessions` mounts.
- Added per-task isolated checkouts, per-run locking for concurrent tasks, automatic `compose stop` on completion (`--keep-up` to leave running), `changes.patch` capture, and task lifecycle commands: `create action`, `actions`, `run`, `runs`, `follow`, `resume`, `continue`, `stop`, and `diff`.
- Added native in-container file tools (`read`, `write`, `edit`, `grep`, `find`), multiplexed host-brokered Compose tools (`exec`, `logs`, `ps`, `restart`), and multi-provider model resolution via local Pi (`pi auth`).
- Added multi-agent orchestration supporting both static parallel fan-out `stages` and dynamic orchestrator `delegate`, with per-agent tool/service permissions, isolated `/scratch/<agent-name>` directories for `read-only` agents, and post-round repository cleanliness checks.
- Added isolated dev mode (`./pistick-dev`, `--dev`, `PI_STICK_DEV=1`, or uncompiled `./pistick` without `PI_STICK_HOME`) backed by `~/pi-stick-dev` and `pi-stick:dev`.
- Added interactive Linux installer (`scripts/install.sh`) and npm package distribution (`npm run pack:npm`).
- Updated `@earendil-works/*` agent runtime dependencies to `1.6.0`.

## 0.1.0 — 2026-11-19

Initial release of pi-stick for Linux.

- `create project` clones a repository into a local Docker workspace.
- `pull` prepares a GitHub pull request for review without calling a model.
- `review` runs a private PR review. Use `--follow` to reconnect or `--resume` to continue an interrupted, prepared run.
- `cleanup` removes inactive review stacks and reports after confirmation; use `--dry-run` to preview.
- `doctor` checks the reviewer environment, and `update` upgrades the reviewer dependencies and image.
- Standalone Linux x64 and arm64 archives support mise. Set `PI_STICK_HOME` to keep projects and review state outside the versioned install.
