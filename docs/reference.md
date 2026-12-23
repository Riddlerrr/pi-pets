# pi-pets reference

For installation, examples, and guided setup, start with the [README](../README.md).

## Development

- `npm run check` — Biome lint/format check (warnings are errors) and `tsc --noEmit`.
- `npm run lint -- --write` — Apply safe Biome fixes.
- `npm test` — Run `node --test test/*.test.ts`. The offline runtime test needs `rg` on the development host; normal runs use the copy in the agent image.
- `npm run test:docker-recovery` — Linux integration test; run as a non-root user with Docker/Compose and build access. Builds the runtime image, interrupts an agent during a stage and a follow-up, and resumes both through the CLI. Uses a temporary project and local model endpoint, not your Pi credentials. CI runs this test on Linux x64 for pull requests targeting `main`, pushes to `main`, and `v*` release tags.
- `./scripts/install-dev.sh [--fresh] [--dir PATH] [--model PROVIDER/MODEL] [--no-build] [--yes]` — Prepare the isolated dev directory (`~/pi-pets-dev` or `$PI_PETS_DEV_HOME`), initialize `settings.json` (suggesting the default model from `~/.pi/agent/settings.json` if set), optionally wipe and recreate an existing dev folder from scratch (tearing down its task Docker stacks first), and offer to build `pi-pets:dev` and run `./pipets-dev doctor`. Before using `--fresh`, stop launching runs. Wiping a nonempty directory requires a `.pi-pets-dev` marker or a recognized unmarked layout with `state/runs/`; skills and prompt files alone are not enough. The installer refuses a symlinked dev directory, an active run lock, or a task stack without a supported `run.json`; it does not guess Compose project names from legacy state.
- `npm run update:runtime-deps` — Maintainers only: refresh the digest of the current Node image tag, the image’s npm pin, and direct runtime dependencies. Requires npm, registry access, and non-root Docker/Buildx access. Before writing the updated pins it builds a temporary candidate and runs the offline Git and agent RPC checks. Build or probe failure leaves the checkout unchanged. Review `git diff -- Dockerfile package.json package-lock.json`, then run `npm ci`, `npm run check`, `npm test`, and `npm run test:docker-recovery` before committing. It never replaces the dev or installed image tag.
- `npm run update:dev-deps` — Maintainers only: refresh all direct `devDependencies` to exact versions and update the lockfile. No Docker build or runtime upgrade. Run `npm ci`, `npm run check`, and `npm test` to verify the new toolchain.
- `npm run build:image:dev` — Build the dev agent image (`pi-pets:dev`).
- `./pipets-dev ...` (or `./pipets ...` without `PI_PETS_HOME`, `pipets --dev ...`, `PI_PETS_DEV=1`) — Run in isolated **dev mode**:
  - Data (`projects/`, `actions/`, `state/`) lives in `~/pi-pets-dev` (override with `PI_PETS_DEV_HOME`), keeping both the Git checkout and your installed `~/pi-pets` untouched.
  - Settings are read from `settings.json` in the selected dev home.
  - Templates, schema, and `Dockerfile` are read live from the checkout (`ASSETS`).
  - Uses Docker image `pi-pets:dev` (override with `PI_PETS_IMAGE`).
- `npm run build:binary` / `npm run pack:npm` — Build Linux release archive or npm package (uses Bun pinned in `mise.toml`).

## Install

**Coming from pi-stick?** Install pi-pets in a new directory. There is no upgrade from `pistick` to `pipets`, and pi-pets does not import old settings, projects, or runs. Keep your old installation if you still need that data.

Requires Linux, Git, util-linux `flock`, and Docker with Compose/Buildx. Installation does not require model credentials. To run actions, configure credentials in Pi for built-in providers or use the separate Antigravity login. The agent image builds from the supplied `Dockerfile` and `package-lock.json` (from the checkout in dev mode). Building does not require host npm, update dependencies, or start a container. Use `pipets doctor` to check the result.

### npm (Node.js 24.12+)

```sh
npm install -g @riddlerrr/pi-pets
pipets containers build
pipets doctor
```

### Interactive Linux installer

Run `./scripts/install.sh` as your normal user (no sudo). Choose a **new directory** (default: `~/pi-pets`). The installer verifies the Linux release archive for your architecture, puts the CLI and its `share/` files in `releases/<version>/`, and creates `~/.local/bin/pipets` to launch `current/pipets`.

