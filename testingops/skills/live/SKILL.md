---
name: live
description: Run existing TestingOps test cases now on named or free devices (or in the browser for a web project) and watch them live, stop them or drive a debug run. Use when the user asks to run a case or a group of cases on a device and see it ("run login on the Galaxy S22 and show me", "run all login tests on free devices", "stop the one on Xiaomi", "step the debug run"), or to watch the live tests of their TestingOps chat.
allowed-tools: mcp__plugin_testingops_testingops__testWatchLiveSession, mcp__plugin_testingops_testingops__testGetLiveSession
---

# Run and watch tests live

The same live test session as the TestingOps chat: TestingOps resolves the plan, the runs start from the user's own
account, and every surface shows the same tiles (one per run, case and device). Starting, stopping and debug commands
start or end runs on shared devices, so Claude Code asks the user before each of those calls; that prompt is part of the
confirmation, never a reason to skip the plan below. Watching and reading the session need no prompt.

1. **Start.** Call `mcp__plugin_testingops_testingops__testStartLiveSession` with the project and what the user asked:
   case identifiers in `cases`, or their words for a group in `caseQuery`, or `all: true`; device names exactly as
   they wrote them in `devices`, or `freeDevices` when they said free or available devices. Never invent identifiers
   or device names.
   - `started: false` with `plan.problems`: nothing ran. Say why in one sentence and offer the suggested devices or
     cases by name. A missing device is not a test failure.
   - `needsConfirmation: true`: show the plan (cases, devices, how many start now and how many wait for a seat) and
     ask. When the user agrees, call again with the same `sessionId` and `confirm: true`. Calling again never starts a
     second run.
2. **Watch.** Give the user `view.url` as a link: a two-hour read-only page with the live tiles (it opens in a browser,
   and the TestingOps VS Code and IntelliJ panels open the same page). For a TestingOps chat's live tests, or a new
   link later, call `mcp__plugin_testingops_testingops__testWatchLiveSession` with `sessionId` or `chatId`.
3. **Follow.** `mcp__plugin_testingops_testingops__testGetLiveSession` returns each tile's `state`: running, waiting
   (a busy device; `canRunNow` lists free similar devices), queued (waits for a parallel seat), preparing (a virtual
   device is starting), passed, failed, stopped. Check about every 15 seconds and report only what changed. Waiting is
   normal; do not stop and restart a run to make it go faster.
4. **Stop.** `mcp__plugin_testingops_testingops__testStopLiveSession` stops all of the session's live runs, or with
   `devices` only those on devices whose name contains the words.
5. **Debug.** For an open debug run, `mcp__plugin_testingops_testingops__testLiveDebugCommand` sends `command` (step,
   continue, run_to_failure, pause, stop) and/or `breakpoints` (step numbers or the user's words). When it answers
   `sent: false` with `problems`, quote the candidate steps and ask; nothing was sent. While the run is paused it can
   also change a step for this run only (`edits`, `goto`; see the `fix` skill's debug steps), and after the run
   `mcp__plugin_testingops_testingops__testGetDebugEdits` / `mcp__plugin_testingops_testingops__testSaveDebugEdits`
   show and save those changes to the case, only with the user's approval.
6. When the runs end, continue with the `report` skill for the results.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
