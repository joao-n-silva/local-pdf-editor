# Local PDF Editor for Chrome

An experimental Chrome extension that provides a PDF.js-based viewer with
additional annotation tools. Files are opened through PDF.js and processed
locally in the browser.

## Install

1. Open `chrome://extensions` and enable **Developer mode**.
2. Select **Load unpacked** and choose the `extension` folder.
3. Open the extension's **Details** and enable **Allow access to file URLs**.
4. Open a local `.pdf` file in Chrome, or reload a PDF tab that is already open.
   A destination prompt asks whether to open the PDF in:
   - **New window**: a separate window for only that PDF.
   - **Same window**: the current tab in its existing window.
   - **Shared window**: the toolbar-free popup window that groups all PDFs
     opened with this option in a custom PDF tab strip. Its non-closable
     leftmost **Library** tab lists currently open and previously opened files,
     with separate file-name and full-path columns. Use **Open PDF** in the
     Library to select a local file and add it directly to the shared window.

Other websites and online PDFs are not redirected. PDF.js's **Open file**
control and drag-and-drop continue to work inside the viewer.

## Use

- On a touchscreen, drag a PDF page with a finger to pan. Use a pen/stylus or
  mouse to interact with the page and its editing tools. Toolbar and sidebar
  controls can still be used with a finger. Pinch-to-zoom on the page is
  disabled; use the zoom controls instead.
- Use the top toolbar for search, highlighting, text,
  drawing and comments attached to annotations. Page thumbnails show one badge
  with the total number of counted annotations on each annotated page.
  The document outline shows aggregate badges for annotations within each
  chapter or section's page range.
  Active toolbar buttons are highlighted in blue. The page-preview sidebar,
  page navigation and zoom controls are in the bottom toolbar.
- Open the three-dot menu to print the PDF.
- Use the fullscreen button in the bottom toolbar's right corner to toggle the
  window's fullscreen state, like F11. The PDF editing toolbars remain available.
- The Undo and Redo buttons in the top toolbar use the same PDF.js
  editing history as Ctrl+Z and Ctrl+Y. Custom sticky-note changes and deletions
  of annotations already in the file are not included in that history.
- In Draw and Highlight modes, dragging on the page draws freely instead of
  selecting text or existing annotations. Press Escape to return to normal
  text selection; it is the default when opening a PDF. Completed strokes and
  highlights are not left selected after the mouse or stylus is lifted.
  The drawing tool starts with blue ink; its color can be changed in its settings.
- Choose **Select annotation** and click an annotation with a pen or mouse to
  highlight it with a blue outline. Click another annotation to change the
  selection, or an empty area to clear it. Use the delete icon at the lower-right
  corner of the selection to remove a drawing, highlight, text annotation,
  image or sticky note.
  Deletions of existing annotations are session-only. Locked or read-only annotations, direct
  PDF objects, and annotations with replies cannot be deleted. Other types,
  including links and form fields, are protected. Escape exits the mode.
  Hidden annotations and popup containers are not selectable.
- Select **Erase** and use a pen or mouse to touch or drag across drawings and
  highlights created in this tab. Whole touched annotations are removed,
  including overlapping ones. Annotations already present when the PDF was
  opened, sticky notes and other annotation types are not erased. The pointer
  shows an eraser over the page; its lower-left
  tip marks the erase point. Escape exits eraser mode.
- Click a drawing, highlight, text, image or signature tool to toggle it on or
  off. Turning it off returns to normal text selection. Press Escape to exit
  the active tool and return to text selection.
  Click the image tool to open its menu, then choose **Add image** to select a
  file. For drawing,
  highlight, text and signature settings, hold the tool button for two seconds;
  keyboard users can press Alt+Down Arrow. Tool settings close after choosing an option,
  interacting with the PDF, pressing Escape, or 10 seconds of inactivity.
- Routine status and annotation-deletion undo popups are suppressed; errors and
  messages about blocked actions remain visible. PDF.js undo commands are still
  available while editing.
- The comments toolbar opens a sidebar showing comments on the current page.
  Its contents change as you move between pages.
- Choose **Add sticky note** (the note icon), click a page and enter text in the
  note window. The pointer shows a pushpin whose tip marks the placement point.
  Select **Save note** to add it to the current session, or **Cancel** to discard it.
  Click a note to open, edit or delete it.
  Locked notes and notes stored as direct PDF annotations cannot be edited.
  Deleting notes with replies is not supported.
- Open the left panel and choose **Annotations** in its dropdown to show each page's annotation counts by type, including
  annotations already in the file. Only pages with annotations are shown.
  Select a page to navigate to it. **Refresh list** includes recent edits.
  Popup containers, form fields and links are not counted.
- Thumbnail counts update when the Pages panel is toggled, a sticky note is
  added, edited or deleted, or the annotation list is opened or refreshed. After other
  edits, refresh the list or reopen the Pages panel to update the badges.
- Use PDF.js's normal **Download** control to download annotations supported by
  PDF.js. Custom sticky notes and deletions of annotations already present in
  the document are kept in memory for the current viewer session and are not
  included in that download.
- Use the Close button at the right of the top toolbar to close the viewer tab.

This is an early prototype, not a feature-for-feature clone of Chrome's or
Edge's PDF reader.
The list shows counts, not annotation contents. The custom note and existing-
annotation deletion features are session-only. Password-protected PDFs and PDFs
with digital signatures have not been tested.

## Desktop application

The Electron wrapper in [electron-app/](./electron-app/) runs the same
toolbar-free shared workspace as an independent Linux application. It keeps a
single native window and preserves the existing PDF editing controls.

```bash
cd electron-app
npm install
npm start
```

### Add the AppImage to Linux applications

Build the AppImage first:

```bash
cd electron-app
npm run dist
cd ..
```

From the repository root, install it and its icon into the current user's
local application directories:

```bash
mkdir -p "$HOME/.local/bin"
cp electron-app/dist/Local-PDF-Editor-0.1.0-x86_64.AppImage \
  "$HOME/.local/bin/local-pdf-editor.AppImage"
chmod +x "$HOME/.local/bin/local-pdf-editor.AppImage"

mkdir -p "$HOME/.local/share/icons/hicolor/512x512/apps"
cp electron-app/build/icon.png \
  "$HOME/.local/share/icons/hicolor/512x512/apps/local-pdf-editor.png"
```

Create the desktop launcher:

```bash
mkdir -p "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/local-pdf-editor.desktop" <<'EOF'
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
EOF
```

Replace `/home/USER` in the `.desktop` file with the output of:

```bash
echo "$HOME"
```

Then refresh the desktop database:

```bash
update-desktop-database "$HOME/.local/share/applications"
gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
```

The **Local PDF Editor** application should now appear in the desktop
application list. Log out and back in if the icon or launcher is not shown
immediately.

## Dependencies

- PDF.js 6.5.438 (Apache-2.0) is bundled in `extension/pdfjs`. Its
  `viewer.html` and `viewer.mjs` have small local integration changes.
- pdf-lib 1.17.1 (MIT) is bundled in `extension/vendor/pdf-lib`.

The bundled licenses are in the respective dependency folders.