Run `pipets update` to install a newer stable GitHub release without prompting. The command verifies the exact archive digest and version before switching `current`. If a task is active, `update` exits before contacting GitHub or Docker. Settings, projects, actions and run history stay in place; keep custom files outside `releases/`. Older release directories are left in place. Source, npm, unpacked and dev installs must be updated manually.

Even when the CLI is already current, `update` checks the agent image and rebuilds it if needed. If Docker is unavailable or the build fails, the CLI stays current and `update` exits successfully with a warning. Retry with `pipets containers build` before starting a task.

### Source install (Node.js 24.12+)

The host and agent image use a private, versioned protocol. After a protocol change, run `pipets containers build` before starting or resuming an agent; there is no compatibility mode for older images.

The host CLI runs directly from TypeScript using Node built-ins only (no host npm runtime dependencies). Dependencies for `runtime/main.ts` (`@earendil-works/*`) live inside the Docker image:

```sh
ln -s "$PWD/pipets" ~/.local/bin/pipets
pipets containers build
pipets doctor
```

## Create a project

Point your host agent at the [main pi-pets skill](../skills/pi-pets/SKILL.md), at `$PI_PETS_HOME/current/share/skills/pi-pets/SKILL.md` for managed installs. It describes when to load each specialist. For project setup, `pipets create project` prints the [project-create skill](../skills/pi-pets/project-create/SKILL.md) path directly. No agent-specific plugin or container mount is needed.

```sh
pipets create project my-app               # prompts for Git URL or local path
pipets create project my-app --repo https://github.com/OWNER/REPO.git
```

By default workspaces live under `$PI_PETS_HOME/projects/`. To override, create `$PI_PETS_HOME/settings.json` (default: `~/pi-pets/settings.json`):

```json
{
  "projects_dir": "/srv/pi-pets/projects",
  "default_model": "openai-codex/gpt-6.2-sol"
}
```

Choose a dedicated `projects_dir` outside the operator `skills/` directory and the checkout’s `skills/`, `prompts/`, and `runtime/` directories.

A project name can be a symlink to a directory in a separate, trusted configuration repository. For example, with the default projects directory:

```sh
mkdir -p ~/pi-pets/projects
ln -s ~/work/unclass-teachers-config/pipets ~/pi-pets/projects/unclass-teachers-agent
```

Keep `compose.yaml` and `actions/` in that configuration directory. Clone the application into its `repo/` and add `/pipets/repo/` to the configuration repository’s root `.gitignore`. Use the link name in CLI commands. Only link to a checkout you trust: project hooks can run on the host.

Each project contains `repo/` (your local Git clone), `project.json`, `Dockerfile`, `compose.yaml`, `compose.override.yaml`, `setup-project`, and `AGENTS.md`.

