# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project aims to
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Patina is in early development; everything below is the current state of `main`
ahead of a first tagged release.

### Added

- **Library** — thumbnail grid, catalog filters (All / Edited / Rated), star
  ratings, metadata panel with camera EXIF, drag-and-drop import, filmstrip.
- **Develop** — real-time WebGL2 pipeline: white balance, exposure, contrast,
  highlights/shadows, whites/blacks, clarity, dehaze, vibrance/saturation,
  interactive tone curve, 8-band HSL mixer, sharpening, luminance + color noise
  reduction, vignette, grain.
- **Local adjustments** — radial and linear gradient masks with on-canvas
  handles, each with its own develop settings.
- **Color grading** — 3-way wheels (shadows / midtones / highlights / global).
- **16-bit linear pipeline** — two-pass WebGL2 render to an `RGBA16F` float
  framebuffer in linear light; one shader feeds preview and export.
- **Native macOS app (Tauri)** — libraw compiled into the Rust binary decodes
  RAW (incl. compressed Fujifilm X-Trans) to 16-bit linear; fast half-size
  editing proxy, full-resolution export.
- **Export dialog** — JPEG (quality), lossless 16-bit TIFF (tiled for 100 MP+),
  and an Instagram preset (1080 px, sRGB).
- **Presets** — built-in + user presets, save/apply, copy/paste settings,
  shareable `.patina` files, and XMP (Lightroom) preset import.
- **Two targets, one codebase** — static web build (VPS-deployable) and the
  native app share all of `src/` behind a thin platform seam.

### Notes

- The web build decodes RAW in 8-bit (libraw-wasm); full 16-bit latitude needs
  the native build.
- See [.claude/plans/16-bit-pipeline.md](.claude/plans/16-bit-pipeline.md) for the
  roadmap and [.claude/JOURNAL.md](.claude/JOURNAL.md) for decision history.

[Unreleased]: https://github.com/joaopfsilva/patina/commits/main
