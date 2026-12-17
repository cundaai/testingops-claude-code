---
name: review
description: Go through the cases the impact analysis says a change makes wrong or leaves uncovered, and update or add them with the user's approval. Use after the impact skill, or when the user asks to update or write the tests for their change.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetCase, mcp__plugin_testingops_testingops__testListBranchDrafts
---

# Review and update the cases for this change

Needs the `impact` skill's answer for the current change (its change set and the three lists). If there is none,
run the `impact` skill first.

**Branch or main?** Read the change set's `branch` and `testingops config` → `defaultBranch`. On a feature branch (not the
default branch), every approved change is a **branch draft**: it changes nothing for anyone else, the branch's own runs use it,
and it is merged into the case when the branch is merged. On the default branch, changes go to the case itself.

For **each case to update**, one at a time:
1. `mcp__plugin_testingops_testingops__testGetCase` → note its `version`. If the read fails or the answer has no
   `version`, stop for that case and report the error: an update without the version it rests on is never sent.
2. Read the diff of the relevant files. Show the user the step that the change makes wrong, the current text and
   the text you propose, and why (cite the file and line of the diff). Change only what the diff makes wrong.
3. Only after the user approves that case (Claude Code also asks before each write; that prompt is part of the approval,
   never a reason to skip asking):
   - feature branch: `mcp__plugin_testingops_testingops__testSaveBranchDraft` with `caseId`, `baseVersion` = the version from
     step 1, `changeSetId`, the changed `fields` and a one-line `reason`. If the branch already has a draft of the case
     (`testListBranchDrafts`), apply the change to the draft's content and keep its `baseVersion`.
   - default branch: `mcp__plugin_testingops_testingops__testUpdateCase` with `caseId`, `baseVersion` = the version from step 1,
     the changed `fields` (send the whole `steps` list when steps change) and a one-line `reason` naming the change set.
4. `stale_base` (409) means someone changed the case after you read it. Nothing was saved. Read it again, show the
   user what changed, redo the proposal on the new version, and ask again. Never resend with the new number
   without reading the case; never overwrite a person's edit.

For **each case to add**: first ask TestingOps for the steps:
`mcp__plugin_testingops_testingops__testDraftCaseFromCode` with the project, the file `path`, `line` and `endLine` of the
added code (the changed code lines, or the method around them), the `symbol` if known, `code` = that code with its line
numbers and a few lines around it (at most 20000 characters), `count` 1 and `lang` = the user's language (tr or en). It
writes nothing; its `proposed` steps come from the project's knowledge, test data and house style. If it is not in your
tool list or proposes nothing, draft the case yourself (title, steps with one action each, an expected result where a step
checks something, the case's expected outcome) from what the diff introduces. Show it, and only after approval call
`mcp__plugin_testingops_testingops__testCreateCase` with a stable `key` (for example `<ISSUE>-<short-name>`) and
the project and the `codeRefs` the draft answer gave. New cases are drafts that a person approves in TestingOps.

Finish with what changed: case identifiers, old → new version (or "draft on <branch>"), and the cases the user declined.
When the branch is merged, `mcp__plugin_testingops_testingops__testPublishBranchDrafts { branch }` merges its drafts; a
`conflict` means the case changed on main in the same field: nothing was written and the project lead got a task.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
