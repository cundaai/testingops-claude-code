---
name: impact
description: Find which TestingOps tests a local code change reaches, before or without committing. Use when the user asks which tests a change affects, what to test for this change, which tests reach a given line or method, or asks to create or update tests for their change.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testCreateChangeSet, mcp__plugin_testingops_testingops__testAnalyseImpact, mcp__plugin_testingops_testingops__testGetChangeSet, mcp__plugin_testingops_testingops__testGetCase, mcp__plugin_testingops_testingops__testKnowledgeSearch, mcp__plugin_testingops_testingops__testListCodeImpacts, mcp__plugin_testingops_testingops__testGetCodeImpact, mcp__plugin_testingops_testingops__testGetTraceability, mcp__plugin_testingops_testingops__testGetQuarantine, mcp__plugin_testingops_testingops__testKnowledgeQuery, mcp__plugin_testingops_testingops__testSelectionMetrics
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

## One line or method instead of the whole change

When the user asks which tests reach a specific line, method or function (not the whole change), skip steps 1–3 and call
`testAnalyseImpact` with `projectId` and `location`: `path` (from the repository root), `line`, `symbol` (the enclosing
method, `Class.method` or fully qualified) and, when you know it, `symbolRange` (`start`, `end`: the method's first and
last line now) and `headSha` (`git rev-parse HEAD`). For a block of several lines add `endLine` (its last line, at most 500 lines
from `line`) and `symbols`: every method or class the block crosses, each `{ symbol, start, end }` with its lines now. The answer is the
union of the cases reaching any line of the block, and each reaching test's `reachedAt` names the lines and symbols it reaches; show
them. No change set is recorded. Answer from `location`:
- Each test's `reach` says how it reaches the line: `line` (a measured run executed it), `symbol` (covers the method),
  `caller` (covers code that calls it). Only these reach the line; `file` and `import` tests touch the file or its importers
  and are not shown to run it — list them separately, never as reaching it.
- `location.resolvedBy` says how the symbol was found (`symbol` by name, `line` by position, `file`/`none`: no graph match);
  repeat the notes in `confidence.reasons`.
- When `location.reached` is false, say plainly that no case reaches the line (quote `location.noReach.message`), recommend
  the fallback, and offer to draft a case with `codeRefs` `location.noReach.draft.codeRefs` (through the `review` skill, after
  the user approves).

## Quarantined cases and missed selections

- `mcp__plugin_testingops_testingops__testGetQuarantine` with a selected case's id reads whether it is quarantined for
  flakiness (`quarantine`, `flakinessScore`, `rationale`) and writes nothing; customer accounts can use it too. `evaluated:
  false` means nobody assessed the case: say "not assessed", never "not flaky". On a TestingOps that does not offer it,
  `testCheckQuarantine` answers the same but also stores the decision on the case (not pre-approved). A quarantined case still
  runs and its result is shown, but its red blocks neither a release nor a commit check, for internal and customer accounts alike:
  name it as quarantined. Any other red still counts.
- When a case the analysis did not select fails because of this change (for example in a full regression run), and only
  when the failure is a real product defect, `mcp__plugin_testingops_testingops__testReportMissedSelection` with the change
  set id and the case: TestingOps learns it from the changed files, so the next change to them selects it. Read `missed`,
  `alreadySelected` and `unknown` in the answer.

## Traceability for the branch's issue

When the user asks what the issue of this branch is covered by: take the issue keys from `testingops diff` (`issueKeys`),
then `mcp__plugin_testingops_testingops__testGetTraceability` with `projectId` and keep the rows whose `requirementKey` is
one of them. Say each requirement's `status` (uncovered, covered but not run, covered and passing, covered but failing) and
its cases with their `lastResult`. A link with `linkSource: "suggested"` is not approved: name it as a suggestion, never run
it as coverage. A key that is not in the matrix is said by name (the issue may not be synced from the tracker yet).

## Searching the test knowledge and selection accuracy

- Before drafting a case, `mcp__plugin_testingops_testingops__testKnowledgeSearch` with its title (and steps) says whether it
  already exists (`verdict`: certain_duplicate, probable_duplicate, related, distinct). On a likely duplicate show `best` and
  open it instead of writing a second one.
- For a free question ("which cases cover refunds?"), `mcp__plugin_testingops_testingops__testKnowledgeQuery` with the words
  and `projectId`. An answer with `degraded` and no results means the search did not finish: say so and retry once, never
  report "nothing exists".
- When a team lead asks how well selection works, `mcp__plugin_testingops_testingops__testSelectionMetrics` with `projectId`:
  say `analyses`, `selectionRatio`, `missRate` against `missRateTarget` and `byConfidence`, and repeat its `notes` (an
  unreported miss is not counted; device minutes saved exist only with shadow runs).

## "Code change detected" reports

When a pushed change touches existing cases, TestingOps keeps a report (the "Code change detected" banner in Test Cases).
When the user asks about it, or asks what a pushed change means for their cases:

1. `testListCodeImpacts` with `projectId` lists the reports waiting for a decision (`open`, `preparing`, `ready`).
2. `testGetCodeImpact` reads one: the affected cases with their reasons and the suggested new flows. Show them and let the
   user choose; they may not want all of them.
3. `testPrepareCodeImpact` with the chosen `caseIds` and `flowKeys` writes nothing: it prepares proposals in the background.
   Poll `testGetCodeImpact` until `status` is `ready`, then show each case's `before` and `after` steps side by side, with
   its `status` and `reason` (`unchanged`, `refused`, `failed` and `skipped` are not proposals; say why), and the draft cases.
4. The user picks and may edit. `testApplyCodeImpact` writes only those: `cases` (`caseId`, edited `steps` when changed) and
   `drafts` (`key`, edited `title`/`steps`). Report `result.updated`, `result.created` and every `result.refused` reason.
   A case changed since it was prepared is refused; offer to prepare it again.
5. `testDismissCodeImpact` closes a report the user does not want; nothing is written.

Never apply without the user's choice. These decisions are people's: an agent key is refused. Claude Code asks before
`testPrepareCodeImpact` (it uses the model on the server), `testApplyCodeImpact` (it writes cases) and `testDismissCodeImpact`;
that prompt is the confirmation, so none of them is pre-approved.

Proposals for updates and new cases are proposals: the `review` skill writes them, each only after the user approves
it, against the version that was read. Nothing here starts a run; the `run` skill does.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
