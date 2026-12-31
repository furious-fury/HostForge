#!/usr/bin/env bash
# Prints what CHANGELOG.md says about one version, for its page on GitHub.
#
#   scripts/release-notes.sh 0.10.0
#
# GitHub shows each line break on that page, so a wrapped paragraph becomes one
# line again.
set -euo pipefail

version="${1:?usage: release-notes.sh VERSION}"
notes="$(awk -v start="## [${version}] - " '
  index($0, start) == 1 { inside = 1; next }
  /^## / { inside = 0 }
  !inside { next }
  /^$/ || /^#/ || /^- / || /^[0-9]+\. / || /^\*\*/ { if (line != "") print line; line = $0; if ($0 == "") print ""; next }
  { sub(/^ +/, ""); line = line == "" ? $0 : line " " $0 }
  END { if (line != "") print line }
' "$(dirname "${BASH_SOURCE[0]}")/../CHANGELOG.md")"
if [[ -z "${notes}" ]]; then
  echo "error: CHANGELOG.md has no section for ${version}" >&2
  exit 1
fi
printf '%s\n' "${notes}"
