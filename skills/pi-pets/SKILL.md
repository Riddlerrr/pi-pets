---
name: pi-pets
description: Use the pipets CLI to run actions in isolated workspaces, inspect results, or set up projects and actions.
---

# pi-pets

Run `pipets` on the host:

1. List workspaces with `pipets projects`, then available actions with `pipets actions --project PROJECT`.
2. Start a task with `pipets run PROJECT ACTION --ref REF "Task prompt"`. Omit `--ref REF` to use the default checkout. For one run, `--model PROVIDER/MODEL` changes the inherited default; `--agent-model NAME=PROVIDER/MODEL` selects a model for one worker or the `orchestrator`. The project’s `mcp.json` supplies MCP connections; `--mcp-config FILE` replaces them for this run. Keep the printed run ID.
3. Watch progress with `pipets follow RUN_ID`; inspect the run with `pipets show RUN_ID` or its changes with `pipets diff RUN_ID`.

This skill is for the host. To give a containerized action agent a skill, commit `.pi/skills/<name>/SKILL.md` or `.agents/skills/<name>/SKILL.md` in the project repo. Discovery is on by default; set `"repoSkills": false` in the trusted `action.json` for external PR review. Operator-owned bundles can go under `skills/` in the action directory, project folder (outside `repo/`), or pi-pets home. Use `requiredSkills` on an action agent to include selected bodies without relying on model discovery. `pipets show RUN_ID` explains pinned winners and skipped skills. Start a new run after editing a skill.

To set up a project, follow [project-create](project-create/SKILL.md). To add an action, follow [action-create](action-create/SKILL.md). For other commands, use `pipets --help`.
