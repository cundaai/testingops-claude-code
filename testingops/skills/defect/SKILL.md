---
name: defect
description: Report a failure from a TestingOps run as a defect with its evidence, and optionally open it in Jira. Use when a test failed and the user asks to file a bug, open a Jira issue or report the failure.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetExecution, mcp__plugin_testingops_testingops__testGetExecutionResults, mcp__plugin_testingops_testingops__testGetExecutionArtifacts, mcp__plugin_testingops_testingops__testReadExecutionArtifact, mcp__plugin_testingops_testingops__testTrackerLinks, mcp__plugin_testingops_testingops__testAnalyseFailures, mcp__plugin_testingops_testingops__testCaseCodeLocations, mcp__plugin_testingops_testingops__testVerifyDefectFix
---

# Report the failure as a defect

1. **Is it the product?** Read the failed result (`testGetExecution`, `testGetExecutionResults`). A run that was
   blocked (no device, missing data or account, engine error) is not a product defect: say so and stop. Read the
   product's own classification of the failure with `mcp__plugin_testingops_testingops__testAnalyseFailures` (it writes
   nothing): `real_defect` and `existing_defect` point at the product; `test_maintenance` and `case_rewritten` mean the
   case is outdated (offer to update the case instead of filing); `environment_unhealthy` and the flaky decisions are
   not a verdict on the app. Say the decision and its `rationale`; do not invent another classification. To show the
   code the case covers, `mcp__plugin_testingops_testingops__testCaseCodeLocations` gives its files and lines.
2. **Gather the evidence** from the result, never from memory: the failed step and its index, expected and actual
   result, the screenshot and video links (`testGetExecutionArtifacts`), the device and platform, the case and its
   `caseVersion`, and from the run's `tested`: commit, `dirty`, diff hash, package version and sha256. On a mobile run
   whose result's `installedBuild.check` is not `verified` (or is absent), the device did not confirm which copy ran:
   say so to the user before filing, and put it in `environment` instead of naming the uploaded build as the one tested.
3. **TestingOps defect.** `mcp__plugin_testingops_testingops__testReportDefect` with `resultId`, a title that names
   the behaviour (not the test), `stepsToReproduce`, `expectedResult`, `actualResult`, `environment` (environment
   name, device, package version, commit and diff hash) and `evidence`. One failed result is one defect: when that
   result, or the same case failing at the same step the same way, already has an open defect, the call fails with
   409 `defect_duplicate` and nothing is filed. Report the defect in `existingDefect` (identifier and `url`) instead, and
   use its `id` in step 4. Only when the user, having seen it, explicitly asks for a separate defect, call again with
   `allowDuplicate: true`. A retry with the same `idempotencyKey` answers `deduplicated: true` with the same defect. Say the status the answer gives
   (`defectStatus`, `statusNote`): a new defect waits for triage.
4. **Tracker (only when the user asks).** First `testTrackerLinks` with the project: an empty `links` list means the
   project has no tracker, so say that the defect stays in TestingOps and stop; with more than one link, ask which one
   (name them) and pass its `linkId`; a link with `agentWrites: false` does not accept writes, say so. When
   `testTrackerLinks` is not offered, a 422 `tracker_link_missing` from the send means the same as an empty list.
   Then `mcp__plugin_testingops_testingops__testSendDefectToTracker` with the defect's `id` from step 3. TestingOps sends
   the evidence itself: reproduction, expected and actual, device, package version and sha256, commit and diff hash,
   the case version, the run link, and the failed step's screenshot and video as attachments. Do not write the issue
   text yourself and do not use `testTrackerCreateIssue`: that opens a bare issue without the evidence. Asking twice
   never opens two issues; the second send comments on the same one. Read `attachments` and `complete` in the answer
   and say plainly which attachment could not be uploaded.
5. Answer with the defect identifier (and the tracker key and link) and the evidence links.

## Verify a fix

When the user says they fixed a defect: `testGetCase` with the defect's key gives its id; `mcp__plugin_testingops_testingops__testVerifyDefectFix`
with that id names the defect's case (`caseId`) and what the runs since it was marked fixed say (`verdict`: `verified`,
`still_failing`, `not_run`). Run that case with the change (the `run` skill). Only if it passes, and only when the user agrees,
`mcp__plugin_testingops_testingops__testTransitionDefect` with `to: "fixed"` and a reason naming the run. That changes the
status in TestingOps only; the tracker issue (Jira…) is not changed. A defect moves to `fixed` only from `assigned`: a 422
answer lists the allowed next steps (`allowed`); say them and leave triage and assignment to the team. A passed result whose
`installedBuild.check` is `different_build` or `unconfirmed` says nothing about the fix: another build ran, or which build ran is not known.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
