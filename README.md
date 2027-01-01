# Local PDF Editor

A local-first PDF annotation application for Linux and Windows, with a Chrome
extension that shares the same PDF editor implementation.

Local PDF Editor is built around PDF.js and focuses on practical annotation
work: stylus drawing, highlighting, comments, sticky notes, signatures and
document organization in a shared tabbed workspace.

> [!IMPORTANT]
> **Development transparency**
>
> - This application was developed entirely with GitHub Copilot.
> - The code has not been manually reviewed by the project owner.
> - The application is used daily by the project owner on Debian Linux.
> - The Windows version has not been thoroughly tested.
>
> Use the releases with appropriate caution, keep backups of important PDFs,
> and report problems through the issue tracker.

## Downloads

| Platform | Package |
|---|---|
| Windows x64 | [Download the latest MSI](https://github.com/joao-n-silva/local-pdf-editor/releases/latest) |
| Linux x64 | [Download the latest AppImage](https://github.com/joao-n-silva/local-pdf-editor/releases/latest) |
| Source | [Clone the repository](https://github.com/joao-n-silva/local-pdf-editor) |

The first public release is planned as `v0.1.0` pre-release.

## Features

- One desktop workspace with PDF tabs.
- Shared Library tab for currently open and previously opened PDFs.
- Native PDF drag-and-drop on desktop.
- Pen/stylus drawing and freehand highlighting.
- Text annotations, images, signatures and annotation comments.
- Custom sticky notes with edit and delete support.
- Select-and-delete support for drawings, highlights, text, images and notes.
- Eraser for drawings and highlights created in the current session.
- Undo and redo for PDF.js annotation edits.
- Annotation counts on page thumbnails and PDF outline sections.
- Search, zoom, page navigation, outline navigation and printing.
- Local processing; PDF files are not uploaded to a service.
- Matching desktop support for Linux and Windows.
- Experimental Chrome extension using the same editor UI.

## Install the desktop application

### Windows

1. Download the MSI from the
   [latest release](https://github.com/joao-n-silva/local-pdf-editor/releases/latest).
2. Run `Local-PDF-Editor-0.1.0-x64.msi`.
3. Choose the installation scope and complete the installer.

The installer creates Start Menu and desktop shortcuts and registers the PDF
file association. Unsigned development builds may produce a Windows security
warning.

### Linux

1. Download the AppImage from the
   [latest release](https://github.com/joao-n-silva/local-pdf-editor/releases/latest).
2. Make it executable:

```bash
chmod +x Local-PDF-Editor-0.1.0-x86_64.AppImage
```

3. Run it:

```bash
./Local-PDF-Editor-0.1.0-x86_64.AppImage
```

To add it to the current user's application menu, follow
[Linux application installation](electron-app/README.md#linux-application-menu).

## Install the Chrome extension

The desktop application is standalone; installing the Chrome extension is not
required.

To try the extension:

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select the `extension` directory.
5. Open the extension details and enable **Allow access to file URLs**.
6. Open or reload a local PDF in Chrome.

The extension asks whether to open the document in a new window, the current
window, or the shared PDF window.

## Build from source

Prerequisites:

- Git
- Node.js 20 or newer
- npm

Clone the repository:

```bash
git clone https://github.com/joao-n-silva/local-pdf-editor.git
cd local-pdf-editor/electron-app
npm ci
```

### Linux AppImage

```bash
npm run dist:linux
```

Output:

```text
dist/Local-PDF-Editor-0.1.0-x86_64.AppImage
```

### Windows MSI

Build on a Windows x64 machine:

```powershell
npm ci
npm run dist:win
```

Output:

```text
dist\Local-PDF-Editor-0.1.0-x64.msi
```

See [electron-app/README.md](electron-app/README.md) for package details,
development commands and Linux desktop integration.

## Development

```bash
cd electron-app
npm start
```

The desktop wrapper intentionally reuses the UI and editor implementation in
`extension/`. Changes to the shared viewer therefore affect both the desktop
application and the Chrome extension. Electron-specific window and packaging
behavior belongs in `electron-app/`.

To open a PDF from the command line:

```bash
npm start -- /path/to/document.pdf
```

## Known limitations

- This is an early `0.x` release, not a feature-for-feature replacement for
  Adobe Acrobat, Okular or browser PDF readers.
- Password-protected PDFs and digitally signed PDFs have not been fully tested.
- Saving a digitally signed PDF can invalidate its signature.
- Custom sticky notes and some deletions may not be included in PDF.js's normal
  annotation undo history.
- Annotation compatibility varies when PDFs are created by different
  applications.
- The application does not securely redact PDF content or edit original page
  text/layout.
- Annotation attribution for multiple outline sections on the same page uses
  the section destination's vertical PDF coordinate.

## Reporting bugs and requesting features

Use the GitHub issue tracker:

- [Report a bug](https://github.com/joao-n-silva/local-pdf-editor/issues/new?template=bug_report.yml)
- [Request a feature](https://github.com/joao-n-silva/local-pdf-editor/issues/new?template=feature_request.yml)

Please include the application version, operating system, steps to reproduce,
and a sample PDF only if it can be shared publicly. Never attach sensitive
documents.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, branch, testing and pull
request guidance. Security reports should follow [SECURITY.md](SECURITY.md).

## License

The project source is licensed under the
[Apache License 2.0](LICENSE).

Bundled components retain their own licenses:

- PDF.js 6.5.438 — Apache-2.0
- pdf-lib 1.17.1 — MIT

See [NOTICE](NOTICE) and the bundled license files for third-party notices.
