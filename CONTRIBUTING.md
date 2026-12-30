# Contributing to Local PDF Editor

Thank you for considering a contribution.

## Before starting

- Search existing issues and pull requests before opening a duplicate.
- Use an issue to discuss significant behavior or UI changes before implementation.
- Never include personal or sensitive PDF files in a report, test, commit or
  pull request.

## Development setup

Prerequisites:

- Git
- Node.js 20 or newer
- npm

```bash
git clone https://github.com/joao-n-silva/local-pdf-editor.git
cd local-pdf-editor/electron-app
npm ci
npm start
```

The shared UI is stored in `extension/`. Electron-specific window, packaging
and operating-system integration belongs in `electron-app/`.

## Branch naming

- `feature/<short-name>`
- `fix/<short-name>`
- `docs/<short-name>`

The stable branch is `main`.

## Validation

Run the smallest relevant checks:

```bash
node --check main.js
node --check preload.js
git diff --check
```

For package changes, also validate the applicable build:

```bash
npm run dist:linux
```

On Windows:

```powershell
npm run dist:win
```

## Pull requests

1. Keep changes focused.
2. Add tests or provide reproducible manual verification for behavior changes.
3. Update directly related documentation.
4. Do not commit generated `dist/`, `node_modules/`, AppImage or MSI output.
5. Explain user-visible behavior and any platform-specific limitations.
6. Include screenshots for visible UI changes when safe to share.

## Generated and bundled files

PDF.js and pdf-lib are intentionally bundled to make the extension and
standalone builds reproducible. Do not edit vendored dependency files unless
the change requires a deliberate, documented integration patch.

## Code of conduct

Be respectful, constructive and specific. Harassment, discrimination and
sharing private information are not acceptable.