- Edit `compose.yaml`, `Dockerfile`, and `setup-project` so `runner` and any companion services (`web`, `db`, `redis`, etc.) bring up your full local dev environment.
- `create project` records your numeric UID and GID in `services.runner.build.args` so the runner can use the private workspace and scratch directories. Custom services that access these directories should use the same IDs.
- The `bash` tool takes `command`, optional `service` (default: `runner`), and optional `timeout` in seconds (no default). It uses `/workspace/repo` in `runner` and the container’s configured working directory in other services. The target must be permitted by the agent’s `allowedServices`. Each target needs `sh`, `setsid`, `mktemp`, `mkfifo`, `cat`, and `rm`. Cancellation or timeout kills the command’s process group inside the target container. Commands use Bash when installed, otherwise `sh`. Output streams into the tool result (last 2,000 lines or 50 KiB); longer output is saved under the agent’s `/scratch` directory, up to the first 32 MiB per command. Exceeding this limit warns without stopping the command. `tools.bash({command, service, timeout})` in Codemode returns the `pi-durable` result: `output` (the same retained tail as the model), `truncated`, `exitCode`, and optional `fullOutputPath`. Use `tools.read({path: result.fullOutputPath})` to read earlier lines when a complete log is available. Above 32 MiB the warning names the partial log; `fullOutputPath` is omitted. When upgrading, replace `exec` with `bash` in action tool lists and prompts, and rebuild the agent image. Finish existing runs before upgrading; their pinned tool lists are not migrated.
- `read` uses Pi line ranges (`offset` starts at line 1; `limit` counts lines), not the character ranges used by earlier pi-pets versions. Text is capped at 2,000 lines or 50 KiB. JPEG, PNG, GIF, WebP and BMP files are returned as images, including via `tools.read()` in Codemode. Directories are no longer listed: use `bash` (`ls`) or `find` instead. Workspace, `/scratch` and `/context` path restrictions are unchanged. Rebuild the agent image before using the new contract.
- `edit` uses Pi’s `{path, edits: [{oldText, newText}]}` format, directly or via `tools.edit()` in Codemode. Every replacement must match a unique, non-overlapping block of the original file. If any block fails, none are applied. Matching and line endings follow `pi-durable`; editing a file with mixed LF and CRLF can normalize untouched lines. Successful calls include a diff in the tool result details; Codemode receives the success text. Replace old `target`/`replacement` calls in your actions and prompts; `replaceAll` is no longer supported. Read-only agents can edit only their own `/scratch/<agent>` files.
- `write({path, content})` creates parent directories and creates or replaces a UTF-8 file. The same call is available as `tools.write()` in Codemode, with the same workspace and scratch restrictions. Within one agent runtime, `write` and `edit` share Pi’s per-file queue. Calls enter the queue as their paths resolve, so await one mutation before starting another that depends on it. The queue does not lock out shell commands or other processes.
- Keep `runner` on the default task network so the agent can reach it. Omitting `networks` uses the default; if you list networks explicitly, include `default`. Other services may use private networks.
- Keep host bind mounts and published host ports in `compose.override.yaml` (dev-only). Tasks use only the base `compose.yaml` with isolated per-task mounts and networks.
- Optional: an executable `prepare-runner-build` beside the operator's `compose.yaml` can stage a checkout-specific runner build context. Before task Compose is materialized, pi-pets runs it on the **host** from the project folder with two absolute arguments: the selected checkout and a private run-local output directory. It replaces only `services.runner.build.context` with that directory. Keep the hook idempotent; it can be replayed before setup, with an empty output directory on every attempt. Never execute checkout code on the host or follow checkout symlinks into host files. Plain development Compose does not invoke the hook; stage its context explicitly.
- Document build, test, and local service URLs in `AGENTS.md`; it is automatically included in agent instructions.

For a read-only service config, use Compose `configs` in the base `compose.yaml`. For example, if your project has an `nginx.conf` next to `compose.yaml`:

```yaml
configs:
  nginx_conf:
    file: ./nginx.conf
services:
  web:
    image: nginx:alpine
    configs:
      - source: nginx_conf
        target: /etc/nginx/nginx.conf
```

Only regular files resolving inside the project folder and outside `repo/` are supported. External, inline and environment-sourced configs are not supported. Keep credentials out of these files. Compose `secrets` are not supported in the base recipe.

## Customize agent instructions

The default guidance for every agent ships in `share/prompts/SYSTEM.md` (`prompts/SYSTEM.md` in a checkout). To add a preference and keep future defaults, create `APPEND_SYSTEM.md` in your pi-pets home (normally `~/pi-pets`, or `~/pi-pets-dev` in dev mode). To replace the default guidance, create `SYSTEM.md` there instead. If both exist, the addendum follows the replacement.

Only regular files in the operator's pi-pets home are used as overrides, never files from the project checkout. Upgrades preserve these files. Each new run pins the resolved text alongside its action; edits need no image rebuild and do not affect `resume` or `continue`. Workspace facts, tool permissions, project notes, and action instructions remain separate. Don't put secrets in prompts: the text is stored in the run and sent to the model.

## Skills for action agents

To share a workflow with the agents that work on a repository, commit a bundle such as `.agents/skills/db-review/SKILL.md`:

```markdown
---
name: db-review
description: Review SQL migrations for locking and rollback risks.
---
Read `references/checklist.md` before reviewing a migration.
```

Each new run discovers bundles in this order. The first bundle with a given name wins, including its supporting files:

| Priority | Source |
| --- | --- |
| 1 | `<resolved-action-dir>/skills/<name>/` |
| 2 | `<project-folder>/skills/<name>/` (beside `repo/`) |
| 3 | `<pi-pets-home>/skills/<name>/` |
| 4 | `.pi/skills/<name>/`, then `.agents/skills/<name>/`, at the selected Git commit |

