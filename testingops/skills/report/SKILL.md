---
name: report
description: Summarise a finished TestingOps run — what was tested, what passed, what failed and why — and file a defect for a real failure on request. Use when a run finishes, or the user asks for the result or report of a run.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetExecution, mcp__plugin_testingops_testingops__testGetExecutionResults, mcp__plugin_testingops_testingops__testGetExecutionArtifacts, mcp__plugin_testingops_testingops__testReadExecutionArtifact, mcp__plugin_testingops_testingops__testCompareExecutions, mcp__plugin_testingops_testingops__testGetRunCoverage, mcp__plugin_testingops_testingops__testGetRunCoverageFiles, mcp__plugin_testingops_testingops__testGetChangeCoverage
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
4. **Was it red before?** For a run with failures, `mcp__plugin_testingops_testingops__testCompareExecutions` with the
   run as `headExecutionId` (leave the base out: TestingOps picks the run it repeats, the suite's previous run or the
   previous run of the same cases, and says which in `baseChosenBy`). A case in `regressions` passed there and fails now;
   one in `stillFailing` was already red. Say "likely this change" or "not caused by this change" only when that earlier
   run had no `changeSetId` (it tested the base code): read it with `testGetExecution`; when it tested another change,
   say only "also failed in <run>, which tested another change". `noBaseline` and `notRun` decide nothing. A 404
   `no_comparable_run` means there is no earlier run to compare with: say so, do not compare with an unrelated run.
5. **Coverage, when the project is linked to CoverOps** — `mcp__plugin_testingops_testingops__testGetRunCoverage` with the
   run's id: for each case the lines and files of code it ran and its `percent` (of the application) and `touchedPercent`
   (of the files it reached), per platform and in total. When `percent` is null, CoverOps gave no totals: show lines and
   files only. Name each case in `notMeasured` with its reason; `not_measured` means the project has no CoverOps link,
   which is not the same as zero coverage.
   **Changed code, when the run tested a change** (it has a `changeSetId`, or the user asks "how much of my change did it
   run"): take the changed lines with `git diff -U0 --no-color <base sha>` (new-side line numbers of each hunk; new untracked
   files count whole), keep only code lines (leave out blank, comment, import/package and bracket-only lines and, in Java or
   Kotlin, annotation-only lines), then `mcp__plugin_testingops_testingops__testGetChangeCoverage` with the run's id and
   `changes: [{path, lines}]` (at most 300 files and 20000 lines). Say "the cases ran X of Y changed lines (Z%)", then the
   least covered files with the lines no case ran (`notCovered`); a file no case reached is not covered, not unknown.
   Read it after the run finished: the agents' last lines arrive a little later, so if nothing is covered, read once more.
   **Android run:** its coverage is collected on the device as files and must be converted on the machine that built the
   app (only that build's class files turn them into lines). `mcp__plugin_testingops_testingops__testGetRunCoverageFiles`
   with the run's id: name every case in `missing` with its reason (for example "no CoverOps receiver answered": the build
   lacks the CoverOps collector). When `status` is ready or partial and this machine holds the build, ask once, then pass
   the answer unchanged on stdin: `printf '%s' '<answer as compact JSON>' | testingops coverage-pull --module <app module>`.
   It downloads the files, checks size and sha256, and runs `coverageops android-pull` under the run's runKey. Exit 4: the
   CoverOps CLI is not installed (say so and show `command`); exit 5: some cases had no files (name them). The download
   addresses last one hour: when one answers 403, read the files again.
6. Separate a broken run from a broken product: a missing device, data, account or environment error is a blocked
   run, not a defect. Say which it is before suggesting anything. To find out why tests failed, fix out-of-date cases
   and run them again, offer the `fix` skill.
7. **Defect, only when the user asks** ("file a bug", "open a Jira issue"): follow the `defect` skill.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
