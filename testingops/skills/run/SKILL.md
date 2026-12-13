---
name: run
description: Build the app from the local change, upload that build to TestingOps and run the selected tests on a device or browser, or run a web project's tests against the app running on this machine (local run, no deploy). Use when the user asks to run, execute or smoke-test the tests for their change (for example "run the affected smoke tests on staging" or "run them against my localhost:3000").
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testProjectReadiness, mcp__plugin_testingops_testingops__testListDevices
---

# Run the selected tests against this change

Needs a change set and a selection: if this conversation has not run the `impact` skill for the current
change, run it first and let the user confirm the selection.

1. **Environment.** The run needs a `testEnvironmentId`. Take it from `testingops config` (`environmentId`) when the user
   named none. Otherwise read the project's environments with `mcp__plugin_testingops_testingops__testProjectReadiness`
   and use the one the user named (for example staging, or Test). If none was named and more than one non-production
   environment has an address, ask which one. Save the choice: `testingops config set environmentId <id>`. If it is a
   production environment, stop and ask: a production run needs a human's explicit approval.
   **Web and API projects test what is deployed**, at the environment's address, not the working tree: say so before
   starting, in one line ("this runs against <address>; your uncommitted change is not deployed there"). Ask whether to go on
   unless the user already said the change is deployed there. When the app runs on this machine, offer a **local run**
   instead (below): it tests the working tree without deploying.
   **Local run** (web and API projects only; the user says "on my local app", "localhost:3000", "before I deploy", or
   accepts the offer). The cloud browser opens the user's own app at its `localhost` address through a tunnel this
   machine keeps open for that run alone.
   - Address: the one the user gave, else `localUrl` from `testingops config`, else ask. Check it first:
     `testingops probe --url <address> [--ports <extra ports>]`. If `answers` is false, stop: "nothing answers on
     <address>; start the app and ask again". If it answers but `looksLikeWebApp` is false (for example a bare 403),
     say what answered and ask before going on. Name the page title it found, so the user sees it is the right app.
   - Data: test data and accounts come from a non-production environment (`testProjectReadiness`): `localDataFrom`
     from the config, else Dev, else Test; say which. Never a production environment.
   - Remember: `testingops config set runTarget local`, `localUrl <address>`, `localPorts <ports or "">`,
     `localDataFrom <environment id>`.
   - A mobile project cannot run locally: say so and offer an environment or the `build` path instead.
2. **Build and upload (mobile only).** Follow the `build` skill: stamp, build with the TestingOps init script, upload
   with a one-time ticket. Keep the returned `build.id` and `build.provenanceSource`.
   **Device (mobile).** Leave the device to the project's default unless the user names one. When they do,
   `mcp__plugin_testingops_testingops__testListDevices` with `projectId`, `platform` and `similarTo` (the name they gave):
   put the chosen device's `target` into `options.deviceTargets`. If it cannot run now, the run answers 409
   `device_not_available` with similar devices: offer them by name and ask; do not pick one yourself.
3. **Start.** Get the repeat key from the helper, never compute it yourself:
   `testingops request-key <changeSetId> --build <build.id> <caseId> <caseId> …` (case ids in any order; leave out
   `--build` only for a run without an uploaded build). Then call
   `mcp__plugin_testingops_testingops__testExecuteTests` with the selected `caseIds`, `testEnvironmentId`, `changeSetId`,
   `options: { "appBuildId": "<build.id>" }` and that `requestKey`: asking twice for the same selection and build must not
   start two runs. `reused: true` means that earlier run is the answer: check that its `options.appBuildId` is the build
   you just uploaded before reporting it. A 409 `request_key_other_build` means the key belongs to a run of another build:
   nothing was started; get the key again with `--build`. Claude Code asks the user before this call; that prompt is the
   confirmation to start.
   A 422 answer names what is missing (no engine for the platform, device, data, account): report it as a blocked
   run, not as a test failure, and quote the reason.
   **Local run:** get the key with `testingops request-key <changeSetId> --local <address> <caseId> …` (a new key every
   time: the tunnel ticket is given only in the first answer) and a one-time key pair with `testingops tunnel-key`
   (keep its `keyId`). Pass `testEnvironmentId` = the data environment and
   `local: { "baseUrl": "<address>", "ports": [<extra ports>], "ticketKey": "<ticketKey>" }`, and no `appBuildId`.
   422 `local_tunnel_not_supported` means the organisation's engine has no local runs yet: say so; nothing was started.
3a. **Open the tunnel (local run only), at once.** The answer carries `localTunnel` with `url`, `ports` and
   `sealedTicket`: the tunnel ticket sealed to this machine's key; you never see the ticket itself. Hand the sealed
   ticket over unchanged, as compact JSON on stdin, and start the helper with the Bash tool's `run_in_background: true`:
   `printf '%s' '<sealedTicket as JSON>' | testingops tunnel --sealed-stdin --key-id <keyId> --url <localTunnel.url> --ports <localTunnel.ports, comma-separated>`.
   The helper opens it with the private key it kept and deletes that key. If the answer carries a plain `ticket`
   instead (an older TestingOps that ignores `ticketKey`), do not use it: say the server is too old for local runs
   from Claude Code and cancel that run with `mcp__plugin_testingops_testingops__testCancelExecution`.
   Each output line is one JSON event: `connected` (say "the run can reach
   <address>"), `refused` with `port_not_shared` (the app asked for a port the user did not share: name it) or
   `connection_refused` (the app stopped answering), `closed` / `error` with a reason. The process exits 0 when the run
   ends: that is the cue to report. No `localTunnel` in the answer means the run cannot reach the app and will end as an
   environment error: say so. A local run that ends with `local_tunnel_lost` or an unreachable app is an environment
   problem on this machine, never a product failure. To stop sharing early, stop that background task.
4. **Remember it.** `testingops runs add <execution.id> --key <executionKey> --change-set <changeSetId> --project <projectId>`.
5. Continue with the `watch` skill for this run: it waits in the background and tells the user when the run ends.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
