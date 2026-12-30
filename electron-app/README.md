# Local PDF Editor Desktop

Standalone Electron wrapper for the existing PDF.js editing interface. It
launches one native Linux window containing the shared PDF workspace. The
viewer, editing controls, toolbar layout and custom document-tab UI are loaded
from `../extension` without a separate redesign.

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

## Linux package

```bash
npm run pack
npm run dist
```

Packaging targets an AppImage with its own Linux desktop name and application
icon. The generated artifact is written to `dist/`.
