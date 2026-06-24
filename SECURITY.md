# Security Policy

## Supported versions

Patina is in active early development; only the latest `main` is supported.

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Report privately via GitHub's
[private vulnerability reporting](https://github.com/joaopfsilva/patina/security/advisories/new)
(Security → Report a vulnerability), or email **joao@codeandwaves.co**.

Include steps to reproduce, affected version/commit, and the impact. We aim to
acknowledge within a few days and will keep you updated on the fix.

## Scope notes

Patina runs client-side and never uploads your photos anywhere. Two areas worth
flagging when reviewing:

- **Imported preset files** (`.patina`, `.json`, `.xmp`) are untrusted input.
  They are sanitized on import (unknown keys dropped, numbers clamped, shapes
  validated) — report anything that bypasses this.
- The **native build** reads/writes files the user selects via OS dialogs and
  decodes RAW via libraw; report any path-handling or decode issues.
