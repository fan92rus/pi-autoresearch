#!/usr/bin/env bash
set -euo pipefail
# pi-research-loop fork of pi-autoresearch: no runtime dependencies.
# package.json declares no dependencies; tests run on local stubs (tests/*-stub.mjs,
# tests/redirect-loader.mjs), so nothing to install. Script is an idempotent no-op
# with diagnostics, as required by skills/agile-solve (".taskflow/setup.sh").
echo "setup: no dependencies to install (package.json has no dependencies; tests use stubs)" >&2
exit 0