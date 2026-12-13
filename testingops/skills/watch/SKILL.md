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
2. **Let it tell you when it ends.** Get the run's read-only live link (`mcp__plugin_testingops_testingops__testCreateLiveLink`)
   and start `testingops wait --link <url>` with the Bash tool's `run_in_background: true`. Tell the user they can go
   on with other work: you will report when the run ends. Do not poll in a loop meanwhile. Claude Code tells you when the
   command exits: exit 0 means the run ended (its last line names the status and counts): continue with step 4. Exit 3
   means the 30-minute link expired while the run was still going: create a new link and start `wait` again. When the
   user asks how it is going in the meantime, read the command's latest output line or call `testGetExecution`; report
   only what changed (a case finished, a step failed). The status is final when it is passed, failed, error, cancelled
   or timed_out.
3. **"Show me the screen":** call `mcp__plugin_testingops_testingops__testGetRunFrame` with the execution id and
   the running case's identifier, describe what is on the screen in one or two sentences. For a live view in the
   browser, `mcp__plugin_testingops_testingops__testCreateLiveLink` gives a 30-minute read-only link (no sign-in
   needed); give the url, it opens the run's status, cases and the current screen. If there is no frame, quote the reason and try again later; do not treat it
   as a failure. A run that replays recorded scripts (`counts` by drive `script`) holds no live engine session, so it has no
   frame at all: say so and offer the screenshots from `testGetExecutionArtifacts` once the case has finished
   (show one with `testReadExecutionArtifact`).
4. **"Stop it" (only when the user asks):** `mcp__plugin_testingops_testingops__testCancelExecution` with the execution id and
   a short `reason`. Results of finished cases are kept and the outcome becomes partial. Read `cancel` in the answer:
   `requested` (closing in the background, usually within a minute), `already_requested`, `cancelled`, `already_cancelled`,
   `already_finished` (nothing was stopped), `unconfirmed` (the server did not confirm in time: check `testGetExecution`;
   asking again is safe). Never cancel a queued run in order to restart it: a new run goes to the back of the queue.
5. When it ends, continue with the `report` skill.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
