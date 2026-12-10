# pi-pets: That's what you'll say when things don't go as planned ;)

Run custom AI workflows on a copy of your repo.

Your coding agent can also delegate work through the `pipets` CLI, then read the report or inspect the diff.

Each run gets its own Docker environment for your app and its services, so agents can test changes without touching your working tree or your local development database.

pi-pets uses [Pi Durable](https://www.npmjs.com/package/@earendil-works/pi-durable) to save agent sessions, so you can resume an interrupted run or follow up on a finished one.

## Install

On Linux (x86-64 or ARM64), use the Bash installer. You’ll need Git, curl, `flock`, and Docker with Compose and Buildx.

```sh
curl -fsSLo install-pi-pets.sh https://raw.githubusercontent.com/Riddlerrr/pi-pets/main/scripts/install.sh && bash install-pi-pets.sh
```

Accept the image build, then check with `pipets doctor`. Update later with `pipets update`.

Before running an action, configure your model credentials in Pi. Antigravity uses `pipets auth login antigravity-acp` instead.

## What can you set up?

You define your own actions. Here are four examples to try:

- **Review a PR your team’s way.** Give your action a GitHub PR link. Get findings with file and line references, based on your team’s checklist and tests.
- **Fix a GitHub issue.** Give your action an issue link. One subagent reproduces the bug while another traces the cause. The lead agent writes a fix and regression test; a reviewer subagent checks the patch. Inspect it with `pipets diff RUN_ID`.
- **Fix a failing CI check.** Give your action a link to the failed run. It reads the logs, reproduces the failure in Docker, and reruns the check after applying a fix. You get the patch and test output to review.
- **Deploy a release to staging.** Give your action a release tag. It runs your tests, triggers your deployment pipeline if they pass, and checks that the staging app is healthy.

## Set up a project

A **project** is your repo and the Docker setup it needs. Paste this into your coding agent on the host:

```text
Set up a pi-pets project using this skill:
https://github.com/Riddlerrr/pi-pets/blob/main/skills/pi-pets/project-create/SKILL.md
Ask for the project name first, then the repo URL or local path.
Once you have what you need, set it up and run one real check.
```

## Add an action

An **action** is a job you want agents to repeat. Give your host agent this prompt:

```text
Create a pi-pets action using this skill:
https://github.com/Riddlerrr/pi-pets/blob/main/skills/pi-pets/action-create/SKILL.md
Ask for the action name first, then the project and workflow.
Once you have what you need, create it and show me how to run it.
```

## Uninstall

Pick **one** prompt for your host agent:

**Keep my work**

```text
Remove only the pipets CLI for my install method. Stop if a run is active.
Keep my projects, actions, settings, history, Docker resources, and source repos.
```

**Remove my setup too**

```text
Remove the CLI and all projects, actions, settings, history, and Docker resources
owned by this pi-pets install. Stop if a run is active.
Flag unsaved work, list the exact deletion targets, and wait for confirmation.
Preserve original repos, symlink targets, Pi credentials, and unrelated Docker resources.
```

[Reference: npm install, configuration, commands, and development](https://github.com/Riddlerrr/pi-pets/blob/main/docs/reference.md)
