# Security Policy

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report it privately using GitHub's
[**Report a vulnerability**](https://github.com/joaopfsilva/patina/security/advisories/new)
feature (Security → Advisories), or email **joao@codeandwaves.co**.

Please include:

- a description of the issue and its impact,
- steps to reproduce (a sample file or repro repo helps), and
- the affected target (web build, native macOS build, or both) and version/commit.

We'll acknowledge your report, investigate, and keep you updated on the fix.
Please give us a reasonable window to address the issue before any public
disclosure.

## Scope & threat model

Patina runs **client-side** — there is no backend server that handles your
data. The most relevant attack surface is **untrusted input files**:

- **RAW / image files** are decoded by LibRaw (native) or `libraw-wasm` (web)
  and the browser's image decoders.
- **Preset files** (`.patina`, legacy `.lrwpreset`, and Adobe `.xmp`) are
  parsed and sanitized: unknown keys are dropped, values are clamped to slider
  ranges, and curve/HSL/color-grade shapes are validated before use.

If you find a way to make a malicious file corrupt the app state, escape the
sanitizer, or execute code, that's in scope — please report it.

Supported: security fixes target the latest commit on the `main` branch.
