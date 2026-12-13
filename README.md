# TestingOps for Claude Code

A Claude Code plugin marketplace (`cunda`) with one plugin, `testingops`. From a developer's working tree, before
committing, it records the change, finds the TestingOps tests the change reaches, uploads the build made on that
machine with its source code recorded, runs the selected tests and reports exactly what was tested.

## Install

```bash
claude plugin marketplace add cundaai/testingops-claude-code
claude plugin install testingops@cunda
```

Then, in a Claude Code session inside the app repository: `/testingops:install`. It asks you to sign in through
`/mcp` (OAuth, your own TestingOps account; no API key is copied anywhere) and binds the repository to a project.

Self-hosted TestingOps: give the plugin your server's address once, as its `testingops_url` option (default
`https://testingops.ai`):

```bash
claude plugin install testingops@cunda --config testingops_url=https://testingops.example.com
```

On an installed plugin: `/plugin` → Installed → testingops → Configure options, or (Claude Code 2.1.285 and later)
`claude plugin configure testingops@cunda --values-stdin` with `{"testingops_url": "https://testingops.example.com"}`, then
restart Claude Code. The value is stored in Claude Code's user settings (`pluginConfigs`), not in the shell environment, so it
does not depend on how Claude Code is started. A `TESTINGOPS_URL` environment variable is no longer read.

Each skill pre-approves only what it needs to read, record the change and analyse it, plus the one-time upload ticket.
Claude Code still asks before anything that changes shared state: updating or creating a case, starting a run, filing a
defect, sending it to the tracker. That prompt is the confirmation. Suggested rules for your own settings, so routine
reads do not prompt in other conversations:

- `mcp__plugin_testingops_testingops__testGet*`
- `Bash(testingops *)`

## Update

Claude Code does not update plugins from third-party marketplaces on its own unless you turn it on. To get a new version:

```bash
claude plugin marketplace update cunda
claude plugin update testingops@cunda
```

then `/reload-plugins` (or restart Claude Code). To update automatically: `/plugin` → Marketplaces → cunda → enable
auto-update. What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## Install for a whole team

Commit this to the app repository's `.claude/settings.json`, so Claude Code offers the marketplace and the plugin to everyone
who trusts the folder:

```json
{
  "extraKnownMarketplaces": {
    "cunda": { "source": { "source": "github", "repo": "cundaai/testingops-claude-code" } }
  },
  "enabledPlugins": { "testingops@cunda": true }
}
```

Each developer still installs it once (`claude plugin install testingops@cunda --scope project`, or accepts the prompt) and
signs in with their own TestingOps account through `/mcp`; nobody shares a key. `.testingops/` stays local to each checkout.

## What is in it

| Part | Path | What it does |
| --- | --- | --- |
| Marketplace | `.claude-plugin/marketplace.json` | Lists the plugin |
| Manifest | `testingops/.claude-plugin/plugin.json` | Name, version, description |
| MCP server | `testingops/.mcp.json` | Remote TestingOps MCP (`<testingops_url>/api/mcp/v1`, streamable HTTP, OAuth) |
| Local helper | `testingops/bin/testingops` → `testingops/lib/testingops.mjs` | `diff`, `stamp`, `find-build`, `upload-build`, `request-key`, `runs`, `config`, `probe`, `tunnel-key`, `tunnel`, `wait`; on the Bash PATH while the plugin is enabled |
| Build proof | `testingops/gradle/testingops-provenance.init.gradle` | Gradle init script (AGP 8+): puts the stamp into the package as `assets/testingops/build-provenance.json`; nothing in the app repository changes |
| Skills | `testingops/skills/{install,impact,review,build,run,watch,live,report,defect,fix}` | The flow, invoked as `/testingops:<name>` or picked by Claude |
| Subagent | `testingops/agents/failure-triage.md` | Reads a run's failures and classifies each (product defect, case out of date, flaky, environment, unclear); reads only |

**What the helper sends over the network.** Three things, each started by a skill: the package you built, with the
one-time upload ticket, to your TestingOps; a local run's tunnel, which RunningOps uses to reach only the loopback ports you
shared, for that run alone, with a ticket sealed to a key that never leaves this machine; and reads of a run's read-only live
link while `wait` follows it. Everything else goes through Claude Code's MCP connection under your own sign-in.

**Pull requests and CI.** The plugin works on your machine. On a pull request, TestingOps' GitHub App writes the
"TestingOps impact" check run (the tests the change reaches, and a button to run them), and after a deployment the CI
quality gate (a suite's **Run on deploy** in TestingOps) runs the deploy selection and fails the pipeline when it fails.

The local helper holds no key. Everything that talks to TestingOps goes through the MCP connection with the
developer's own sign-in; the helper only does what MCP cannot: read git, find the built package, upload it with a
one-time ticket (`testRequestBuildUpload`, 15 minutes, single use) and remember run ids in `.testingops/runs.json`.
`.testingops/` is added to `.git/info/exclude`, never to the shared `.gitignore`. Untracked files that build tools write
into the repository (`.kotlin/`, `.gradle/`, `.cxx/`, `.externalNativeBuild/`, `.idea/`, `DerivedData/`, `xcuserdata/`) are
not part of the change or its hash; `testingops diff` lists them under `toolOutputIgnored`.

## The flow

1. `testingops diff` → `testCreateChangeSet` → `testAnalyseImpact { changeSetId }`: tests to run (with evidence),
   cases to update, cases to add, and the paths whose impact is unknown.
2. Review: `testGetCase` gives the case and its `version`; `testUpdateCase { baseVersion }` writes only if nobody changed
   the case since (otherwise `stale_base`, nothing saved). New cases with `testCreateCase`, each after the user approves.
3. `testingops stamp`, build with `--init-script …/testingops-provenance.init.gradle`, `testingops find-build`,
   `testRequestBuildUpload`, `testingops upload-build` (refused if the tree changed after the stamp). TestingOps compares
   the stamp inside the package with the declaration: different code → 422 `build_provenance_mismatch`, nothing saved;
   same → `provenanceSource: verified`. Then `testExecuteTests { changeSetId, options.appBuildId, requestKey }`.
4. `testGetExecution` while it runs; `testGetRunFrame` for the current screen.
5. The run detail's `tested` names the commit, the diff hash, the package version and sha256 and whether that was
   verified; each result carries `caseVersion` and `caseVersionId` (the exact steps that ran).
6. A failure becomes a defect with its evidence (`testReportDefect`) and, when asked, one tracker issue with the same
   evidence and attachments (`testSendDefectToTracker`; sending again comments on the same issue).
7. For a customer: `createRequest` opens a request, `addRequestComment` comments on it, `addRequestAttachment` attaches a
   small file (base64, up to 7 MB). A screen recording or a long log goes with a ticket: `requestAttachmentUpload`, then
   `printf '%s' '<token>' | testingops upload-attachment --token-stdin --url <uploadUrl> --file <path>`.

## Development

- Validate: `claude plugin validate .` and `claude plugin validate testingops --strict`.
- Changes per version: [CHANGELOG.md](CHANGELOG.md).
- The local helper needs Node.js 18.17 or newer and git; it has no dependencies.
- Not supported by claude.ai or Cowork plugins (the plugin ships a `bin/` directory).

## License

MIT, see [LICENSE](LICENSE).
