---
name: defect
description: Report a failure from a TestingOps run as a defect with its evidence, and optionally open it in Jira. Use when a test failed and the user asks to file a bug, open a Jira issue or report the failure.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetExecution, mcp__plugin_testingops_testingops__testGetExecutionResults, mcp__plugin_testingops_testingops__testGetExecutionArtifacts, mcp__plugin_testingops_testingops__testReadExecutionArtifact, mcp__plugin_testingops_testingops__testTrackerLinks
---

# Report the failure as a defect

1. **Is it the product?** Read the failed result (`testGetExecution`, `testGetExecutionResults`). A run that was
   blocked (no device, missing data or account, engine error) is not a product defect: say so and stop.
2. **Gather the evidence** from the result, never from memory: the failed step and its index, expected and actual
   result, the screenshot and video links (`testGetExecutionArtifacts`), the device and platform, the case and its
   `caseVersion`, and from the run's `tested`: commit, `dirty`, diff hash, package version and sha256. On a mobile run
   whose result's `installedBuild.check` is not `verified` (or is absent), the device did not confirm which copy ran:
   say so to the user before filing, and put it in `environment` instead of naming the uploaded build as the one tested.
3. **TestingOps defect.** `mcp__plugin_testingops_testingops__testReportDefect` with `resultId`, a title that names
   the behaviour (not the test), `stepsToReproduce`, `expectedResult`, `actualResult`, `environment` (environment
   name, device, package version, commit and diff hash) and `evidence`. One failed result is one defect: if the
   answer says `deduplicated: true`, report that defect instead of opening another. Say the status the answer gives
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
