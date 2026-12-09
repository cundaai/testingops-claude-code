# Changelog

Claude Code keeps an installed plugin on its version until `version` in `testingops/.claude-plugin/plugin.json` changes, so
every change to the plugin ships under a new version with an entry here.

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
