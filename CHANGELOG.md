# Changelog

All notable changes to this project will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/) where
practical, and releases use [Semantic Versioning](https://semver.org/).

## [Unreleased]

No unreleased changes yet.

## [0.1.0] - 2027-01-01

Initial public pre-release.

### Added

- PDF.js-based local PDF annotation workspace for desktop and Chrome.
- Shared PDF tabs and a Library view.
- Native desktop drag-and-drop for PDFs.
- Previously opened file history with full paths and last-opened timestamps.
- Sortable Library columns, reopen actions and history clearing.
- Stylus drawing, highlighting, text, images, signatures, comments and notes.
- Annotation selection, deletion and eraser tools.
- Annotation counts on thumbnails and PDF outline sections.
- Same-page and cross-page outline section attribution.
- Live updates for outline annotation counts after annotation changes.
- Linux AppImage desktop application.
- Windows x64 MSI desktop application and packaging configuration.
- Application version display in the Library.
- Chrome extension using the shared editor implementation.
- Apache-2.0 project license and third-party notices.
- Public README, contribution guidance, security policy and changelog.
- Bug-report, feature-request and pull-request templates.
- Linux and Windows GitHub Actions build and release workflows.
- Development-transparency and Windows testing notice in the README.

### Security

- Added instructions for private vulnerability reporting.

### Known limitations

- Password-protected and digitally signed PDFs have not been fully tested.
- Saving a digitally signed PDF can invalidate its signature.
- Annotation compatibility varies across PDF applications.
- The Windows application has received less testing than the Debian Linux
  application.

[Unreleased]: https://github.com/joao-n-silva/local-pdf-editor/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/joao-n-silva/local-pdf-editor/releases/tag/v0.1.0
