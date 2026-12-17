# Changelog

Claude Code keeps an installed plugin on its version until `version` in `testingops/.claude-plugin/plugin.json` changes, so
every change to the plugin ships under a new version with an entry here.

## 0.7.7

- `review` asks TestingOps for the steps of a case to add: `testDraftCaseFromCode` drafts them from the added code with the
  project's knowledge, test data and house style (it writes nothing); the case is still written only after the user approves.
  Without the tool (an older TestingOps) the skill drafts the case itself as before.

## 0.7.6

- `report` says how much of the change a run executed: `testGetChangeCoverage` takes the changed files and the changed
  code lines (`git diff -U0` against the base, blank, comment and import lines left out) and answers per file how many of
  them the run's cases ran, which lines none ran, and the total. Needs the TestingOps release that offers
  `testGetChangeCoverage`.

## 0.7.5

- `report` turns an Android run's coverage into CoverOps lines: `testGetRunCoverageFiles` reads the files RunningOps
  collected on the device and names every case whose files are missing, with the reason; `testingops coverage-pull`
  downloads them, checks size and sha256 and runs `coverageops android-pull` under the run's runKey on the machine that
  built the app. Needs the TestingOps release that offers `testGetRunCoverageFiles` (bridge #218).

## 0.7.4

- `impact` checks a case for duplicates before drafting it (`testKnowledgeSearch`), searches the project's test knowledge in
  free text (`testKnowledgeQuery`; an unfinished search is not reported as empty) and reads selection accuracy for team leads
  (`testSelectionMetrics`). All three only read.
- `impact`: a quarantined case's red does not block the commit check for customer accounts either (decision of 11.12); it is
  named as quarantined.

## 0.7.3

- `impact` reads quarantine with `testGetQuarantine` (read-only, also for customer accounts) and falls back to
  `testCheckQuarantine` on an older TestingOps. Needs the TestingOps release that offers `testGetQuarantine`.

## 0.7.2

- `impact` shows what the branch's issue is covered by: the issue keys of the branch and its commits, looked up in the
  project's requirement-to-test matrix (`testGetTraceability`), with each requirement's status and its cases' last results.
  Suggested links are named as suggestions, never run as coverage. Same step as the IntelliJ plugin 0.9.1.

## 0.7.1

Same steps as the IntelliJ plugin 0.9.0, with tools TestingOps already offers:

- `watch` stops a run on request (`testCancelExecution`); Claude Code asks first.
- `report` says whether each failure is new or was already red, against the earlier comparable run (`testCompareExecutions`).
- `defect` verifies a fix: it re-runs the defect's case and, only if it passes and the user agrees, marks the defect fixed in
  TestingOps (`testVerifyDefectFix`, `testTransitionDefect`). The tracker issue is not changed.
- `impact` reads a selected case's quarantine (`testCheckQuarantine`, not pre-approved: it stores the decision on the case)
  and reports a case the selection missed (`testReportMissedSelection`).
- `run` finds a device the user names (`testListDevices`) and passes its target.

## 0.7.0

- New `fix` skill: closes the loop on a failed run. The new `failure-triage` subagent reads each failure (TestingOps'
  own analysis, the failing step's screenshot, the case and the change) and classifies it: product defect, case out
  of date with the change, flaky, environment or data, unclear. With the user's approval `fix` updates an out-of-date
  case (branch draft on a feature branch), offers a defect for a real one, and runs only the fixed case again.
- Debug while reading the screen: for an unclear failure `fix` starts a debug run that stops at the failing step, looks
  at the device with `testGetRunFrame`, proposes the step's new wording and, after approval, changes it for that run
  (`testLiveDebugCommand` `edits` and `goto`) and steps again. After the run, `testGetDebugEdits` shows the changes and
  `testSaveDebugEdits` saves them to the case, only with approval. Needs a TestingOps that offers those tools.
- `watch` tells you when the run ends: `testingops wait --link <live link>` runs in the background, reads the run's
  read-only live link every 15 seconds and exits when the run ends; you can go on with other work meanwhile.

## 0.6.5

- Local runs: `run` can test a web or API project against the app running on this machine, without deploying. It checks
  the address first (`testingops probe`: does it answer, which page title), takes test data and accounts from a
  non-production environment, and keeps `testingops tunnel` open in the background for that run alone (its
  ticket arrives sealed, below). It is the same local run as the IntelliJ plugin's (loopback only, only the ports you
  share, closed when the run ends). A local run that loses the tunnel is reported as an environment problem, not a
  product failure.
- The tunnel ticket never passes through the conversation: `testingops tunnel-key` makes a one-time key pair, the run
  asks TestingOps to seal the ticket to it (`local.ticketKey`), and `testingops tunnel --sealed-stdin --key-id` opens
  the seal on this machine and deletes the key. Needs a TestingOps that seals tickets; an older one is refused.
- `testingops request-key --local <address>` gives a local run a new key every time (its tunnel ticket is given once).
- Every skill says what to do when a TestingOps tool is missing from the session: a server deploy after the session
  connected is the usual cause, and a new Claude Code session offers the tool (`/mcp` reconnect does not).

## 0.6.4

- New `live` skill: run existing cases now on named or free devices (or in the browser for a web project) and watch them
  live: the same live test session and tiles as the TestingOps chat, opened from a read-only link (`testStartLiveSession`,
  `testWatchLiveSession`, `testGetLiveSession`, `testStopLiveSession`, `testLiveDebugCommand`). Claude Code asks before
  starting, stopping or sending a debug command; only watching and reading are pre-approved.
- `impact` takes a block of lines (`endLine`, `symbols`) and shows which lines and symbols each test reaches.
- `testingops tunnel` keeps a local run's tunnel open (used by the IDE plugins' Local runs); `testingops config` keeps the
  last Local run choice (`runTarget`, `localUrl`, `localPorts`, `localDataFrom`).

