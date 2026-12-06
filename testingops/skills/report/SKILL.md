---
name: report
description: Summarise a finished TestingOps run — what was tested, what passed, what failed and why — and file a defect for a real failure on request. Use when a run finishes, or the user asks for the result or report of a run.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetExecution, mcp__plugin_testingops_testingops__testGetExecutionResults, mcp__plugin_testingops_testingops__testGetExecutionArtifacts, mcp__plugin_testingops_testingops__testReadExecutionArtifact
---

# Report a run

1. `testGetExecution` for the run (from the conversation, or `testingops runs last`).
2. **What was tested** — one line from `tested`: commit (`headSha`/`commitSha`, short), uncommitted change yes/no
   and its diff hash (short), app version and sha256 (short) for each package, the device or browser (the `device` of
   the results; `tested` has none), and the case versions (`caseVersion` on each result; when a result has `ranDraft`,
   the case ran its branch draft: name it as "draft rev <revision> on <branch>, based on v<baseVersion>"). If `tested.appBuilds` is
   empty for a mobile run, or the build has no commit, say plainly that the tested code is not proven.
   `tested` names what the run was given, not what ran: when no case actually ran (`tested.nothingRan` is set and
   the builds are under `tested.appBuildsNotTested`, every result is an error or setup error, or
   `errorCode: all_cases_not_run`), say "nothing was tested" and name the build only as the one that was sent.
   For a web or API run (no `tested.appBuilds`), the commit and diff in `tested` name the change the run was recorded for,
   not the code that ran: the cases ran against the environment's deployed address. Say that, and never say the local
   change was tested unless the user said it is deployed there.
   For a mobile run, check each result's `installedBuild` when the answer carries it: `check: "verified"` means the
   device confirmed the uploaded package; `different_build` means another package ran, so that result is not about
   this build; `unconfirmed` means the device did not confirm which copy ran (an older copy with the same version code
   may have stayed installed). Quote its reason, and never call a result with `different_build` or `unconfirmed` a
   verdict on this build. When the answer has no `installedBuild`, say that which installed copy ran is not reported,
   so the uploaded build is what was sent, not proven to be what ran.
3. **Results** — passed / failed / other counts; for each failure: the case, the failing step, expected vs actual,
   and the failed step's screenshot: find it in `testGetExecutionArtifacts` and show it with `testReadExecutionArtifact`
   (run id and evidence id); when that tool is not offered, give the link.
4. Separate a broken run from a broken product: a missing device, data, account or environment error is a blocked
   run, not a defect. Say which it is before suggesting anything.
5. **Defect, only when the user asks** ("file a bug", "open a Jira issue"): follow the `defect` skill.
