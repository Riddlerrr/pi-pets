---
name: pi-stick
description: Use the pistick CLI to run actions in isolated workspaces, inspect results, or find project setup instructions.
---

# pi-stick

Run `pistick` on the host:

1. List workspaces with `pistick projects`, then available actions with `pistick actions --project PROJECT`.
2. Start a task with `pistick run PROJECT ACTION --ref REF "Task prompt"`. Omit `--ref REF` to use the default checkout. For one run, `--model PROVIDER/MODEL` changes the inherited default; `--agent-model NAME=PROVIDER/MODEL` selects a model for one worker or the `orchestrator`. The project’s `mcp.json` supplies MCP connections; `--mcp-config FILE` replaces them for this run. Keep the printed run ID.
3. Watch progress with `pistick follow RUN_ID`; inspect the run with `pistick show RUN_ID` or its changes with `pistick diff RUN_ID`.

This skill is for the host. To give a containerized action agent a skill, commit `.pi/skills/<name>/SKILL.md` or `.agents/skills/<name>/SKILL.md` in the project repo. Discovery is on by default; set `"repoSkills": false` in the trusted `action.json` for external PR review. Operator-owned bundles can go under `skills/` in the action directory, project folder (outside `repo/`), or pi-stick home. Use `requiredSkills` on an action agent to include selected bodies without relying on model discovery. `pistick show RUN_ID` explains pinned winners and skipped skills. Start a new run after editing a skill.

For other commands, use `pistick --help`. To create or configure a workspace, read [project-create](project-create/SKILL.md).
