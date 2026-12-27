# Changelog

## Unreleased

- Return deterministic structured JSON for argument errors when `--format=json` is present, even after an invalid option. Respect `--` and preserve text-mode errors and exit codes.
- Add regression coverage for JSON usage errors and literal flag-shaped filenames.

## 0.1.0 — initial development candidate

- Offline JSON/JSONC shape comparison with duplicate-key rejection.
- Deterministic structural diagnostics, JSON output, optional path suppression, and output cap.
- Local examples and tests; no package registry release, remote CI or public adoption claims.
