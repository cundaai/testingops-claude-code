---
name: build
description: Build the Android app from the current working tree with a TestingOps build stamp inside, and upload it with its proof. Use before running tests on a local change, or when the user asks to build and upload the app for TestingOps.
allowed-tools: Bash(testingops *), mcp__plugin_testingops_testingops__testRequestBuildUpload
---

# Build with proof and upload

The package must carry the code it was built from, so the run report can say exactly what was tested.

1. **Stamp.** `testingops stamp`. It writes `.testingops/build-provenance.json` (head commit, uncommitted change,
   diff hash) and prints it. Keep `headSha`, `dirty` and `diffSha256`; never type them yourself.
2. **Build with the init script.** Use `testingops config` → `buildCommand` if set; otherwise detect it (Android:
   `./gradlew assemble<Variant>Debug`, ask for the variant when there is more than one), confirm it once and save it
   with `testingops config set buildCommand "<command>"`. Run it with the TestingOps init script added:
   `<buildCommand> --init-script "${CLAUDE_PLUGIN_ROOT}/gradle/testingops-provenance.init.gradle"`.
   The init script needs Android Gradle Plugin 8 or newer and changes nothing in the repository; it puts the stamp
   into the package as `assets/testingops/build-provenance.json`. A failed build stops here: report the error, do
   not upload an older package.
   **iOS:** the app target needs the Run Script phase from `${CLAUDE_PLUGIN_ROOT}/ios/testingops-provenance.sh` once (the
   file's header says where and with which input and output files; adding it changes the Xcode project, so ask the user
   first). Then build with `xcodebuild … TESTINGOPS_REQUIRE_STAMP=1` so a missing stamp stops the build. Without the phase
   the package carries no stamp: say that the upload rests on the declaration. For a simulator build, if a scheme build
   answers "iOS <version> is not installed" (Xcode has not downloaded the iOS platform component), build the target
   instead: `xcodebuild -project <App>.xcodeproj -target <App> -sdk iphonesimulator SYMROOT=build TESTINGOPS_REQUIRE_STAMP=1 build`
   (it needs no simulator); never download the platform for the user.
3. **Find the package.** `testingops find-build`. `build.newerThanStamp` must be `true` (the package was built after the
   stamp); if it is `false`, the build did not produce a new package: stop. A simulator build is an `.app` folder
   (`kind: "app-bundle"`, `sha256: null`): pass that folder to `upload-build`, which zips it (TestingOps reads the zipped
   `.app` as an iOS simulator package and the stamp inside it).
4. **Ticket.** `mcp__plugin_testingops_testingops__testRequestBuildUpload` with `projectId`, `changeSetId` (when
   there is one), `commitSha` = `headSha`, `dirty` and `diffSha256` from the stamp.
5. **Upload.** Pass the token on stdin, never as an argument or environment variable in the command:
   `printf '%s' '<token>' | testingops upload-build --token-stdin --url <uploadUrl> --file <path>`; never echo the
   token back. The ticket is single-use and valid for 15 minutes; a refusal by the helper does not use it up.
   The helper refuses (exit 3) when the working tree changed after the stamp, and names the paths that changed. Files that
   build tools write into the repository (`.kotlin/`, `.gradle/`, `.cxx/`, `.idea/`, `DerivedData/`) are not part of the
   change, so a Kotlin daemon log no longer trips it. If the refusal names another generated file, suggest adding its
   folder to `.gitignore` (or `.git/info/exclude`), then restamp and rebuild. Never pass `--ignore-stamp` to get past it.
6. **Read the answer.** `build.provenanceSource`:
   - `verified`: the stamp inside the package matches the declaration. Say so.
   - `declared`: the package has no stamp (the init script was not used or the build is iOS). Say the report will
     name the code on the uploader's word only.
   - `build_provenance_mismatch` (422): the package was built from other code than declared. It was not saved.
     Restamp and rebuild; never retry with other hashes.
   - `build_provenance_conflict` (409): these exact bytes were uploaded before from different code. Rebuild.
   - `warnings` with `code: "same_version_code"`: the upload is kept, but the project already has another package with
     the same version code (`siblings`). The device can keep that older copy instead of installing this one, and the run
     then tests other code. Say so, quote the sibling file names, and recommend raising `versionCode` (for example from
     the build command with a Gradle property, without committing it) and building again before running. Ask before
     running with this build anyway.
   Keep `build.id` for the `run` skill.

**A tool this skill names is not in your tool list?** Most often TestingOps added it after this Claude Code session
connected: Claude Code keeps the tool list it read at the start, and reconnecting with `/mcp` does not refresh it (a
self-hosted TestingOps may also be older). Say so in one line: "a new Claude Code session will offer <tool>". Where
this skill names a fallback for that tool, use it; otherwise stop there and do not work around it with another tool.
