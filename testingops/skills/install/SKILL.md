---
name: install
description: Connect this repository to a TestingOps project. Use when the user installs the TestingOps plugin, asks to connect or set up TestingOps, or another testingops skill finds no project configured.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetMyContext, mcp__plugin_testingops_testingops__listProjects, mcp__plugin_testingops_testingops__testProjectReadiness, mcp__plugin_testingops_testingops__getIssue, mcp__plugin_testingops_testingops__testMatchRepository, mcp__plugin_testingops_testingops__testTrackerLinks, mcp__plugin_testingops_testingops__testTrackerGetIssue, mcp__plugin_testingops_testingops__testTmConnections, mcp__plugin_testingops_testingops__testListCases
---

# Connect this repository to TestingOps

The plugin talks to TestingOps through the `testingops` MCP server (the user's own sign-in, OAuth) and keeps
local state in `.testingops/` (git-excluded, never committed). The `testingops` command on PATH is the
plugin's local helper; it holds no keys.

1. **Sign-in.** Call `mcp__plugin_testingops_testingops__testGetMyContext`. If it fails with an authentication
   error or the server is not connected, tell the user to run `/mcp`, choose the `testingops` server of this
   plugin and finish the browser sign-in, then call it again. Do not ask for an API key and never write one
   into a file: the sign-in is the key.
   If the browser says the account is not in an organization or has no customer, TestingOps accounts are by
   invitation: the user opens the invitation e-mail or asks their organization's TestingOps admin; on testingops.ai
   they can request access at https://testingops.ai/?demo=1.
2. **Repository.** Run `testingops diff` and read `repository`, `branch` and `baseRef` from it (the change
   itself does not matter yet).
3. **Project.** If `testingops config` already has a `projectId`, show it and ask whether to keep it; keep it unless
   the user says otherwise. Otherwise call `mcp__plugin_testingops_testingops__testMatchRepository` with the
   `repository` from step 2: a project in its `links` is already linked to this repository as a code source, so
   suggest it first. Then list the projects with `mcp__plugin_testingops_testingops__listProjects` and
   pick the one this repository is tested in. If more than one project fits, ask the user which one (name them).
   Never guess a project of another customer. If none fits and the user wants one, offer to create it with
   `mcp__plugin_testingops_testingops__testCreateProject`: name from the repository, the kind (web, api,
   mobile_android, mobile_ios, mobile, desktop) asked from the user, never guessed, and for web or API the app's
   address (it becomes the address of Test and Dev). Only a customer admin may create projects; on
   `portal_admin_required` tell the user to ask their admin. Save it: `testingops config set projectId <id>`,
   `testingops config set projectName "<name>"` and `testingops config set companyId <companyId>` (the project's
   company). Always save the default branch: `testingops config set defaultBranch <branch>` (`main` included).
4. **First cases.** Read `mcp__plugin_testingops_testingops__testProjectReadiness` for the project. If `cases.total`
   is 0, impact analysis has nothing to select. If `mcp__plugin_testingops_testingops__testTmConnections` lists a
   connected test management tool (`connections`), ask whether the cases already live there: those are imported in TestingOps
   first (Test Management → Import from tool, with a preview). Otherwise offer to ask the project's test team for the first cases with
   `mcp__plugin_testingops_testingops__createRequest` (`requestType: test_request`), using the portal's request
   template "Test scenarios and cases from source code, whole repository" filled with this repository and branch,
   in the user's language (the cases are written in the request's language). Send it only after the user agrees
   to the text. Follow it with `mcp__plugin_testingops_testingops__getIssue`. Cases from code need the repository
   linked to the project in TestingOps: check with `testMatchRepository` (with `projectId`) before sending. If the
   project is not in its `links`, do not send the whole-repository request as if it could read the code: say so,
   and give the user the approval page (TestingOps origin + `approvePath`; a person with the right to manage
   integrations approves the link there) or, when `connections` is empty, the Integrations page (`integrationsPath`)
   to connect the provider first. A remote that is a local folder (`remote_local`) cannot be linked; code is never
   uploaded from it.
   If the project already has cases, read them with `mcp__plugin_testingops_testingops__testListCases` and ask only for what is
   missing: existing cases are never rewritten, changes to them are proposals a person approves.
   If the branch name carries an issue key (`issueKeys` of `testingops diff`) and
   `mcp__plugin_testingops_testingops__testTrackerLinks` lists a tracker for the project, the user may want cases for
   that issue instead: read it with `mcp__plugin_testingops_testingops__testTrackerGetIssue` (the project's own tracker
   link, never the user's personal tracker token) and send a `test_request` naming the issue, its acceptance criteria
   and the files changed on the branch. If the project has no tracker, say so instead of guessing the criteria. If the readiness lists no Dev or Test environment with an address,
   say that a run needs one and where: TestingOps, Test data screen of the project. If exactly one non-production environment
   has an address, save it as the default for runs: `testingops config set environmentId <id>`.
5. **Report** in one line, in the user's language, for example:
   `Connected: project Payment Demo, repository demo-pay-android, default branch main, impact index 26.11 14:02.`
   Take the index time from the context answer when it has one; otherwise say the index time is unknown. Do not
   predict what impact analysis will know: a project can have a code map loaded without a linked repository, and a
   customer sign-in is not offered the repository tools at all. The impact skill's `unmappedPaths` says which paths are unknown.

Suggest, but do not add yourself, these permission rules for the user's settings so routine reads do not prompt:
`mcp__plugin_testingops_testingops__testGet*` and `Bash(testingops *)`.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