## 0.6.3

Uses three additions on the TestingOps side (older servers keep the 0.6.2 behaviour):

- `defect` lists the project's trackers (`testTrackerLinks`) before sending: no tracker means the defect stays in
  TestingOps, more than one means it asks which; it says the new defect's status.
- `report`, `watch` and `defect` show a screenshot or a log in the conversation (`testReadExecutionArtifact`) instead of
  only giving its link.
- `report` reads `installedBuild` on each mobile result, which the server now returns.

## 0.6.2

From the first live run of the mobile chain (stamp, Gradle build, verified upload, device run, defect):

- `report` and `defect` read each result's `installedBuild`: when the device did not confirm the uploaded package
  (`unconfirmed`, `different_build`, or not reported), they say the build was sent but not proven to be what ran.
- `build` explains the `same_version_code` warning (the device may keep an older copy with the same version code),
  recommends a new version code and asks before running with that build.
- `defect` reads the screenshot and video links without a prompt (`testGetExecutionArtifacts`).
- `install` no longer pre-approves `testRepoInfo`, which it does not call and which a customer sign-in is not offered.

## 0.6.1

From the first live end-to-end run of 0.6.0 in Claude Code:

- `run` says where the environment comes from (the saved `environmentId`, else the project's environments, asking when
  more than one fits) and saves the choice; `install` saves the only non-production environment as the default.
- `run` and `report` say that a web or API run tests what is deployed at the environment's address, not the working
  tree, and never call the local change tested.
- `watch` explains a missing live frame on a run that replays recorded scripts and offers the screenshots instead.

## 0.6.0

- `install`: when the project has no cases yet, offers to ask the project's test team for the first cases (a test request
  from the repository), offers to create a project when none fits (customer admins only) and says when no Dev or Test
  environment has an address.
- `impact`: answers which tests reach one line or method (`testAnalyseImpact` with `location`), and walks through the
  "Code change detected" reports: list, read, prepare proposals, apply only the chosen ones, or dismiss.
- `impact` no longer pre-approves preparing, applying or dismissing a code change report: preparing uses the model on the
  server, applying writes cases. Claude Code asks first; that prompt is the confirmation.
- Listing details for plugin directories: icon, documentation, support, privacy and terms links, and the host the plugin
  reaches by default (`testingops.ai`).

## 0.5.0

- `testingops upload-attachment` sends a large file (a screen recording, a long log) to a customer request with a one-time
  ticket from `requestAttachmentUpload`. Runs on Node.js 18.17 and newer.

## 0.4.1

- The run summary reads `inFlight` and the builds that were not tested; `impact` groups tests by the server's `relation`
  (direct, indirect); change sets name the reporting tool (`client`).

## 0.4.0

- A self-hosted TestingOps address is the plugin's `testingops_url` option (default `https://testingops.ai`).

## 0.3.0

- First published version: change sets, impact analysis, review with `baseVersion`, build with proof (Gradle init script and
  iOS build phase), run, watch, report and defect skills; iOS simulator builds (`.app` folders) are found and uploaded.
