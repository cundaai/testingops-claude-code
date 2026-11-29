---
name: impact
description: Find which TestingOps tests a local code change reaches, before or without committing. Use when the user asks which tests a change affects, what to test for this change, or asks to create or update tests for their change.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testCreateChangeSet, mcp__plugin_testingops_testingops__testAnalyseImpact, mcp__plugin_testingops_testingops__testGetChangeSet, mcp__plugin_testingops_testingops__testGetCase, mcp__plugin_testingops_testingops__testKnowledgeSearch
---

# Impact of the current change

Read `.testingops/config.json` with `testingops config`. No `projectId` → run the `install` skill first.

1. **Sources.** Run `testingops diff` (add `--base <ref>` if the user names a base). Show the user what will be
   evaluated before anything else: number of changed files (list them when ≤ 15), the uncommitted ones
   (`uncommittedPaths`), and the issue keys found (`issueKeys`). Never invent a hash or a key: send exactly what
   the command printed. If `historyIncomplete` is true, show its `warnings` line first (shallow clone, merge-base
   missing): only the working-tree change is evaluated. Offer to run the `git fetch --deepen` command it names and
   `testingops diff` again before going on.
2. **Record the change.** Call `mcp__plugin_testingops_testingops__testCreateChangeSet` with `projectId` and the
   fields of the diff (`changedPaths`, `baseSha`, `headSha`, `dirty`, `diffSha256`, `issueKeys`, `repository`,
   `branch`, `source: "local"`, `client` as the diff printed it, and `historyIncomplete` when the diff says true). Leave
   out `repository` when the diff printed `null` (the repository has no remote). Sending the same change again — or the
   same commit arriving from a push or a pull request — returns the same record (`created: false`); that is expected.
3. **Analyse.** Call `mcp__plugin_testingops_testingops__testAnalyseImpact` with only `changeSetId` (no paths).
4. **Answer with three separate lists:**
   - **Tests to run** — `impactedTests`, each with its score and its `why` lines. Keep the evidence; do not
     reduce it to a bare list of names. Group them by each test's `relation`: **direct** (`relation: "direct"`: it
     covers a changed file or code fact, or was learned from the changed module itself) and **indirect**
     (`relation: "indirect"`: reached only through an importing module, a feature or past co-changes). Quote the
     analysis's `recommendation`, which counts the two groups. Propose the direct ones as the default selection and
     the indirect ones as the wider option; the user picks. Only when the report has no `relation` (an older
     TestingOps) group them yourself: direct when a `why` line names a changed file or measured coverage, otherwise
     indirect; say that this grouping is yours.
   - **Cases to update** — impacted cases whose steps or expected results the change makes wrong. The analysis
     lists every case that covers a changed file (`casesToReview`); that is a list to check, not a verdict. Read each
     case with `testGetCase` and the diff before saying it is wrong; say which step and why. A case the change does not
     make wrong is not listed. If a case cannot be read, say so and do not guess its content.
   - **Cases to add** — behaviour the diff introduces that no case covers (for example a new validation rule),
     plus `modulesWithoutTests`.
   Then the **gaps**: `unmappedPaths` mean the blast radius of those files is unknown. Say so plainly and
   recommend the project's smoke suite (or a wider run) for them; an unknown area is never "no tests needed".
5. Give the change set id and say the same analysis is visible in TestingOps under that id.

Proposals for updates and new cases are proposals: the `review` skill writes them, each only after the user approves
it, against the version that was read. Nothing here starts a run; the `run` skill does.
