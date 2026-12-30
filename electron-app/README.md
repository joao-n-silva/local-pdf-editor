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

#### Linux application menu

From the repository root, install the AppImage and icon into per-user Linux
directories:

```bash
mkdir -p "$HOME/.local/bin"
cp electron-app/dist/Local-PDF-Editor-0.1.0-x86_64.AppImage \
  "$HOME/.local/bin/local-pdf-editor.AppImage"
chmod +x "$HOME/.local/bin/local-pdf-editor.AppImage"

mkdir -p "$HOME/.local/share/icons/hicolor/512x512/apps"
cp electron-app/build/icon.png \
  "$HOME/.local/share/icons/hicolor/512x512/apps/local-pdf-editor.png"
```

Create `$HOME/.local/share/applications/local-pdf-editor.desktop` with:

```ini
[Desktop Entry]
Version=1.0
Type=Application
Name=Local PDF Editor
Comment=View and annotate PDF files
Exec=/home/USER/.local/bin/local-pdf-editor.AppImage %F
Icon=local-pdf-editor
Terminal=false
Categories=Office;Viewer;
MimeType=application/pdf;
StartupWMClass=local-pdf-editor
```

Replace `/home/USER` with the output of `echo "$HOME"`, then refresh the desktop
database:

```bash
update-desktop-database "$HOME/.local/share/applications"
gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
```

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
