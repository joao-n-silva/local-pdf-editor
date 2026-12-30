# Local PDF Editor Desktop

Standalone Electron wrapper for the existing PDF.js editing interface. It
launches one native Linux or Windows window containing the shared PDF
workspace. The viewer, editing controls, toolbar layout and custom document-tab
UI are loaded from `../extension` without a separate redesign.

## Development

```bash
npm install
npm start
```

Pass one or more PDF paths to open them in the shared workspace:

```bash
npm start -- /path/to/example.pdf
```

PDF files can also be dragged onto the Library or any open PDF viewer. Each
dropped PDF is added as a separate tab in the shared window.

## Packages

### Linux

```bash
npm run pack
npm run dist:linux
```

Packaging targets an AppImage with its own Linux desktop name and application
icon. The generated artifact is written to `dist/`.

### Windows

Build the MSI on a Windows x64 machine. Install Node.js with npm, then run the
following commands from PowerShell in the repository's `electron-app`
directory:

```powershell
npm install
npm run dist:win
```

This builds a 64-bit MSI installer. It creates Start Menu and desktop
shortcuts and registers `.pdf` association with **Local PDF Editor**. The
generated installer is:

```text
dist\Local-PDF-Editor-0.1.0-x64.msi
```

The MSI may be unsigned when no Windows code-signing certificate is
configured. Windows can display a security warning during installation; test
and sign the installer before distributing it.
