---
name: fix
description: Close the loop on a failed TestingOps run — find out why each test failed, fix the case when the change made it out of date, debug a step on the device while reading its screen, and run only the fixed case again. Use when a run has failures and the user asks why, asks to fix the tests, or says "fix it and run again".
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetExecution, mcp__plugin_testingops_testingops__testGetExecutionResults, mcp__plugin_testingops_testingops__testGetCase, mcp__plugin_testingops_testingops__testListBranchDrafts, mcp__plugin_testingops_testingops__testGetLiveSession, mcp__plugin_testingops_testingops__testGetRunFrame, mcp__plugin_testingops_testingops__testGetDebugEdits
---

# Fix a failed run: why it failed, fix the case, run it again

Needs a finished run with failures: the one the user names (EXE-…), else the last one in `testingops runs last`.

1. **Why.** Delegate the reading to the `testingops:failure-triage` subagent (Agent tool). Give it the run's id,
   the change set id if the run has one, and the repository path. It reads only, and answers one block per failure:
   class, evidence, next step. Show the user that table as it is, then ask which failures to act on. Never act on a
   failure the user did not pick.
2. **Act, one failure at a time, by its class:**
   - `case_out_of_date`: show the current and the proposed step, and the diff line that makes the step wrong. Only after
     the user approves, write it the way the `review` skill does: read the case again with `testGetCase` and use that
     `version` as `baseVersion`. On a feature branch save it as a branch draft (`testSaveBranchDraft`), on the default
     branch update the case (`testUpdateCase`, the whole `steps` list, a one-line reason naming the run). A
     `stale_base` answer means someone changed the case: read it again, redo the proposal, ask again.
   - `product_defect`: offer the `defect` skill. Do not change the case to make a real defect pass.
   - `environment_or_data`: say what to fix (device, account, data, tunnel, build). It is a blocked run, not a result; do
     not rerun until it is fixed.
   - `flaky_or_timing`: offer one rerun of that case; if it fails the same way, treat it as `unclear`.
   - `unclear`: debug it on the device (below).
3. **Run only what you fixed.** Start a run of just the fixed case(s), with the same environment, build and change set
   as the failed run (the `run` skill's step 3; a local run follows its local-run steps). A passing rerun is the only
   proof that the fix worked. Report old → new result per case, and anything still failing with its class.

## Debug a step while reading the screen

For an `unclear` failure on a device or browser.

1. Start a debug run of that case with the `live` skill: `debug: { case, device, mode: "failure" }` (it runs until a
   step fails), or `mode: "breakpoints"` with the step before the failing one. Claude Code asks before it starts.
2. Wait until the run is paused: `testGetLiveSession` until the tile's `waitReason` is `debug_paused`. Then look at
   the screen with `testGetRunFrame` (execution id and case key from the tile) and read the paused step's text from
   `testGetCase`. Say what you see and what the step expected.
3. If the screen shows the step's wording is wrong (a renamed control, a moved field, a missing wait), propose the new
   step. Only after the user agrees, send it for this run only: `testLiveDebugCommand` with `edits`
   (`caseStepIndex` = the step's 0-based position in the case; the whole new action, test data and expected result)
   and `goto` = that step's number. Then send `command: "step"` in a second call and look at the screen again. At most
   three tries per step; if it still fails, stop: it may be a product defect.
   If the screen shows the app doing the wrong thing, do not edit the step: it is a `product_defect`.
4. When the step passes, `continue` to the end (or `stop`). After the run ends, `testGetDebugEdits` shows what changed.
   Show it, and only after the user approves, `testSaveDebugEdits` with `decision: "save"`: the case gets one new
   version with those steps. A `debug_edits_conflict` names the steps someone else changed meanwhile: show both texts
   and pass `overwrite` only for the steps the user says to overwrite. If the user does not want them,
   `decision: "discard"`.
5. Saving is not a verdict: run the case again (step 3 above).

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
