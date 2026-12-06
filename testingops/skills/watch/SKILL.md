---
name: watch
description: Follow a TestingOps run from the terminal — progress, the live screen on request, and the result. Use when the user asks how a run is going, asks to see the screen or device, or reopens a terminal and asks for a run (for example "/testingops:watch EXE-…").
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testGetExecution, mcp__plugin_testingops_testingops__testGetRunFrame, mcp__plugin_testingops_testingops__testCreateLiveLink, mcp__plugin_testingops_testingops__testGetExecutionArtifacts, mcp__plugin_testingops_testingops__testReadExecutionArtifact
---

# Watch a run

Which run: the id or key the user gave; otherwise `testingops runs last`. A key like `EXE-…` that is not in
`.testingops/runs.json` can be found with `testListExecutions`.

1. Call `mcp__plugin_testingops_testingops__testGetExecution` and report status, `counts` and the case that is
   running. A queued run has a `waiting` field: quote its `summary`; waiting is normal, do not cancel and restart
   (that moves the run to the back of the queue). While the run is in flight, `counts` and `resultsTotal` cover
   recorded results only; `inFlight` counts the live rows in `results` by status. Report both, never `counts` alone.
2. While it runs, check again about every 15 seconds and report only what changed (a case finished, a step
   failed). Stop when the status is final: passed, failed, error, cancelled or timed_out.
3. **"Show me the screen":** call `mcp__plugin_testingops_testingops__testGetRunFrame` with the execution id and
   the running case's identifier, describe what is on the screen in one or two sentences. For a live view in the
   browser, `mcp__plugin_testingops_testingops__testCreateLiveLink` gives a 30-minute read-only link (no sign-in
   needed); give the url, it opens the run's status, cases and the current screen. If there is no frame, quote the reason and try again later; do not treat it
   as a failure. A run that replays recorded scripts (`counts` by drive `script`) holds no live engine session, so it has no
   frame at all: say so and offer the screenshots from `testGetExecutionArtifacts` once the case has finished
   (show one with `testReadExecutionArtifact`).
4. When it ends, continue with the `report` skill.
