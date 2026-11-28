#!/bin/sh
# TestingOps build provenance for iOS (Xcode "Run Script" build phase).
#
# Copies the stamp that `testingops stamp` wrote (.testingops/build-provenance.json) into the app bundle as
# testingops/build-provenance.json. Xcode signs the bundle after the build phases, so the stamp is inside the signed app and
# TestingOps reads it from the IPA or the zipped .app when the package is uploaded.
#
# Add once to the app target (Build Phases → + → New Run Script Phase), after "Copy Bundle Resources":
#   Shell script:  "${SRCROOT}/<path to this file>"   (or paste this file's body)
#   Input Files:   $(SRCROOT)/.testingops/build-provenance.json     (needed when User Script Sandboxing is on)
#   Output Files:  $(TARGET_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)/testingops/build-provenance.json
#
# Stamp location: TESTINGOPS_STAMP, else the nearest .testingops/build-provenance.json in SRCROOT or a parent folder.
# Without a stamp the build goes on and the package has no proof; with TESTINGOPS_REQUIRE_STAMP=1 (the plugin's build skill
# passes it: xcodebuild … TESTINGOPS_REQUIRE_STAMP=1) the build stops instead.
set -e

stamp="${TESTINGOPS_STAMP:-}"
if [ -z "$stamp" ]; then
  dir="${SRCROOT:-$PWD}"
  while [ -n "$dir" ] && [ "$dir" != "/" ]; do
    if [ -f "$dir/.testingops/build-provenance.json" ]; then stamp="$dir/.testingops/build-provenance.json"; break; fi
    dir=$(dirname "$dir")
  done
fi

if [ -z "$stamp" ] || [ ! -f "$stamp" ]; then
  if [ "${TESTINGOPS_REQUIRE_STAMP:-0}" = "1" ]; then
    echo "error: TestingOps: no build stamp (.testingops/build-provenance.json). Run \`testingops stamp\` before building."
    exit 1
  fi
  echo "note: TestingOps: no build stamp; this package carries no build proof."
  exit 0
fi

if ! grep -q '"testingops.build-provenance/1"' "$stamp"; then
  echo "error: TestingOps: $stamp is not a build stamp written by \`testingops stamp\`."
  exit 1
fi

if [ -z "${TARGET_BUILD_DIR:-}" ] || [ -z "${UNLOCALIZED_RESOURCES_FOLDER_PATH:-}" ]; then
  echo "error: TestingOps: run this as an Xcode build phase (TARGET_BUILD_DIR and UNLOCALIZED_RESOURCES_FOLDER_PATH are not set)."
  exit 1
fi

dest="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}/testingops"
mkdir -p "$dest"
cp "$stamp" "$dest/build-provenance.json"
echo "TestingOps: build stamp $stamp goes into the app as testingops/build-provenance.json"
