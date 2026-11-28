---
name: install
description: Connect this repository to a TestingOps project. Use when the user installs the TestingOps plugin, asks to connect or set up TestingOps, or another testingops skill finds no project configured.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetMyContext, mcp__plugin_testingops_testingops__listProjects, mcp__plugin_testingops_testingops__testRepoInfo
---

# Connect this repository to TestingOps

The plugin talks to TestingOps through the `testingops` MCP server (the user's own sign-in, OAuth) and keeps
local state in `.testingops/` (git-excluded, never committed). The `testingops` command on PATH is the
plugin's local helper; it holds no keys.

1. **Sign-in.** Call `mcp__plugin_testingops_testingops__testGetMyContext`. If it fails with an authentication
   error or the server is not connected, tell the user to run `/mcp`, choose the `testingops` server of this
   plugin and finish the browser sign-in, then call it again. Do not ask for an API key and never write one
   into a file: the sign-in is the key.
2. **Repository.** Run `testingops diff` and read `repository`, `branch` and `baseRef` from it (the change
   itself does not matter yet).
3. **Project.** If `testingops config` already has a `projectId`, show it and ask whether to keep it; keep it unless
   the user says otherwise. Otherwise list the projects with `mcp__plugin_testingops_testingops__listProjects` and
   pick the one this repository is tested in. If more than one project fits, ask the user which one (name them).
   Never guess a project of another customer. Save it: `testingops config set projectId <id>`,
   `testingops config set projectName "<name>"` and `testingops config set companyId <companyId>` (the project's
   company). Always save the default branch: `testingops config set defaultBranch <branch>` (`main` included).
4. **Report** in one line, in the user's language, for example:
   `Connected: project Payment Demo, repository demo-pay-android, default branch main, impact index 26.11 14:02.`
   Take the index time from the context answer when it has one; otherwise say the index time is unknown. Do not
   predict what impact analysis will know: `testRepoInfo` can answer "no repository linked" while the project still
   has a code map loaded another way. The impact skill's `unmappedPaths` says which paths are unknown.

Suggest, but do not add yourself, these permission rules for the user's settings so routine reads do not prompt:
`mcp__plugin_testingops_testingops__testGet*` and `Bash(testingops *)`.