**Repository discovery defaults to on.** A PR can change descriptions, instructions, or scripts. Set `"repoSkills": false` in the trusted action's `action.json` for external PR review or any action that should advertise only operator guidance. This does not hide ordinary checkout files. Host-agent skills (`share/skills/pi-pets/` and your personal Pi directories) are not imported. If the data home is the source checkout, its top-level `skills/` is reserved for host skills; use a separate data home for global action-agent skills.

Orchestrators and workers see the skill catalog if they can read it: `read` is preferred, with `bash` on the permitted `runner` service as a fallback. Bash access only to another service does not qualify. When a description matches, the model can read `/skills/<name>/SKILL.md`. Bundles are read-only in the agent and `runner`; scripts run only if called with the action's existing tool and service permissions. Discovery does not execute anything on the host. `resume` and `continue` verify and reuse the pinned bundles. Start a new run to pick up changes; no rebuild is needed for skill edits.

For a workflow an agent must receive, add `"requiredSkills": ["db-review"]` inside that agent’s `action.json` configuration (`orchestrator` or `agents.<name>`). Its initial instructions include the pinned bodies in declaration order, even for hidden skills or agents without file tools. Other agents do not receive those bodies automatically. This grants no access to supporting files. Missing, empty, or oversized required skills fail the run before hooks or services start (128 KiB combined `SKILL.md` bytes per agent). Normal precedence and `repoSkills` still apply.

Use a directory name of up to 64 lowercase letters, digits and single separating hyphens. Omit `name` to use the directory name; an explicit `name` must match it. UTF-8 BOMs and LF, CRLF and CR line endings are accepted. Use a plain, quoted or indented block description of up to 1,024 characters; wrapped plain descriptions fold indented continuation lines with spaces. Inside single quotes, write `''` for an apostrophe. This is a frontmatter subset, not general YAML. `disable-model-invocation: true` hides an entry from the prompt. No `/skill:` command is provided. Keep secrets out of bundles. SKILL.md is limited to 128 KiB. At most 64 skills are selected; repository bundles have a shared import budget of 512 regular files and 16 MiB. Unsafe or oversized repository bundles are skipped (`pipets show RUN_ID` shows pinned winners, hidden skills, collisions and skip reasons); invalid operator skills fail launch. Links are not followed.

## Author actions

A fresh install has no actions. Create global actions (`$PI_PETS_HOME/actions/<name>/`) or project-specific actions (`projects/<project>/actions/<name>/`, which override global actions of the same name):

```sh
pipets create action my-action
pipets create action my-action --project my-app
pipets actions --project my-app
```

Each action directory contains `action.json` (validated against `action.schema.json`), Markdown instruction files, and optional trusted host hooks (`prepare`, `after`). Unknown manifest fields, duplicate stage names and undeclared `--input` keys are rejected. For enabled `bash`, `logs`, and `restart` tools, omitting `allowedServices` or specifying `["*"]` permits every project service. An explicit list restricts targets; `[]` permits none. Without a target, `bash` selects `runner`, `logs` reads only permitted services, and `restart` requires an explicit service. `ps` still lists the stack. On launch, each `allowedServices` entry must name a service in the selected project or be `*`. Action configs inside an untrusted `repo/` are never auto-loaded.

### Multi-agent `action.json` example

```json
{
  "$schema": "../../action.schema.json",
  "name": "deep-check",
  "description": "Parallel specialist analysis followed by orchestrator synthesis",
  "model": "openai-codex/gpt-6.2-sol",
  "hooks": {
    "prepare": "hooks/prepare.sh",
    "after": "hooks/after.sh"
  },
  "orchestrator": {
    "instructions": "orchestrator.md",
    "mode": "read-write",
    "tools": ["read", "write", "edit", "codemode", "bash", "logs", "ps", "restart", "delegate"],
    "allowedServices": ["runner"]
  },
  "agents": {
    "security": {
      "description": "Audit auth, input validation, and secrets",
      "model": "anthropic/claude-sonnet-4-5",
      "instructions": "agents/security.md",
      "mode": "read-only",
      "tools": ["read", "write", "grep", "find", "codemode", "bash", "logs", "ps"],
      "allowedServices": ["runner"]
    },
    "tests": {
      "description": "Verify behavior against the running stack",
      "instructions": "agents/tests.md",
      "mode": "read-only",
      "tools": ["read", "write", "grep", "find", "codemode", "bash", "logs", "ps"],
      "allowedServices": ["runner"]
    }
  },
  "stages": [
    {
      "name": "analyze",
      "parallel": ["security", "tests"],
      "prompt": "Investigate the codebase and report verified findings."
    }
  ]
}
```

