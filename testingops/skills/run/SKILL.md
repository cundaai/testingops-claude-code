---
name: run
description: Build the app from the local change, upload that build to TestingOps and run the selected tests on a device or browser. Use when the user asks to run, execute or smoke-test the tests for their change (for example "run the affected smoke tests on staging").
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testProjectReadiness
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
   unless the user already said the change is deployed there.
2. **Build and upload (mobile only).** Follow the `build` skill: stamp, build with the TestingOps init script, upload
   with a one-time ticket. Keep the returned `build.id` and `build.provenanceSource`.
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
4. **Remember it.** `testingops runs add <execution.id> --key <executionKey> --change-set <changeSetId> --project <projectId>`.
5. Continue with the `watch` skill for this run.
