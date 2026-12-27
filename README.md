# ShapeFence

An offline command-line tool for spotting structural drift between JSON or JSONC documents without including scalar values in diagnostic reports.

An environment-specific URL or token may legitimately differ, while a missing field, an unexpected type, or a duplicate key can be a deployment risk. ShapeFence compares structure, not content. It has no runtime npm dependencies, telemetry, network requests, or file-write behavior.

## Quick start

Requires Node.js 20+. Clone or unpack the source, then use:

```sh
node src/cli.mjs examples/baseline.json examples/candidate.json
```

Expected output:

```text
DRIFT: 4 structural difference(s).
MISSING "/auth/token": string -> (absent)
EXTRA "/debug": (absent) -> boolean
TYPE "/retry/count": number -> string
EXTRA "/retry/delays/2": (absent) -> number
```

Exit status: **0** matching shape; **1** structural differences; **2** malformed input, duplicate keys, read failure, or invalid arguments.

## Options

| Flag | Purpose |
| --- | --- |
| `--jsonc` | Allow comments and trailing commas in both files. |
| `--format=json` | Machine-readable result for CI or scripts, including argument errors. |
| `--hide-paths` | Suppress JSON pointers and member names from diagnostics. Input filenames are never printed. |
| `--limit=N` | Cap recorded differences (1–1000, default 100), while counting all differences. |
| `--help` / `--version` | Usage / version. |
| `--` | End options before file paths beginning with a hyphen. |

```sh
node src/cli.mjs --hide-paths --format=json baseline.json candidate.json
node src/cli.mjs --jsonc baseline.jsonc candidate.jsonc
node --test
```

Use the exit code as a local preflight gate. Never include private configuration files in your repository. Run against synthetic fixtures to evaluate the tool.

## Defined comparison semantics

- Object key order and whitespace do not matter.
- Matching primitive types are equivalent even if their values differ (e.g. all valid JSON numbers share one type).
- Arrays compare position by position; length changes cause missing/extra index findings. Reordering objects with different shapes may report drift.
- A missing or extra subtree is reported once at its root, not once per descendant.
- Object keys are compared as decoded strings; duplicate keys, including escaped equivalents, reject the input. The parser fails on the first invalid input or duplicate member.
- JSON Pointer paths use RFC 6901 escaping. Diagnostics use one-based line and UTF-16 column positions.
- Inputs must be valid UTF-8, at most 5 MiB per file and at most 128 nesting edges and 100,000 value nodes per document. A leading UTF-8 BOM is tolerated.

## Privacy and limitations

Reports omit **scalar values** and filenames. Default reports do include property names, which may themselves be sensitive or contain tokens. Use `--hide-paths` when sharing diagnostic output and inspect anything before sending it. The tool still reads entire input data into process memory; it is not a sandbox, encryption tool or secret scanner. File paths remain visible to the invoking environment and may appear in shell history. Error messages omit source excerpts. This utility has no commitment to detect every operational configuration error: same-shape documents can still have invalid or dangerous values. It is not a JSON Schema validator.

Strict JSON is the default. JSONC mode is an explicitly defined extension (comments and trailing commas), not a claim of support for all nonstandard JSON dialects.

## Why this exists and alternatives

RFC 8259 section 4 explains interoperability risks of nonunique object names: <https://www.rfc-editor.org/rfc/rfc8259#section-4>. For ordinary value-aware diffs, use tools such as jq or json-diff (<https://github.com/andreyvit/json-diff>). For broader linter/validation needs, choose an established linter or JSON Schema validation. ShapeFence's deliberately narrow combination is local shape-only output, explicit duplicate-key rejection, optional hiding of property names, and no dependency install. This is not a claim of novel algorithms or superiority over existing tools.

## Development

```sh
node --test
```

See CONTRIBUTING.md and SECURITY.md. This is an early version. Only local tests on the development runtime are claimed; cross-platform compatibility is not yet independently verified. No ecosystem adoption or external contributor claims are made.

Licensed under the MIT License. See LICENSE for the complete terms.