- **Orchestration modes**: Static `stages` run in order. Agent names must be unique within each `stage.parallel` list and each `delegate` call, but may recur in later stages or calls. Each stage’s agents run in parallel and receive the task plus the immediately preceding stage’s results by default (`"stageContext": "previous"`). Set `"stageContext": "all"` at the top level of `action.json` to include all earlier stages’ results in order. This repeats more input tokens for each later agent. Every agent in a static stage must finish successfully before the next stage runs. On `resume`, a failed agent gets a fresh attempt; successful siblings are not rerun. Inspect any changes a failed agent made before retrying. The orchestrator receives all stage results only after the last stage succeeds. For best-effort work where the orchestrator decides how to handle errors, enable `delegate` instead.
- **Thinking level**: Set `"thinkingLevel": "high"` (for example) in `orchestrator` or `agents.<name>`. It applies to both staged and delegated work, and is pinned for `resume` and `continue`. Omit it to keep the existing default: pi-pets requests no particular reasoning effort. When set, the level must be one of `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, and supported by the configured model catalog; the run fails before the first model request otherwise.
- **Final stage as report**: Omit `orchestrator` when the last stage has exactly one agent. Its nonempty answer becomes `report.md` without a synthesis call. If the report writer (orchestrator or single final agent) answers with no text, it gets one reminder in the same conversation. A second empty answer fails the run. `resume`, per-agent outputs, diff capture, and the `after` hook work as usual; `continue` requires an orchestrator.
- **Interrupted delegation**: `pipets resume RUN_ID` resumes the same `delegate` call. Completed workers return their saved answers without another model request; unfinished workers resume their existing conversations. Results stay in the requested order. An interrupted model request may be retried; changes made by tools are not rolled back. This requires a run started with the new runtime; rebuild the agent image before starting one.
- **Permissions & scratch isolation**: All agents in a task share the checkout at `/workspace/repo`, the same path used by `bash` in `runner`. Repo-relative paths work in file tools and in the runner’s default working directory. `read-only` agents cannot modify the checkout via file tools, but each agent gets its own writable `/scratch/<agent-name>` directory (visible in both containers) for ad-hoc test scripts and experiments. Codemode saves truncated output and images under the calling agent’s scratch directory. Changes in Git's tracked-file status produce a warning after all-read-only batches and after a read-only orchestrator turn without `delegate`. The latter skips orchestrators with delegation because a worker may legitimately write to the shared checkout. This check does not inspect untracked files or enforce filesystem permissions.
- **File search**: The native `grep` and `find` tools are off by default for all agents. To enable either one, include it in that agent’s `tools` list alongside the other tools it needs (an explicit list replaces the defaults). Both use ripgrep in the agent container. Directory searches respect `.gitignore` and skip `.git` and `node_modules`. `find.query` filters relative paths by literal substring, not glob. `grep` is literal by default; `regex: true` uses ripgrep's default regex syntax, which does not support JavaScript lookaround or backreferences. In Codemode, `find` returns `{ files, truncated }` (paths relative to the search directory) and `grep` returns `{ matches, truncated }` (formatted match lines). If `truncated` is true, narrow the search; neither tool paginates.
- **Trusted host hooks**: `prepare` runs on the host before starting the project stack (and can write read-only files into `$PI_PETS_CONTEXT`, mounted at `/context:ro`). `after` runs after completion with paths to the report and `changes.patch`.
- **Models & auth**: Use `provider/modelId` from a built-in Pi provider, or the dedicated Antigravity integration below. Arbitrary host Pi extensions are not loaded. For built-in providers, when local credential type metadata is absent, the host asks Pi with `pi auth check --json`. Credentials are exported via `pi auth print-api-key` or `pi auth print-bearer-token` and passed to the ephemeral container strictly over stdin. During a run, only providers for which Pi exported an OAuth bearer at startup can renew it.

## Run and manage tasks

```sh
pipets run my-app my-action [--ref BRANCH_OR_SHA] [--input KEY=VALUE]... [--model PROVIDER/MODEL] [--agent-model NAME=PROVIDER/MODEL]... [--mcp-config FILE] [--keep-up] ["Prompt"]
pipets projects
pipets show RUN_ID
pipets runs [--all]                    # list active (or all) runs
pipets follow RUN_ID                   # stream progress (Ctrl-C detaches)
pipets continue RUN_ID "Follow-up"     # after success, start another turn in the same session & workspace
pipets resume RUN_ID                   # resume the interrupted initial turn or follow-up
pipets diff RUN_ID                     # show changes made in the task workspace
pipets kill RUN_ID                     # forcibly interrupt an active attempt
pipets containers stop RUN_ID          # stop an inactive run's project containers; keep its workspace and history
pipets cleanup [--dry-run] [--days 7]  # delete old finished or interrupted runs, including volumes & sessions
pipets doctor                          # check Docker, image self-check, auth, recipes & actions
pipets containers status               # compare installed build inputs with the image fingerprint
pipets containers build                # (re)build the configured agent image from the shipped lockfile
```

To change models for one run, pass `--model PROVIDER/MODEL`. It replaces the action or settings default, but agents with an explicit model keep it. Use `--agent-model NAME=PROVIDER/MODEL` to override a named worker or the `orchestrator`; repeat it for different agents. For example:

```sh
pipets run my-app deep-check --model anthropic/claude-sonnet-4-5 --agent-model orchestrator=openai-codex/gpt-6.2-sol
```

These flags do not edit the action or settings. Each worker uses its selected model in both stages and delegation; `resume` and `continue` reuse the models pinned at launch.

Public commands accepting `RUN_ID` also accept a unique prefix of at least eight lowercase hex digits. Ambiguous prefixes never select a run.

For `run` and `continue`, `-h` and `--help` show usage before the first prompt word and are literal text after it. Use `--` to end option parsing when the prompt itself starts with a flag: `pipets run my-app my-action -- --help`.

### MCP tools in a run

Place an optional `mcp.json` next to the project's `compose.yaml` (not inside `repo/`). For example, to let agents search a docs service on the run's Compose network:

```json
{
  "mcpServers": {
    "docs": { "url": "http://docs:8000/mcp" }
  }
}
```

With a server that exports `search`, an enabled agent can call `mcp__docs__search` directly. If it also has Codemode, `return await api("mcp__docs")` shows that namespace’s tools and `return await api("mcp__docs__search")` shows the call signature. Discovery does not grant access. Use a Compose service name, not `localhost` (which means the agent container). Only Streamable HTTP tools are supported; no stdio commands, OAuth sign-in, or host Pi config are loaded.

- **One run:** `pipets run my-app my-action --mcp-config ./other-mcp.json "Search the docs"` replaces the project list, rather than merging it. Use `{"mcpServers":{}}` for none. `resume` and `continue` keep the pinned URLs and credential names but reconnect to the servers.
- **Startup:** Servers connect in parallel. On a new run, agents with Codemode can start while discovery is pending. A script can call a known tool such as `await tools.mcp__docs__search({query: "install"})` while its namespace is connecting. Only that call waits (up to one minute). Direct calls become available on subsequent model requests. MCP agents without Codemode wait for discovery before their first request, as do resumed runs and follow-ups.
- **Discovery failures:** `pipets follow` names each unavailable server. Agents with Codemode can continue using other tools and servers. A call waiting for the failed server gets a tool error, and the agent can decide whether to proceed. An agent with `mcp` but without `codemode` requires all servers: discovery failure blocks that agent before inference, even on resume. An unused direct-only agent does not block the run. Invalid configuration and missing local credentials still fail before discovery.
- **Access:** Read-write agents get `mcp` in their default tools. Read-only agents and agents with explicit `tools` lists need `"mcp"` in the list. This grants **all tools on the configured servers**, including remote writes; grant only servers and accounts you trust. When no agent has access, no connections are opened.
- **Bearer authentication:** For an HTTPS endpoint, add `"credential": "docs"` alongside its URL. Keep `mcp-credentials/docs.json` in your pi-pets data home (default `~/pi-pets`, dev `~/pi-pets-dev`), outside Git and build contexts, with mode `0600`. It contains `{"url":"https://docs.example/mcp","token":"<bearer token>"}`; the URL must exactly match. Only the reference is snapshotted. Each agent-container launch reads the current token and receives it over stdin. Inline headers, URL credentials, query strings, and redirects are not accepted.

After upgrading, run `pipets containers build` so the image understands the new host protocol. Existing runs without a pinned MCP configuration remain unchanged.

### Google Antigravity (Linux x86-64)

Antigravity uses a separate Google account session managed by the official ACP server, not a Gemini API key or a bearer token exported by host Pi. In dev mode:

```sh
./pipets-dev containers build
./pipets-dev auth login antigravity-acp
./pipets-dev auth check antigravity-acp/gemini-4-carbon
./pipets-dev run my-app simple-review --model antigravity-acp/gemini-4-carbon 'Review HEAD~1..HEAD'
```

Use an existing project and trusted review action. For an installed build use `pipets` instead of `./pipets-dev`. `auth login` builds the optional image (including the checksum-pinned Google ACP 1.5.2 Linux x64 download). Open the Google link in a browser and paste the **final localhost URL** into the hidden terminal prompt, never into chat or a report. Subsequent containers reuse this login; the default dev home uses the `pi-pets-dev-acp-google` Docker volume. Removing the volume forgets the login. Regular built-in providers do not require this image or login.

`auth check` (also available as `npm run test:antigravity:live`) is a **live, quota-consuming** inference with a fixed harmless prompt and no project or tools. Use an exact model ID advertised by Antigravity; selecting an unavailable model never falls back to another model. The adapter uses the server's default reasoning effort. Auth failures, unavailable models and quota/rate limits are separate diagnostics.

Only the ACP container mounts the profile. It has no checkout, host Pi/Gemini configuration, or Docker socket. Its pinned server disables all native tools; the Pi extension's loopback MCP bridge returns action tool requests over a run-private Unix socket. The ordinary pipets tool policy still decides where commands run. `pipets kill RUN_ID` stops both containers; interrupting `follow` alone is not a run cancellation.

### Run lifecycle

A new task clones the local project checkout and points its `origin` at `project.json`’s `source` before running the `prepare` hook. Use a credential helper or SSH key; source URLs with embedded credentials, a query string, or a fragment are rejected. `--ref` uses a locally available commit or branch first; only a missing ref triggers a fetch from `origin`. It does not refresh existing branches or update the shared project checkout. For manually configured projects without `project.json`, `origin` remains the local project checkout.

Each run mounts only `state/runs/<id>/session/` at `/sessions`; the orchestrator and its subagents share that SQLite database. `containers stop` preserves it and `cleanup` removes it with the run. Legacy `state/sessions/` databases are neither migrated nor used. `continue` refuses a missing session without changing the run. Before the first agent launch attempt, `resume` may initialize a session; after that attempt is recorded, a missing database is an error even if Docker never started.

`kill RUN_ID` targets only the active attempt. It forcibly terminates its detached worker process group (including ordinary host hooks), removes the run-owned agent, and stops the project stack even with `--keep-up`. The run remains interrupted: inspect partial changes with `diff` before `resume`. Killing a run does not roll back hook side effects, recall requests already accepted by a model provider, or stop processes a hook deliberately detached.

`diff`, `kill`, and `containers stop` use the saved run, not the current project directory. You can still inspect changes or stop the run’s containers after moving or deleting the project.

`containers stop` is not cancellation: it refuses while the worker holds the run lock. If the worker dies during a model request, the agent exits on stdin EOF. As a fallback, `containers stop` and `resume` remove a leftover `pi-pets-agent-RUN_ID` container only after verifying its `pi-pets.run` label under the lock. Unrelated containers are left alone.

For new runs, `resume` reuses completed static stages and their outputs, and reconnects to ongoing submissions in an interrupted stage. In both stages and delegation, a worker whose submission was already unanswered when the runtime restarted gets a new attempt in the same conversation. Successful siblings keep their answers. Resuming a follow-up never starts the initial stages. Runs created before stage checkpointing have no saved stage results.

`pipets follow` labels agent starts, completions and failures. The orchestrator’s completion line counts failed delegated tasks in the current turn, including those restored on `resume`. A follow-up starts a new count. A worker failure in a required stage still blocks the next stage. Agent completion does not mean the host has finished saving the report, running hooks or stopping containers.

When a file or Compose service request is denied, `pipets follow` names the agent and the restriction. For example, a read-only worker that tries to write to the checkout gets a reminder to use its own scratch directory. A denied service request lists the permitted services. Bash activity lines omit the command, even when the host permits it.

For unavailable tools, `follow` distinguishes disabled built-ins from tools that require a direct call or a Codemode script. A script that catches a missing-tool error itself may produce no notice. These messages do not grant access or prompt for approval.

A tool can request that a generation end. If work scheduled after an answer is interrupted, `follow` warns separately. These notices are best-effort: a crash can prevent delivery. They do not change the stored answer or trigger a retry.

When a Codemode script finishes, `pipets follow` groups its recorded tool calls under the agent’s name in call order. Each row shows the outcome, duration when available, and any recorded file path or Compose service. The summary omits commands, file contents, MCP arguments and raw errors. For more than 50 calls it shows the first and last 25. A timeout can leave completed changes in place, even if the deadline passed while the runtime was down. Check `pipets diff RUN_ID` and any external effects before retrying.

If an image upgrade changes Codemode’s replay version (as in Pi 1.9 → 1.10), `resume` can continue the conversation, but the model receives a tool error instead of the interrupted script’s result. `pipets follow` warns about incompatible replays and interrupted tools that may have partially run. Finish the run on the old image when possible. Otherwise, check for partial changes and external side effects before resuming.

Before the first worker starts, `run` pins the resolved action (including project overrides, agent instructions and permissions, stages, effective model IDs, and project `AGENTS.md`) and the entire action directory (regular files and directories only; symlinks and special files are rejected) in the host-only `state/runs/<id>/action-snapshot/`. `resume` and `continue` verify this snapshot before changing the turn. Missing, legacy, or corrupt snapshots require a new run; existing history is preserved. Editing an action does not revoke existing runs. Model catalogs, credentials, and the run’s service and `/context` listings remain live. The agent prompt lists regular files recursively by path relative to `/context`, without following symlinks.

Hooks execute the saved script (`$0`) with the task checkout as their working directory. `PI_PETS_ACTION_DIR` points to the saved action tree, and `PI_PETS_HOOK_SOURCE_DIR` to the script’s directory in that tree. Relative paths to helpers and templates keep working even if the original action is removed.

After Compose starts, the runner uses `/bin/sh` to check for `/usr/local/bin/setup-project`. If absent, setup is skipped; if present, it must be executable and exit successfully. The scaffold includes a no-op script; to remove it, also remove its `COPY` from the project Dockerfile. If it fails or is interrupted after it may have changed files or volumes, plain `resume` refuses to rerun it. Inspect the effects and use `pipets resume RUN_ID --retry-hook` only when repeating setup is safe. A completed setup is not repeated on resume or follow-up. After setup, `resume` uses `compose start` and fails rather than rebuilding if the existing stack cannot start. An interrupted checkout, before any hooks or agents run, is cloned again.

Host hooks may have external side effects. If a hook started but its success was not recorded, inspect the run and external state first. Use `pipets resume RUN_ID --retry-hook` only if it is safe to execute that hook again. This is not an exactly-once guarantee for commands interrupted mid-execution.

Once a task can run project code, Git inspection (including `pipets diff`) runs in the pi-pets image with a read-only workspace and no network. Rebuild the image after upgrading to a version that requires Git in the image. Trusted host hooks remain the operator’s responsibility.

The host atomically records the current turn, its next step and its outcome in `state/runs/<id>/run.json`. `resume` keeps the request ID; `continue` publishes a new request only after success. If only Compose stop failed, resume retries only the stop. Runs created before this checkpoint format cannot be resumed or continued; cleanup skips them without deleting their data.

After an agent turn succeeds or returns an error, `run.json` records the latest session-wide `usage` snapshot: token counts and costs by model (`usage.models`) and by tool reporting usage (`usage.tools`). It includes committed stage, delegation, and compaction usage. `resume` and `continue` replace the snapshot rather than adding to it. A hard stop can leave an older snapshot, or no `usage` field at all; missing data is not zero cost. These figures are not a provider invoice.

Each accepted `continue` starts a numbered turn; `resume` keeps the same number. Reports and subagent outputs are preserved in `turns/<n>/`. Top-level `report.md` and `outputs/` resolve through `latest` to the last published agent response, even if the current turn has not produced a report. If that response has no subagent outputs, the `after` hook receives no `PI_PETS_OUTPUTS_DIR`. Older run checkpoints without turn numbers cannot be resumed.

Multiple tasks can run concurrently across the same or different projects. When a run finishes, its project containers are stopped (`docker compose stop`) to free CPU/RAM while preserving workspace files, volumes, `report.md`, `outputs/*.md`, `changes.patch`, and the Pi Durable SQLite session until `pipets cleanup` (pass `--keep-up` to keep containers running).
