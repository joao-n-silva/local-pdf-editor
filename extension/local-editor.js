import { PDFViewerApplication as app, PDFViewerApplicationConstants as constants, PDFViewerApplicationOptions as options } from "./pdfjs/web/viewer.mjs";
import { AnnotationEditorParamsType, AnnotationEditorType } from "./pdfjs/build/pdf.mjs";

const browserApi = window.electronEditor?.chrome || window.chrome;
const { PDFDocument, PDFName, PDFArray, PDFDict, PDFHexString, PDFRef } = globalThis.PDFLib;
let stickyNotes = [];
const existingNotes = new Map();
let addingNote = false;
let erasing = false;
let selectingAnnotation = false;
let selectedAnnotation = null;
let selectionRequest = 0;
const pageAnnotationCache = new WeakMap();
const deletedAnnotations = new Map();
let deletingAnnotation = false;
let eraserGesture = false;
let localFile = "";
let originalName = "document.pdf";
let refreshing = false;
let refreshPending = false;
let annotationCounts = new Map();
let annotationPositions = new Map();
let outlineBadgeRequest = 0;
let annotationRefreshTimer = 0;
let pdfDirty = false;
let stickyDeletionDirty = false;
let saving = false;
let noteDraft = null;
let savedFileHandle = null;
let closingDocument = false;

document.addEventListener("webviewerloaded", () => {
  window.addEventListener("beforeunload", (event) => {
    if (closingDocument) {
      event.stopImmediatePropagation();
    } else if (saving || hasUnsavedChanges()) {
      event.preventDefault();
    }
  }, true);
  options.set("defaultUrl", "");
  options.set("enableComment", true);
  options.set("enableHighlightFloatingButton", true);
  options.set("enableScripting", false);
  options.set("enableAltTextModelDownload", false);
  options.set("enableGuessAltText", false);
});

function showStatus(text) {
  document.getElementById("localStatus").textContent = text;
}

function markSharedFileEdited() {
  if (window.parent === window ||
      new URL(location.href).searchParams.get("sharedWindow") !== "1") return;
  browserApi.runtime.sendMessage({
    type: "record-shared-pdf-edit",
    fileUrl: localFile,
    fileName: originalName
  }).catch(error => console.error("Could not update the edited PDF history:", error));
}

function hasUnsavedChanges() {
  const draftChanged = noteDraft && document.getElementById("localNoteText").value !== noteDraft.note.text;
  return pdfDirty || stickyDeletionDirty || draftChanged ||
    stickyNotes.some(note => note.dirty) || [...existingNotes.values()].some(note => note.dirty);
}

async function setupFullscreenButton() {
  const button = document.getElementById("localFullscreen");
  let windowId;
  let previousState = "normal";
  let changing = false;
  let refreshTimer;
  function updateState(windowInfo) {
    if (windowInfo.id == null) throw new Error("Could not identify the document window.");
    if (windowInfo.id !== windowId) {
      windowId = windowInfo.id;
      previousState = "normal";
    }
    if (windowInfo.state === "normal" || windowInfo.state === "maximized") {
      previousState = windowInfo.state;
    }
    const fullscreen = windowInfo.state === "fullscreen";
    button.setAttribute("aria-pressed", String(fullscreen));
    button.title = fullscreen ? "Exit fullscreen (F11)" : "Fullscreen (F11)";
    button.setAttribute("aria-label", fullscreen ? "Exit fullscreen" : "Fullscreen");
  }
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      if (changing) return;
      try {
        updateState(await browserApi.windows.getCurrent());
      } catch (error) {
        showStatus(`Could not check fullscreen: ${error.message}`);
        console.error("Could not check fullscreen:", error);
      }
    }, 150);
  }
  try {
    updateState(await browserApi.windows.getCurrent());
    browserApi.windows.onBoundsChanged.addListener((windowInfo) => {
      if (windowInfo.id === windowId) scheduleRefresh();
    });
    window.addEventListener("resize", scheduleRefresh);
    window.addEventListener("focus", scheduleRefresh);
    button.disabled = false;
  } catch (error) {
    showStatus(`Could not initialize fullscreen: ${error.message}`);
    console.error("Could not initialize fullscreen:", error);
    return;
  }
  button.addEventListener("click", async () => {
    button.disabled = true;
    changing = true;
    try {
      const current = await browserApi.windows.getCurrent();
      updateState(current);
      const state = current.state === "fullscreen" ? previousState : "fullscreen";
      updateState(await browserApi.windows.update(windowId, { state }));
    } catch (error) {
      showStatus(`Could not change fullscreen: ${error.message}`);
      console.error("Could not change fullscreen:", error);
    } finally {
      changing = false;
      button.disabled = false;
      scheduleRefresh();
    }
  });
}

async function closeDocument() {
  if (window.parent !== window &&
      new URL(location.href).searchParams.get("sharedWindow") === "1") {
    window.parent.postMessage({
      type: "close-shared-pdf",
      fileUrl: localFile
    }, window.electronEditor?.isDesktop ? "*" : browserApi.runtime.getURL("").replace(/\/$/, ""));
    return;
  }
  try {
    const tab = await browserApi.tabs.getCurrent();
    if (tab?.id == null) throw new Error("Could not identify the document tab.");
    closingDocument = true;
    await browserApi.tabs.remove(tab.id);
  } catch (error) {
    closingDocument = false;
    showStatus(`Could not close the document: ${error.message}`);
    console.error("Could not close the document:", error);
  }
}

function isLocalPdf(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "file:" && url.pathname.toLowerCase().endsWith(".pdf")) ||
      url.protocol === "blob:";
  } catch {
    return false;
  }
}

function setAdding(value) {
  if (value) setErasing(false);
  if (value) setSelectingAnnotation(false);
  addingNote = value;
  document.getElementById("localSticky").setAttribute("aria-pressed", String(value));
  document.getElementById("viewer").classList.toggle("localAdding", value);
  if (value) {
    document.getElementById("localSticky").focus({ preventScroll: true });
    if (app.pdfViewer.annotationEditorMode !== AnnotationEditorType.NONE) {
      app.pdfViewer.annotationEditorMode = { mode: AnnotationEditorType.NONE };
    }
  }
  updateDrawingInteraction(app.pdfViewer.annotationEditorMode);
  showStatus("");
}

function setErasing(value) {
  if (value) setSelectingAnnotation(false);
  erasing = value;
  document.getElementById("localEraser").setAttribute("aria-pressed", String(value));
  document.getElementById("viewer").classList.toggle("localErasing", value);
  if (value) {
    if (addingNote) setAdding(false);
    document.getElementById("localEraser").focus({ preventScroll: true });
    if (app.pdfViewer.annotationEditorMode !== AnnotationEditorType.NONE) {
      app.pdfViewer.annotationEditorMode = { mode: AnnotationEditorType.NONE };
    }
  }
  showStatus("");
}

function drawAnnotationSelection() {
  const oldOutline = document.querySelector(".localAnnotationSelection");
  if (!selectingAnnotation || !selectedAnnotation) {
    if (oldOutline?.contains(document.activeElement)) document.getElementById("localSelectAnnotation").focus({ preventScroll: true });
    oldOutline?.remove();
    return;
  }
  const { pageIndex, rect } = selectedAnnotation;
  const view = app.pdfViewer.getPageView(pageIndex);
  if (!view?.div.isConnected || !view.viewport) {
    oldOutline?.remove();
    return;
  }
  const [x1, y1] = view.viewport.convertToViewportPoint(rect[0], rect[1]);
  const [x2, y2] = view.viewport.convertToViewportPoint(rect[2], rect[3]);
  let outline = oldOutline;
  if (!outline || outline.parentElement !== view.div) {
    oldOutline?.remove();
    outline = document.createElement("div");
    outline.className = "localAnnotationSelection";
    const button = document.createElement("button");
    button.className = "localAnnotationDelete";
    button.type = "button";
    button.title = "Delete selected annotation";
    button.setAttribute("aria-label", "Delete selected annotation");
    button.addEventListener("click", deleteSelectedAnnotation);
    outline.append(button);
    view.div.append(outline);
  }
  outline.style.left = `${Math.min(x1, x2)}px`;
  outline.style.top = `${Math.min(y1, y2)}px`;
  outline.style.width = `${Math.max(4, Math.abs(x2 - x1))}px`;
  outline.style.height = `${Math.max(4, Math.abs(y2 - y1))}px`;
  const button = outline.querySelector(".localAnnotationDelete");
  button.disabled = deletingAnnotation;
  button.style.left = `${Math.max(0, Math.min(view.viewport.width - 28, Math.max(x1, x2) - 14)) - Math.min(x1, x2) - 2}px`;
  button.style.top = `${Math.max(0, Math.min(view.viewport.height - 28, Math.max(y1, y2) - 14)) - Math.min(y1, y2) - 2}px`;
}

function setSelectingAnnotation(value) {
  if (selectingAnnotation === value) return;
  selectingAnnotation = value;
  selectionRequest++;
  selectedAnnotation = null;
  document.getElementById("localSelectAnnotation").setAttribute("aria-pressed", String(value));
  document.getElementById("viewer").classList.toggle("localSelectingAnnotation", value);
  if (value) {
    if (addingNote) setAdding(false);
    if (erasing) setErasing(false);
    document.getElementById("localSelectAnnotation").focus({ preventScroll: true });
    if (app.pdfViewer.annotationEditorMode !== AnnotationEditorType.NONE) {
      app.pdfViewer.annotationEditorMode = { mode: AnnotationEditorType.NONE };
    }
  }
  showStatus("");
  drawAnnotationSelection();
}

function annotationContainsPoint(annotation, point, radius) {
  if (annotation.subtype === "Ink" && annotation.inkLists?.length) {
    const reach = radius + (annotation.borderStyle?.width || 1) / 2;
    return annotation.inkLists.some(path => {
      for (let i = 0; i + 1 < path.length; i += 2) {
        const a = [path[i], path[i + 1]];
        const b = i + 3 < path.length ? [path[i + 2], path[i + 3]] : a;
        if (pointSegmentDistance(point, a, b) <= reach) return true;
      }
      return false;
    });
  }
  const [x1, y1, x2, y2] = annotation.rect;
  return point[0] >= Math.min(x1, x2) - radius && point[0] <= Math.max(x1, x2) + radius &&
    point[1] >= Math.min(y1, y2) - radius && point[1] <= Math.max(y1, y2) + radius;
}

async function selectAnnotation(page, clientX, clientY) {
  const request = ++selectionRequest;
  const pdf = app.pdfDocument;
  const pageIndex = Number(page.dataset.pageNumber) - 1;
  const view = app.pdfViewer.getPageView(pageIndex);
  const bounds = page.getBoundingClientRect();
  const point = view.viewport.convertToPdfPoint(clientX - bounds.left - page.clientLeft, clientY - bounds.top - page.clientTop);
  const radius = 5 / view.viewport.scale;
  const manager = app.pdfViewer._layerProperties.annotationEditorUIManager;
  const notes = stickyNotes.filter(note => note.pageIndex === pageIndex);
  const changedAnnotations = new Set();
  let match = null;
  for (const note of notes.reverse()) {
    const rect = [note.x - 10, note.y - 10, note.x + 10, note.y + 10];
    if (annotationContainsPoint({ rect }, point, radius)) {
      match = { pageIndex, rect, type: "Sticky note", note };
      break;
    }
  }
  if (!match) {
    const editors = [...manager.getEditors(pageIndex)].reverse();
    for (const editor of editors) {
      if (deletedAnnotations.has(`${pageIndex}:${editor.annotationElementId}`)) continue;
      const data = editor.serialize();
      if (editor.annotationElementId && data) changedAnnotations.add(editor.annotationElementId);
      if (!data?.rect) continue;
      const hit = ["ink", "highlight"].includes(editor.editorType)
        ? editorTouched(editor, point, point, radius)
        : annotationContainsPoint(data, point, radius);
      if (hit) {
        match = { pageIndex, rect: data.rect, type: editor.editorType, editor, id: editor.annotationElementId };
        break;
      }
    }
  }
  if (!match) {
    let cache = pageAnnotationCache.get(pdf);
    if (!cache) pageAnnotationCache.set(pdf, cache = new Map());
    if (!cache.has(pageIndex)) cache.set(pageIndex, pdf.getPage(pageIndex + 1).then(pdfPage => pdfPage.getAnnotations()));
    let annotations;
    try {
      annotations = await cache.get(pageIndex);
    } catch (error) {
      cache.delete(pageIndex);
      throw error;
    }
    if (request !== selectionRequest || !selectingAnnotation || pdf !== app.pdfDocument) return;
    for (const annotation of annotations.slice().reverse()) {
      if (!annotation.rect || annotation.subtype === "Popup" || annotation.annotationFlags & (1 | 2 | 32) ||
          changedAnnotations.has(annotation.id) ||
          deletedAnnotations.has(`${pageIndex}:${annotation.id}`) ||
          manager.isDeletedAnnotationElement(annotation.id) ||
          existingNotes.get(`${pageIndex}:${annotation.id}`)?.deleted) continue;
      if (annotationContainsPoint(annotation, point, radius)) {
        const editor = [...manager.getEditors(pageIndex)].find(editor => editor.annotationElementId === annotation.id);
        match = {
          pageIndex,
          rect: annotation.rect,
          type: annotation.subtype || "Annotation",
          id: annotation.id,
          editor
        };
        break;
      }
    }
  }
  if (request !== selectionRequest || !selectingAnnotation || pdf !== app.pdfDocument) return;
  selectedAnnotation = match;
  drawAnnotationSelection();
  showStatus("");
}

function setupAnnotationSelection() {
  const viewer = document.getElementById("viewer");
  window.addEventListener("pointerdown", event => {
    if (!selectingAnnotation || event.pointerType === "touch" || event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.target.closest(".localAnnotationDelete")) return;
    const page = event.target.closest("#viewer .page");
    if (!page) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (saving || app.pdfViewer.annotationEditorMode !== AnnotationEditorType.NONE) {
      showStatus("Please wait for the current PDF operation to finish.");
      return;
    }
    selectAnnotation(page, event.clientX, event.clientY).catch(error => {
      showStatus(`Could not select annotation: ${error.message}`);
      console.error("Could not select annotation:", error);
    });
  }, true);
  viewer.addEventListener("click", event => {
    if (!selectingAnnotation || (event.target instanceof Element && event.target.closest(".localAnnotationDelete"))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  viewer.addEventListener("keydown", event => {
    if (!selectingAnnotation || !["Enter", " "].includes(event.key) || !(event.target instanceof Element)) return;
    const target = event.target.closest(".localNoteMarker, [data-annotation-id]");
    const page = target?.closest("#viewer .page");
    if (!page) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const rect = target.getBoundingClientRect();
    selectAnnotation(page, rect.left + rect.width / 2, rect.top + rect.height / 2).catch(error => {
      showStatus(`Could not select annotation: ${error.message}`);
      console.error("Could not select annotation:", error);
    });
  }, true);
}

function pointSegmentDistance(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function segmentsTouch(a, b, c, d, radius) {
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const abC = cross(a, b, c), abD = cross(a, b, d);
  const cdA = cross(c, d, a), cdB = cross(c, d, b);
  if (((abC > 0 && abD < 0) || (abC < 0 && abD > 0)) &&
      ((cdA > 0 && cdB < 0) || (cdA < 0 && cdB > 0))) return true;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b)) <= radius;
}

function editorTouched(editor, start, end, radius) {
  const data = editor.serialize();
  if (!data) throw new Error("Could not read the geometry of a new annotation.");
  if (data.quadPoints) {
    const q = data.quadPoints;
    for (let i = 0; i < q.length; i += 8) {
      const corners = [[q[i], q[i + 1]], [q[i + 2], q[i + 3]], [q[i + 6], q[i + 7]], [q[i + 4], q[i + 5]]];
      const inside = point => {
        const signs = corners.map((corner, j) => {
          const next = corners[(j + 1) % 4];
          return (next[0] - corner[0]) * (point[1] - corner[1]) - (next[1] - corner[1]) * (point[0] - corner[0]);
        });
        return signs.every(n => n >= 0) || signs.every(n => n <= 0);
      };
      if (inside(start) || inside(end) || corners.some((corner, j) => segmentsTouch(start, end, corner, corners[(j + 1) % 4], radius))) return true;
    }
    return false;
  }
  const paths = data.paths?.points || data.outlines?.points;
  if (!paths?.length) throw new Error("This annotation has unsupported stroke geometry.");
  const reach = radius + (data.thickness || 0) / 2;
  for (const path of paths) {
    if (path.length < 2) continue;
    let previous = [path[0], path[1]];
    if (path.length === 2 && pointSegmentDistance(previous, start, end) <= reach) return true;
    for (let i = 2; i + 1 < path.length; i += 2) {
      const current = [path[i], path[i + 1]];
      if (segmentsTouch(start, end, previous, current, reach)) return true;
      previous = current;
    }
  }
  return false;
}

function setupEraser() {
  let gesture = null;
  const drawingPointers = new Map();
  const viewer = document.getElementById("viewer");
  window.addEventListener("pointerdown", event => {
    if (!erasing && event.pointerType !== "touch" && event.button === 0 &&
        event.target instanceof Element && event.target.closest("#viewer .page")) {
      const mode = app.pdfViewer.annotationEditorMode;
      if (mode !== AnnotationEditorType.INK && mode !== AnnotationEditorType.HIGHLIGHT) return;
      const pageIndex = Number(event.target.closest("#viewer .page").dataset.pageNumber) - 1;
      const manager = app.pdfViewer._layerProperties.annotationEditorUIManager;
      drawingPointers.set(event.pointerId, {
        mode,
        pageIndex,
        existingEditors: new Set(manager?.getEditors(pageIndex) || [])
      });
    }
  }, true);
  window.addEventListener("pointerup", event => {
    const drawing = drawingPointers.get(event.pointerId);
    if (!drawing) return;
    drawingPointers.delete(event.pointerId);
    setTimeout(() => {
      const manager = app.pdfViewer._layerProperties.annotationEditorUIManager;
      if (!manager || app.pdfViewer.annotationEditorMode !== drawing.mode) return;
      if (drawing.mode === AnnotationEditorType.INK) {
        manager.currentLayer?.endDrawingSession(false);
      }
      for (const editor of manager.getEditors(drawing.pageIndex)) {
        if (!drawing.existingEditors.has(editor)) manager.unselect(editor);
      }
    }, 0);
  }, true);
  window.addEventListener("pointercancel", event => drawingPointers.delete(event.pointerId), true);
  function finishGesture() {
    if (!gesture) return;
    const changed = gesture.changed;
    gesture = null;
    eraserGesture = false;
    if (changed || refreshPending) {
      refreshPending = false;
      refreshList();
    }
  }
  function erase(event, page, from) {
    const pageIndex = Number(page.dataset.pageNumber) - 1;
    const view = app.pdfViewer.getPageView(pageIndex);
    const bounds = page.getBoundingClientRect();
    const point = view.viewport.convertToPdfPoint(event.clientX - bounds.left - page.clientLeft, event.clientY - bounds.top - page.clientTop);
    const start = from || point;
    const manager = app.pdfViewer._layerProperties.annotationEditorUIManager;
    const hits = [];
    for (const editor of manager.getEditors(pageIndex)) {
      if (editor.annotationElementId || editor._initialData?.annotationElementId ||
          !["ink", "highlight"].includes(editor.editorType)) continue;
      if (editorTouched(editor, start, point, 5 / view.viewport.scale)) hits.push(editor);
    }
    if (hits.length) {
      manager.unselectAll();
      hits.forEach(editor => manager.toggleSelected(editor));
      manager.delete();
      pdfDirty = true;
      markSharedFileEdited();
    }
    return { point, changed: hits.length > 0 };
  }
  window.addEventListener("pointerdown", event => {
    if (!erasing || event.pointerType === "touch" || event.button !== 0 || !(event.target instanceof Element)) return;
    const page = event.target.closest("#viewer .page");
    if (!page) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (saving || refreshing || app.pdfViewer.annotationEditorMode !== AnnotationEditorType.NONE) {
      showStatus("Please wait for the current PDF operation to finish before erasing.");
      return;
    }
    try {
      const result = erase(event, page, null);
      gesture = { id: event.pointerId, page, ...result };
      eraserGesture = true;
      page.setPointerCapture(event.pointerId);
    } catch (error) {
      finishGesture();
      showStatus(`Could not erase annotation: ${error.message}`);
      console.error("Could not erase annotation:", error);
    }
  }, true);
  for (const type of ["pointermove", "pointerup", "pointercancel"]) {
    window.addEventListener(type, event => {
      if (!gesture || event.pointerId !== gesture.id) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === "pointercancel" || !erasing) {
        finishGesture();
        return;
      }
      try {
        const result = erase(event, gesture.page, gesture.point);
        gesture.point = result.point;
        gesture.changed ||= result.changed;
        if (type === "pointerup") finishGesture();
      } catch (error) {
        finishGesture();
        showStatus(`Could not erase annotation: ${error.message}`);
        console.error("Could not erase annotation:", error);
      }
    }, true);
  }
  window.addEventListener("blur", () => {
    drawingPointers.clear();
    finishGesture();
  });
  viewer.addEventListener("lostpointercapture", finishGesture, true);
  viewer.addEventListener("click", event => {
    if (!erasing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

function updateDrawingInteraction(mode) {
  const viewer = document.getElementById("viewer");
  const drawing = !addingNote && (mode === AnnotationEditorType.INK || mode === AnnotationEditorType.HIGHLIGHT);
  viewer.classList.toggle("localDrawingOnly", drawing);
  if (drawing) {
    const selection = window.getSelection();
    if (selection?.anchorNode && viewer.contains(selection.anchorNode)) selection.removeAllRanges();
  }
}

function setupToolPopups() {
  const toolModes = [
    ["editorInk", AnnotationEditorType.INK],
    ["editorHighlight", AnnotationEditorType.HIGHLIGHT],
    ["editorFreeText", AnnotationEditorType.FREETEXT],
    ["editorStamp", AnnotationEditorType.STAMP],
    ["editorSignature", AnnotationEditorType.SIGNATURE]
  ];
  const popups = toolModes.map(([id, mode]) => {
    const tool = document.getElementById(id);
    return { button: tool.querySelector(":scope > button"), panel: tool.querySelector(":scope > .editorParamsToolbar"), mode, timer: null };
  });
  let pendingPopup = null;
  let press = null;
  let suppressClick = null;
  let suppressPointerId = null;
  const instructions = document.createElement("span");
  instructions.id = "localToolSettingsInstructions";
  instructions.className = "visuallyHidden";
  instructions.textContent = "Hold for two seconds to open settings, or press Alt and Down Arrow.";
  document.body.append(instructions);
  const close = popup => {
    clearTimeout(popup.timer);
    popup.timer = null;
    if (popup.panel.contains(document.activeElement)) popup.button.focus({ preventScroll: true });
    popup.panel.classList.add("hidden");
    popup.button.setAttribute("aria-expanded", "false");
  };
  const open = popup => {
    popups.forEach(close);
    popup.panel.classList.remove("hidden");
    popup.button.setAttribute("aria-expanded", "true");
    schedule(popup);
  };
  const schedule = popup => {
    clearTimeout(popup.timer);
    popup.timer = null;
    if (!popup.panel.classList.contains("hidden")) {
      popup.timer = setTimeout(() => close(popup), 10000);
    }
  };
  const showSettings = popup => {
    if (popup.button.disabled) return;
    if (app.pdfViewer.annotationEditorMode === popup.mode) {
      pendingPopup = null;
      open(popup);
    } else {
      pendingPopup = popup;
      popup.button.click();
    }
  };
  const cancelPress = () => {
    if (!press) return;
    clearTimeout(press.timer);
    press = null;
  };
  app.eventBus.on("annotationeditormodechanged", ({ mode }) => {
    popups.forEach(close);
    if (pendingPopup?.mode === mode) {
      const popup = pendingPopup;
      pendingPopup = null;
      open(popup);
    }
  });
  for (const popup of popups) {
    new MutationObserver(() => schedule(popup)).observe(popup.panel, { attributes: true, attributeFilter: ["class"] });
    if (popup.mode === AnnotationEditorType.STAMP) {
      popup.button.addEventListener("click", event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (noteDraft) return showStatus("Save or cancel the open sticky note first.");
        if (saving || eraserGesture) return showStatus("Please wait for the current PDF operation to finish.");
        if (erasing) setErasing(false);
        if (addingNote) setAdding(false);
        if (selectingAnnotation) setSelectingAnnotation(false);
        const active = app.pdfViewer.annotationEditorMode === popup.mode;
        pendingPopup = active ? null : popup;
        if (active) close(popup);
        app.pdfViewer.annotationEditorMode = { mode: active ? AnnotationEditorType.NONE : popup.mode };
      }, true);
    } else {
      popup.button.setAttribute("aria-keyshortcuts", "Alt+ArrowDown");
      const description = popup.button.getAttribute("aria-describedby");
      popup.button.setAttribute("aria-describedby", [description, instructions.id].filter(Boolean).join(" "));
      popup.button.addEventListener("pointerdown", event => {
        if (event.button !== 0 || !event.isPrimary || popup.button.disabled) return;
        cancelPress();
        const current = press = { id: event.pointerId, x: event.clientX, y: event.clientY, popup, timer: null };
        current.timer = setTimeout(() => {
          if (press !== current) return;
          suppressClick = popup;
          suppressPointerId = event.pointerId;
          showSettings(popup);
        }, 2000);
      });
      popup.button.addEventListener("click", event => {
        if (suppressClick === popup && event.isTrusted) {
          suppressClick = null;
          suppressPointerId = null;
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        if (pendingPopup !== popup) pendingPopup = null;
        if (popup.button.classList.contains("toggled")) {
          close(popup);
        }
      }, true);
      popup.button.addEventListener("keydown", event => {
        if (event.altKey && event.key === "ArrowDown" && !event.repeat) {
          event.preventDefault();
          event.stopImmediatePropagation();
          showSettings(popup);
        }
      });
      popup.button.addEventListener("contextmenu", event => {
        if (press?.popup === popup) event.preventDefault();
      });
    }
    for (const type of ["pointerdown", "keydown", "input"]) {
      popup.panel.addEventListener(type, () => schedule(popup), true);
    }
    popup.panel.addEventListener("change", event => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
        setTimeout(() => close(popup), 0);
      }
    }, true);
    popup.panel.addEventListener("click", event => {
      if (event.target instanceof Element && event.target.closest("button")) {
        setTimeout(() => close(popup), 0);
      }
    }, true);
    popup.panel.addEventListener("keydown", event => {
      if ((event.key === " " || event.key === "Enter") &&
          event.target instanceof Element && event.target.closest("button[role='option']")) {
        setTimeout(() => close(popup), 0);
      }
    }, true);
    schedule(popup);
  }
  window.addEventListener("pointermove", event => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelPress();
  }, true);
  for (const type of ["pointerup", "pointercancel"]) {
    window.addEventListener(type, event => {
      if (press?.id === event.pointerId) cancelPress();
      if (suppressPointerId === event.pointerId) setTimeout(() => {
        if (suppressPointerId === event.pointerId) {
          suppressClick = null;
          suppressPointerId = null;
        }
      }, 0);
    }, true);
  }
  window.addEventListener("blur", () => {
    cancelPress();
    suppressClick = null;
    suppressPointerId = null;
  });
  window.addEventListener("pointerdown", event => {
    if (event.target instanceof Element && event.target.closest("#viewer .page")) {
      popups.forEach(close);
    }
  }, true);
  document.getElementById("viewerContainer").addEventListener("wheel", () => popups.forEach(close), { passive: true });
  return () => {
    pendingPopup = null;
    popups.forEach(close);
  };
}

function enableFingerPanning() {
  const viewer = document.getElementById("viewer");
  const container = document.getElementById("viewerContainer");
  const fingers = new Map();
  let panPointer = null;
  const isPage = target => target instanceof Element && !!target.closest("#viewer .page");
  window.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch" || !isPage(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (panPointer === null) panPointer = event.pointerId;
    container.setPointerCapture(event.pointerId);
  }, true);
  for (const type of ["pointermove", "pointerup", "pointercancel"]) {
    window.addEventListener(type, event => {
      const previous = fingers.get(event.pointerId);
      if (event.pointerType !== "touch" || !previous) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === "pointermove") {
        if (event.pointerId === panPointer) {
          container.scrollLeft += previous.x - event.clientX;
          container.scrollTop += previous.y - event.clientY;
        }
        previous.x = event.clientX;
        previous.y = event.clientY;
      } else {
        fingers.delete(event.pointerId);
        if (event.pointerId === panPointer) panPointer = fingers.keys().next().value ?? null;
      }
    }, true);
  }
  container.addEventListener("lostpointercapture", event => {
    fingers.delete(event.pointerId);
    if (event.pointerId === panPointer) panPointer = fingers.keys().next().value ?? null;
  });
  window.addEventListener("blur", () => {
    fingers.clear();
    panPointer = null;
  });
  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
    window.addEventListener(type, event => {
      if (!isPage(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, passive: false });
  }
  window.addEventListener("click", event => {
    if (event.pointerType !== "touch" || !(isPage(event.target) || event.target === container || event.target === viewer)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

function positionNoteEditor() {
  if (!noteDraft) return;
  const editor = document.getElementById("localNoteEditor");
  const view = app.pdfViewer.getPageView(noteDraft.note.pageIndex);
  if (!view?.div.isConnected) return;
  const [x, y] = view.viewport.convertToViewportPoint(noteDraft.note.x, noteDraft.note.y);
  const page = view.div.getBoundingClientRect();
  const anchorX = page.left + view.div.clientLeft + x;
  const anchorY = page.top + view.div.clientTop + y;
  const margin = 8;
  const width = editor.offsetWidth;
  const height = editor.offsetHeight;
  const left = anchorX + 20 + width <= window.innerWidth - margin
    ? anchorX + 20 : anchorX - width - 20;
  const bottomToolbarHeight = document.getElementById("localBottomToolbar").getBoundingClientRect().height;
  editor.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - width - margin))}px`;
  editor.style.top = `${Math.max(margin + parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--toolbar-height")), Math.min(anchorY - 16, window.innerHeight - bottomToolbarHeight - height - margin))}px`;
}

function openNoteEditor(note, isNew) {
  if (noteDraft) {
    showStatus("Save or cancel the open sticky note first.");
    document.getElementById("localNoteText").focus();
    return;
  }
  noteDraft = { note, isNew };
  const editor = document.getElementById("localNoteEditor");
  document.getElementById("localNoteTitle").textContent = isNew ? "New sticky note" : "Sticky note";
  document.getElementById("localNoteText").value = note.text;
  document.getElementById("localNoteError").textContent = "";
  editor.hidden = false;
  positionNoteEditor();
  document.getElementById("localNoteText").focus();
}

function closeNoteEditor() {
  const previous = noteDraft;
  noteDraft = null;
  document.getElementById("localNoteEditor").hidden = true;
  if (!previous?.isNew) (previous?.note.marker?.isConnected ? previous.note.marker : document.getElementById("localSticky")).focus();
  else document.getElementById("localSticky").focus();
}

function refId(ref) {
  return ref instanceof PDFRef ? `${ref.objectNumber}R${ref.generationNumber || ""}` : null;
}

async function openExistingNote(element) {
  if (noteDraft || saving) {
    showStatus("Save or cancel the open sticky note first.");
    return;
  }
  const pageIndex = Number(element.closest(".page").dataset.pageNumber) - 1;
  const id = element.dataset.annotationId;
  const key = `${pageIndex}:${id}`;
  let note = existingNotes.get(key);
  if (!note) {
    try {
      const page = await app.pdfDocument.getPage(pageIndex + 1);
      const annotation = (await page.getAnnotations()).find(item => item.id === id);
      if (!annotation || annotation.subtype !== "Text" || annotation.inReplyTo) {
        throw new Error("This annotation is not an editable standalone sticky note.");
      }
      if (annotation.annotationFlags & (0x40 | 0x80 | 0x200)) {
        throw new Error("This sticky note is locked or read-only.");
      }
      if (!/^[1-9]\d*R(?:[1-9]\d*)?$/.test(id)) {
        throw new Error("This sticky note uses an unsupported direct PDF annotation.");
      }
      note = {
        pageIndex, id, key, x: (annotation.rect[0] + annotation.rect[2]) / 2,
        y: (annotation.rect[1] + annotation.rect[3]) / 2,
        text: annotation.contentsObj?.str || "", dirty: false, deleted: false, modified: false
      };
      existingNotes.set(key, note);
    } catch (error) {
      showStatus(`Could not open sticky note: ${error.message}`);
      console.error("Could not open existing sticky note:", error);
      return;
    }
  }
  if (note.deleted) return;
  if (noteDraft || !element.isConnected) return;
  note.marker = element;
  openNoteEditor(note, false);
}

function assertNoNoteReplies(pages, note) {
  for (const page of pages) {
    const annotations = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    for (let i = 0; annotations && i < annotations.size(); i++) {
      const item = annotations.lookup(i);
      if (item instanceof PDFDict && refId(item.get(PDFName.of("IRT"))) === note.id) {
        throw new Error(`Annotation on page ${note.pageIndex + 1} has replies and cannot be deleted.`);
      }
    }
  }
}

function updateDeletedAnnotationElements() {
  const manager = app.pdfViewer._layerProperties.annotationEditorUIManager;
  document.querySelectorAll("#viewer .page [data-annotation-id]").forEach(element => {
    const id = element.dataset.annotationId;
    const pageIndex = Number(element.closest(".page")?.dataset.pageNumber) - 1;
    if (manager?.isDeletedAnnotationElement(id) ||
        deletedAnnotations.has(`${pageIndex}:${id}`)) {
      element.classList.add("localAnnotationDeleted");
    }
  });
  if (manager) {
    for (const page of document.querySelectorAll("#viewer .page")) {
      const pageIndex = Number(page.dataset.pageNumber) - 1;
      for (const editor of manager.getEditors(pageIndex)) {
        if (editor.annotationElementId &&
            manager.isDeletedAnnotationElement(editor.annotationElementId)) {
          editor.show(false);
        }
      }
    }
  }
}

async function deleteSelectedAnnotation() {
  const selected = selectedAnnotation;
  if (!selected || !selectingAnnotation) return;
  const restoreFocus = document.activeElement?.classList.contains("localAnnotationDelete");
  if (saving || refreshing || deletingAnnotation || eraserGesture) {
    showStatus("Please wait for the current PDF operation to finish.");
    return;
  }
  const supportedEditors = ["ink", "highlight", "freetext"];
  const supportedPdfTypes = ["Ink", "Highlight", "FreeText", "Text", "Underline", "StrikeOut", "Squiggly"];
  if (selected.editor && !supportedEditors.includes(selected.editor.editorType)) {
    return showStatus("Only drawings, highlights, text annotations and notes can be deleted here.");
  }
  if (!selected.note && !selected.editor && !supportedPdfTypes.includes(selected.type)) {
    return showStatus("Only drawings, highlights, text annotations and notes can be deleted here.");
  }
  deletingAnnotation = true;
  document.getElementById("localBusy").hidden = false;
  drawAnnotationSelection();
  try {
    if (selected.note) {
      const index = stickyNotes.indexOf(selected.note);
      if (index < 0) throw new Error("The selected sticky note is no longer available.");
      stickyNotes.splice(index, 1);
      stickyDeletionDirty = true;
      markSharedFileEdited();
      drawMarkers();
    } else if (selected.editor) {
      const manager = app.pdfViewer._layerProperties.annotationEditorUIManager;
      if (![...manager.getEditors(selected.pageIndex)].includes(selected.editor)) {
        throw new Error("The selected annotation is no longer available.");
      }
      if (selected.id) {
        const page = await app.pdfDocument.getPage(selected.pageIndex + 1);
        const original = (await page.getAnnotations()).find(annotation => annotation.id === selected.id);
        if (!original || !supportedPdfTypes.includes(original.subtype)) {
          throw new Error("Only drawings, highlights, text annotations and notes can be deleted here.");
        }
        if (original.annotationFlags & (0x40 | 0x80 | 0x200)) throw new Error("This annotation is locked or read-only.");
        if (original.inReplyTo) throw new Error("Deleting a reply is not supported.");
        const bytes = await annotatedBytes();
        const pdf = await PDFDocument.load(bytes, { parseSpeed: Infinity });
        assertNoNoteReplies(pdf.getPages(), selected);
      }
      const editable = selected.id
        ? selected.editor.parent?.getEditableAnnotation(selected.id)
        : null;
      manager.unselectAll();
      manager.toggleSelected(selected.editor);
      manager.delete();
      editable?.hide();
      selected.editor.show(false);
      if (selected.id) {
        app.pdfViewer.getPageView(selected.pageIndex)?.div
          .querySelectorAll(`[data-annotation-id="${CSS.escape(selected.id)}"]`).forEach(element => {
          element.classList.add("localAnnotationDeleted");
        });
      }
      updateDeletedAnnotationElements();
      requestAnimationFrame(updateDeletedAnnotationElements);
      pdfDirty = true;
      markSharedFileEdited();
    } else if (selected.id) {
      if (!/^[1-9]\d*R(?:[1-9]\d*)?$/.test(selected.id)) {
        throw new Error("This annotation uses an unsupported direct PDF object.");
      }
      const page = await app.pdfDocument.getPage(selected.pageIndex + 1);
      const original = (await page.getAnnotations()).find(annotation => annotation.id === selected.id);
      if (!original || !supportedPdfTypes.includes(original.subtype)) {
        throw new Error("Only drawings, highlights, text annotations and notes can be deleted here.");
      }
      if (original.annotationFlags & (0x40 | 0x80 | 0x200)) throw new Error("This annotation is locked or read-only.");
      if (original.inReplyTo) throw new Error("Deleting a reply is not supported.");
      const bytes = await annotatedBytes();
      const pdf = await PDFDocument.load(bytes, { parseSpeed: Infinity });
      const pages = pdf.getPages();
      assertNoNoteReplies(pages, selected);
      const annotations = pages[selected.pageIndex].node.lookupMaybe(PDFName.of("Annots"), PDFArray);
      let found = false;
      for (let i = 0; annotations && i < annotations.size(); i++) {
        if (refId(annotations.get(i)) === selected.id) {
          found = true;
          break;
        }
      }
      if (!found) throw new Error("The selected annotation could not be found in the PDF.");
      deletedAnnotations.set(`${selected.pageIndex}:${selected.id}`, { pageIndex: selected.pageIndex, id: selected.id });
      stickyDeletionDirty = true;
      markSharedFileEdited();
      updateDeletedAnnotationElements();
    } else {
      throw new Error("The selected annotation cannot be deleted.");
    }
    selectedAnnotation = null;
    selectionRequest++;
    showStatus("");
  } catch (error) {
    showStatus(`Could not delete annotation: ${error.message}`);
    console.error("Could not delete annotation:", error);
  } finally {
    deletingAnnotation = false;
    document.getElementById("localBusy").hidden = true;
    drawAnnotationSelection();
    if (restoreFocus) {
      (document.querySelector(".localAnnotationDelete") || document.getElementById("localSelectAnnotation")).focus({ preventScroll: true });
    }
    refreshList();
  }
}

function updateExistingNoteElements() {
  for (const note of existingNotes.values()) {
    const view = app.pdfViewer.getPageView(note.pageIndex);
    const element = view?.div.querySelector(`.textAnnotation[data-annotation-id="${CSS.escape(note.id)}"]`);
    if (!element) continue;
    element.classList.toggle("localNoteDeleted", note.deleted);
    if (note.modified && !note.deleted) element.title = note.text;
    note.marker = element;
  }
}

function drawMarkers() {
  document.querySelectorAll(".localNoteMarker").forEach((marker) => marker.remove());
  for (const note of stickyNotes) {
    const view = app.pdfViewer.getPageView(note.pageIndex);
    if (!view?.viewport || !view.div.isConnected) continue;
    const [x, y] = view.viewport.convertToViewportPoint(note.x, note.y);
    const button = document.createElement("button");
    button.className = "localNoteMarker";
    button.type = "button";
    button.title = note.text;
    button.setAttribute("aria-label", `Sticky note: ${note.text}`);
    button.style.left = `${x}px`;
    button.style.top = `${y}px`;
    note.marker = button;
    button.addEventListener("click", () => openNoteEditor(note, false));
    view.div.append(button);
  }
  updateExistingNoteElements();
  positionNoteEditor();
}

async function annotatedBytes() {
  const pdf = app.pdfDocument;
  if (!pdf) throw new Error("No PDF is loaded.");
  app.pdfViewer._layerProperties.annotationEditorUIManager?.commitOrRemove();
  const data = await (pdf.annotationStorage.size ? pdf.saveDocument() : pdf.getData());
  const changedNotes = [...existingNotes.values()].filter(note => note.modified || note.deleted);
  if (!stickyNotes.length && !changedNotes.length && !deletedAnnotations.size) return data;
  const output = await PDFDocument.load(data, { parseSpeed: Infinity });
  const pages = output.getPages();
  for (const note of changedNotes) {
    const annotations = pages[note.pageIndex].node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    let index = -1;
    for (let i = 0; annotations && i < annotations.size(); i++) {
      if (refId(annotations.get(i)) === note.id) {
        index = i;
        break;
      }
    }
    if (index < 0) throw new Error(`Could not find sticky note ${note.id} on page ${note.pageIndex + 1}.`);
    const annotation = annotations.lookup(index, PDFDict);
    if (note.deleted) {
      assertNoNoteReplies(pages, note);
      const popup = annotation.get(PDFName.of("Popup"));
      for (let i = annotations.size() - 1; i >= 0; i--) {
        const item = annotations.get(i);
        if (refId(item) === note.id || (popup && (item === popup || (refId(popup) && refId(item) === refId(popup))))) annotations.remove(i);
      }
    } else {
      annotation.set(PDFName.of("Contents"), PDFHexString.fromText(note.text));
      annotation.delete(PDFName.of("RC"));
    }
  }
  for (const deleted of deletedAnnotations.values()) {
    const annotations = pages[deleted.pageIndex].node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    let index = -1;
    for (let i = 0; annotations && i < annotations.size(); i++) {
      if (refId(annotations.get(i)) === deleted.id) {
        index = i;
        break;
      }
    }
    if (index < 0) throw new Error(`Could not find annotation ${deleted.id} on page ${deleted.pageIndex + 1}.`);
    assertNoNoteReplies(pages, deleted);
    const annotation = annotations.lookup(index, PDFDict);
    const popup = annotation.get(PDFName.of("Popup"));
    for (let i = annotations.size() - 1; i >= 0; i--) {
      const item = annotations.get(i);
      if (refId(item) === deleted.id || (popup && (item === popup || (refId(popup) && refId(item) === refId(popup))))) annotations.remove(i);
    }
  }
  for (const note of stickyNotes) {
    const annotation = output.context.obj({
      Type: "Annot",
      Subtype: "Text",
      Rect: [note.x - 10, note.y - 10, note.x + 10, note.y + 10],
      Contents: PDFHexString.fromText(note.text),
      Name: "Note",
      C: [1, 0.85, 0],
      F: 4
    });
    pages[note.pageIndex].node.addAnnot(output.context.register(annotation));
  }
  return output.save({ objectsPerTick: Infinity });
}

async function refreshList() {
  if (!app.pdfDocument) return;
  if (refreshing || saving || eraserGesture || deletingAnnotation) {
    refreshPending = true;
    return;
  }
  refreshing = true;
  const list = document.getElementById("localListItems");
  const listStatus = document.getElementById("localListStatus");
  listStatus.textContent = "Reading annotations...";
  try {
    const bytes = await annotatedBytes();
    const pdf = await PDFDocument.load(bytes, { parseSpeed: Infinity });
    const entries = [];
    const pageCounts = new Map();
    const pageAnnotationPositions = new Map();
    let total = 0;
    pdf.getPages().forEach((page, pageIndex) => {
      const annotations = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
      const counts = new Map();
      for (let i = 0; annotations && i < annotations.size(); i++) {
        const annotation = annotations.lookup(i);
        if (!(annotation instanceof PDFDict)) continue;
        const subtype = annotation.lookupMaybe(PDFName.of("Subtype"), PDFName)?.decodeText() || "Unknown";
        if (subtype === "Popup" || subtype === "Widget" || subtype === "Link") continue;
        counts.set(subtype, (counts.get(subtype) || 0) + 1);
        const rect = annotation.lookupMaybe(PDFName.of("Rect"), PDFArray);
        if (rect?.size() >= 4) {
          const bottom = rect.lookup(1).asNumber();
          const top = rect.lookup(3).asNumber();
          if (!pageAnnotationPositions.has(pageIndex + 1)) {
            pageAnnotationPositions.set(pageIndex + 1, []);
          }
          pageAnnotationPositions.get(pageIndex + 1).push((bottom + top) / 2);
        }
        total++;
      }
      if (counts.size) {
        entries.push({ page: pageIndex + 1, counts });
        pageCounts.set(pageIndex + 1, [...counts.values()].reduce((sum, count) => sum + count, 0));
      }
    });
    annotationCounts = pageCounts;
    annotationPositions = pageAnnotationPositions;
    updateThumbnailBadges();
    updateOutlineBadges();
    list.replaceChildren();
    for (const entry of entries) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      const counts = [...entry.counts].sort(([a], [b]) => a.localeCompare(b))
        .map(([type, count]) => `${type}: ${count}`).join(", ");
      button.textContent = `Page ${entry.page} \u2014 ${counts || "No annotations"}`;
      button.addEventListener("click", () => {
        app.pdfViewer.scrollPageIntoView({ pageNumber: entry.page });
      });
      item.append(button);
      list.append(item);
    }
    listStatus.textContent = entries.length
      ? `${total} annotation(s) across ${entries.length} page(s). Select a page to navigate.`
      : "No annotations found.";
  } catch (error) {
    listStatus.textContent = `Could not read annotations: ${error.message}`;
    showStatus(`Could not update annotation counts: ${error.message}`);
    console.error("Could not read annotations:", error);
  } finally {
    refreshing = false;
    if (refreshPending) {
      refreshPending = false;
      refreshList();
    }
  }
}

function scheduleAnnotationRefresh() {
  clearTimeout(annotationRefreshTimer);
  annotationRefreshTimer = setTimeout(refreshList, 150);
}

function updateThumbnailBadges() {
  for (const thumbnail of document.querySelectorAll("#thumbnailsView .thumbnail")) {
    const container = thumbnail.querySelector(".thumbnailImageContainer");
    if (!container) continue;
    const page = Number(thumbnail.getAttribute("page-number"));
    const count = annotationCounts.get(page) || 0;
    let badge = container.querySelector(".localAnnotationCount");
    if (!count) {
      badge?.remove();
      continue;
    }
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "localAnnotationCount";
      badge.setAttribute("role", "img");
      container.append(badge);
    }
    badge.textContent = String(count);
    badge.setAttribute("aria-label", `${count} annotation${count === 1 ? "" : "s"}`);
    badge.title = `${count} annotation${count === 1 ? "" : "s"}`;
  }
}

async function resolveOutlineDestination(pdf, item) {
  let destination = item.dest;
  if (typeof destination === "string") destination = await pdf.getDestination(destination);
  if (!Array.isArray(destination) || !destination[0]) return null;
  try {
    const page = await pdf.getPageIndex(destination[0]) + 1;
    const view = destination[1]?.name;
    let y = null;
    if (view === "XYZ") {
      y = Number.isFinite(destination[3]) ? destination[3] : null;
    } else if (view === "FitH" || view === "FitBH") {
      y = Number.isFinite(destination[2]) ? destination[2] : null;
    }
    return { page, y };
  } catch {
    return null;
  }
}

async function updateOutlineBadges() {
  const request = ++outlineBadgeRequest;
  const pdf = app.pdfDocument;
  const outlineView = document.getElementById("outlinesView");
  outlineView.querySelectorAll(".localOutlineAnnotationCount").forEach(badge => badge.remove());
  if (!pdf || !annotationCounts.size) return;
  try {
    const outline = await pdf.getOutline();
    if (request !== outlineBadgeRequest || pdf !== app.pdfDocument || !outline?.length) return;
    const entries = [];
    const entryByItem = new WeakMap();
    const queue = [{ container: outlineView, items: outline, level: 0 }];
    while (queue.length) {
      const { container, items, level } = queue.shift();
      if (!container) continue;
      const treeItems = [...container.children].filter(element =>
        element.classList?.contains("treeItem"));
      items.forEach((item, index) => {
        const element = treeItems[index];
        if (!element) return;
        const entry = {
          item,
          anchor: element.querySelector(":scope > a"),
          level,
          page: null
        };
        entries.push(entry);
        entryByItem.set(item, entry);
        if (item.items?.length) {
          queue.push({
            container: element.querySelector(":scope > .treeItems"),
            items: item.items,
            level: level + 1
          });
        }
      });
    }
    await Promise.all(entries.map(async entry => {
      const destination = await resolveOutlineDestination(pdf, entry.item);
      entry.page = destination?.page || null;
      entry.y = destination?.y ?? null;
    }));
    if (request !== outlineBadgeRequest || pdf !== app.pdfDocument) return;

    const orderedEntries = [];
    const collectEntries = items => {
      for (const item of items) {
        const entry = entryByItem.get(item);
        if (entry) orderedEntries.push(entry);
        if (item.items?.length) collectEntries(item.items);
      }
    };
    collectEntries(outline);

    for (let index = 0; index < orderedEntries.length; index++) {
      const entry = orderedEntries[index];
      if (!entry.anchor || !entry.page) continue;
      let endPage = pdf.numPages;
      let endY = null;
      for (let next = index + 1; next < orderedEntries.length; next++) {
        const nextEntry = orderedEntries[next];
        if (nextEntry.level <= entry.level && nextEntry.page >= entry.page) {
          if (nextEntry.page === entry.page) {
            endPage = entry.page;
            endY = nextEntry.y;
          } else if (nextEntry.y != null) {
            endPage = nextEntry.page;
            endY = nextEntry.y;
          } else {
            endPage = nextEntry.page - 1;
          }
          break;
        }
      }
      let count = 0;
      for (let page = entry.page; page <= endPage; page++) {
        const positions = annotationPositions.get(page) || [];
        let matching = positions;
        if (page === entry.page && entry.y != null) {
          matching = matching.filter(y => y <= entry.y + 1);
        }
        if (page === endPage && endY != null) {
          matching = matching.filter(y => y > endY + 1);
        }
        count += matching.length;
      }
      if (!count) continue;
      const badge = document.createElement("span");
      badge.className = "localOutlineAnnotationCount";
      badge.textContent = String(count);
      badge.title = `${count} annotation${count === 1 ? "" : "s"} in this section`;
      badge.setAttribute("aria-label", badge.title);
      entry.anchor.append(badge);
    }
  } catch (error) {
    if (request === outlineBadgeRequest) {
      console.error("Could not update outline annotation badges:", error);
    }
  }
}

async function save() {
  if (noteDraft) {
    showStatus("Save or cancel the open sticky note before saving the PDF.");
    document.getElementById("localNoteText").focus();
    return false;
  }
  if (saving || refreshing || eraserGesture || deletingAnnotation) {
    showStatus("Please wait for the current PDF operation to finish.");
    return false;
  }
  if (!app.pdfDocument) {
    showStatus("Open a local PDF first.");
    return false;
  }
  if (!savedFileHandle && !window.showSaveFilePicker) {
    showStatus("This browser does not support the save-location picker.");
    return false;
  }
  saving = true;
  document.getElementById("outerContainer").inert = true;
  try {
    const handle = savedFileHandle || await window.showSaveFilePicker({
        suggestedName: originalName,
        types: [{ description: "PDF document", accept: { "application/pdf": [".pdf"] } }]
      });
    if (savedFileHandle && await handle.requestPermission({ mode: "readwrite" }) !== "granted") {
      throw new Error("Write permission for the saved file was not granted.");
    }
    document.getElementById("localBusy").hidden = false;
    showStatus("");
    const bytes = await annotatedBytes();
    const writable = await handle.createWritable();
    try {
      await writable.write(bytes);
      await writable.close();
    } catch (error) {
      await writable.abort().catch((abortError) => console.error("Could not abort the failed write:", abortError));
      throw error;
    }
    savedFileHandle = handle;
    stickyNotes.forEach((note) => { note.dirty = false; });
    existingNotes.forEach((note) => { note.dirty = false; });
    stickyDeletionDirty = false;
    app.pdfDocument.annotationStorage.resetModified();
    pdfDirty = false;
    showStatus("");
    return true;
  } catch (error) {
    if (error.name === "AbortError") {
      showStatus("");
    } else {
      showStatus(`Could not save PDF: ${error.message}`);
      console.error("Could not save PDF:", error);
    }
    return false;
  } finally {
    saving = false;
    document.getElementById("outerContainer").inert = false;
    document.getElementById("localBusy").hidden = true;
    if (refreshPending) {
      refreshPending = false;
      refreshList();
    }
  }
}

async function initialize() {
  options.set("defaultZoomValue", "page-fit");
  // PDF.js also registers a close warning, even after its edits have been saved.
  const hasViewerChanges = app._hasChanges;
  app._hasChanges = function () {
    return !closingDocument && hasViewerChanges.call(this);
  };
  // Keep PDF.js undo commands available without its temporary undo notification.
  app.editorUndoBar.show = () => {};
  const setDefaultInkColor = ({ source, error }) => {
    if (error) return;
    app.eventBus.off("annotationeditorlayerrendered", setDefaultInkColor);
    app.eventBus.dispatch("switchannotationeditorparams", {
      source,
      type: AnnotationEditorParamsType.INK_COLOR,
      value: "#0000ff"
    });
    app.eventBus.dispatch("annotationeditorparamschanged", {
      source,
      details: [[AnnotationEditorParamsType.INK_COLOR, "#0000ff"]]
    });
  };
  app.eventBus.on("annotationeditorlayerrendered", setDefaultInkColor);
  const closeToolPopups = setupToolPopups();
  enableFingerPanning();
  setupAnnotationSelection();
  setupEraser();
  const undoButton = document.getElementById("localUndo");
  const redoButton = document.getElementById("localRedo");
  app.eventBus.on("editingstateschanged", ({ source, details }) => {
    if (source !== app.pdfViewer._layerProperties.annotationEditorUIManager) return;
    undoButton.disabled = !details.hasSomethingToUndo;
    redoButton.disabled = !details.hasSomethingToRedo;
  });
  for (const [button, action] of [[undoButton, "undo"], [redoButton, "redo"]]) {
    button.addEventListener("click", () => {
      if (noteDraft) return showStatus("Save or cancel the open sticky note first.");
      if (saving || refreshing || deletingAnnotation || eraserGesture) {
        return showStatus("Please wait for the current PDF operation to finish.");
      }
      const manager = app.pdfViewer._layerProperties.annotationEditorUIManager;
      if (!manager) return showStatus("Open a local PDF first.");
      manager[action]();
      pdfDirty = true;
      markSharedFileEdited();
      selectedAnnotation = null;
      selectionRequest++;
      drawAnnotationSelection();
      refreshList();
    });
  }
  const status = document.createElement("div");
  status.id = "localStatus";
  status.setAttribute("role", "status");
  document.body.append(status);
  setupFullscreenButton();
  const busy = document.createElement("div");
  busy.id = "localBusy";
  busy.hidden = true;
  busy.setAttribute("aria-label", "Saving PDF");
  document.body.append(busy);
  window.addEventListener("keydown", (event) => {
    if (!saving) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  const noteEditor = document.createElement("section");
  noteEditor.id = "localNoteEditor";
  noteEditor.hidden = true;
  noteEditor.setAttribute("role", "dialog");
  noteEditor.setAttribute("aria-labelledby", "localNoteTitle");
  noteEditor.innerHTML = '<h2 id="localNoteTitle">Sticky note</h2><label for="localNoteText">Note text</label><textarea id="localNoteText" rows="5" aria-describedby="localNoteError"></textarea><p id="localNoteError" role="alert"></p><div class="localNoteActions"><button id="localNoteDelete" type="button">Delete</button><button id="localNoteCancel" type="button">Cancel</button><button id="localNoteSave" type="button">Save note</button></div>';
  document.body.append(noteEditor);
  const closeDialog = document.createElement("dialog");
  closeDialog.id = "localCloseDialog";
  closeDialog.setAttribute("aria-labelledby", "localCloseTitle");
  closeDialog.innerHTML = '<h2 id="localCloseTitle">Save changes?</h2><p>Save your changes before closing this document?</p><div id="localCloseActions"><button id="localCloseCancel" type="button">Cancel</button><button id="localCloseDiscard" type="button">Discard</button><button id="localCloseSave" type="button">Save</button></div>';
  document.body.append(closeDialog);
  document.getElementById("localClose").addEventListener("click", () => {
    if (saving || refreshing || deletingAnnotation || eraserGesture) {
      showStatus("Please wait for the current PDF operation to finish.");
    } else if (hasUnsavedChanges()) {
      closeDialog.showModal();
      document.getElementById("localCloseCancel").focus();
    } else {
      closeDocument();
    }
  });
  document.getElementById("localCloseCancel").addEventListener("click", () => closeDialog.close());
  document.getElementById("localCloseDiscard").addEventListener("click", () => {
    closeDialog.close();
    closeDocument();
  });
  document.getElementById("localCloseSave").addEventListener("click", async () => {
    closeDialog.close();
    if (await save() && !hasUnsavedChanges()) await closeDocument();
  });
  document.getElementById("localNoteCancel").addEventListener("click", closeNoteEditor);
  document.getElementById("localNoteDelete").addEventListener("click", async () => {
    if (!noteDraft) return;
    const draft = noteDraft;
    const { note, isNew } = noteDraft;
    if (!isNew) {
      if (note.key) {
        const button = document.getElementById("localNoteDelete");
        button.disabled = true;
        try {
          const pdf = app.pdfDocument;
          const bytes = await (pdf.annotationStorage.size ? pdf.saveDocument() : pdf.getData());
          const output = await PDFDocument.load(bytes, { parseSpeed: Infinity });
          assertNoNoteReplies(output.getPages(), note);
        } catch (error) {
          if (noteDraft === draft) document.getElementById("localNoteError").textContent = `Could not delete sticky note: ${error.message}`;
          console.error("Could not delete existing sticky note:", error);
          return;
        } finally {
          button.disabled = false;
        }
        if (noteDraft !== draft) return;
        note.deleted = true;
      } else {
        const index = stickyNotes.indexOf(note);
        if (index === -1) {
          document.getElementById("localNoteError").textContent = "Could not find the sticky note to delete.";
          return;
        }
        stickyNotes.splice(index, 1);
      }
      stickyDeletionDirty = true;
      markSharedFileEdited();
    }
    closeNoteEditor();
    document.getElementById("localSticky").focus();
    if (!isNew) {
      drawMarkers();
      refreshList();
      showStatus("");
    }
  });
  document.getElementById("localNoteSave").addEventListener("click", () => {
    if (!noteDraft) return;
    const text = document.getElementById("localNoteText").value;
    if (!text.trim()) {
      document.getElementById("localNoteError").textContent = "Enter note text before saving.";
      document.getElementById("localNoteText").focus();
      return;
    }
    const { note, isNew } = noteDraft;
    if (isNew || note.text !== text) {
      note.text = text;
      note.dirty = true;
      markSharedFileEdited();
      if (note.key) note.modified = true;
      if (isNew) stickyNotes.push(note);
      drawMarkers();
      refreshList();
    }
    closeNoteEditor();
  });
  noteEditor.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeNoteEditor();
    } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      document.getElementById("localNoteSave").click();
    }
    event.stopPropagation();
  });

  function activateTextSelection() {
    closeToolPopups();
    if (addingNote) setAdding(false);
    if (erasing) setErasing(false);
    if (selectingAnnotation) setSelectingAnnotation(false);
    if (app.pdfViewer.annotationEditorMode !== AnnotationEditorType.NONE) {
      app.pdfViewer.annotationEditorMode = { mode: AnnotationEditorType.NONE };
    }
    updateDrawingInteraction(app.pdfViewer.annotationEditorMode);
  }

  document.getElementById("localSticky").addEventListener("click", () => {
    if (!app.pdfDocument) return showStatus("Open a local PDF first.");
    if (noteDraft) {
      showStatus("Save or cancel the open sticky note first.");
      return;
    }
    setAdding(!addingNote);
  });
  document.getElementById("localEraser").addEventListener("click", () => {
    if (!app.pdfDocument) return showStatus("Open a local PDF first.");
    if (noteDraft) return showStatus("Save or cancel the open sticky note first.");
    if (saving || eraserGesture) return showStatus("Please wait for the current PDF operation to finish.");
    setErasing(!erasing);
  });
  document.getElementById("localSelectAnnotation").addEventListener("click", () => {
    if (!app.pdfDocument) return showStatus("Open a local PDF first.");
    if (noteDraft) return showStatus("Save or cancel the open sticky note first.");
    if (saving || eraserGesture) return showStatus("Please wait for the current PDF operation to finish.");
    closeToolPopups();
    setSelectingAnnotation(!selectingAnnotation);
  });
  for (const id of ["editorInkButton", "editorHighlightButton", "editorFreeTextButton", "editorStampButton", "editorSignatureButton", "editorCommentButton"]) {
    document.getElementById(id)?.addEventListener("click", () => {
      if (erasing) setErasing(false);
      if (addingNote) setAdding(false);
      if (selectingAnnotation) setSelectingAnnotation(false);
    }, true);
  }
  document.getElementById("localRefresh").addEventListener("click", refreshList);
  app.eventBus.on("annotationeditormodechanged", ({ mode }) => {
    if (erasing && mode !== AnnotationEditorType.NONE) setErasing(false);
    if (addingNote && mode !== AnnotationEditorType.NONE) setAdding(false);
    if (selectingAnnotation && mode !== AnnotationEditorType.NONE) setSelectingAnnotation(false);
    updateDrawingInteraction(mode);
    requestAnimationFrame(updateDeletedAnnotationElements);
  });
  app.eventBus.on("sidebarviewchanged", ({ view }) => {
    if (view === constants.SidebarView.ANNOTATIONS && app.pdfDocument) refreshList();
  });
  document.getElementById("viewsManagerToggleButton").addEventListener("click", () => {
    if (app.pdfDocument) refreshList();
  });
  document.addEventListener("keydown", (event) => {
    if (saving) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o") {
      event.preventDefault();
      event.stopImmediatePropagation();
      showStatus("Open another local PDF in a new Chrome tab.");
      return;
    }
    if (event.key === "Escape" && app.pdfDocument && !noteDraft && !document.querySelector("dialog[open]")) {
      const mode = app.pdfViewer.annotationEditorMode;
      if (addingNote || erasing || selectingAnnotation ||
          (mode !== AnnotationEditorType.NONE && mode !== AnnotationEditorType.DISABLE)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        activateTextSelection();
        return;
      }
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      event.stopImmediatePropagation();
      save();
    }
  }, true);
  for (const type of ["dragover", "drop"]) {
    document.addEventListener(type, (event) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === "drop" && !window.electronEditor?.isDesktop) {
        showStatus("Open another local PDF in a new Chrome tab.");
      }
    }, true);
  }
  for (const id of ["downloadButton", "secondaryDownload"]) {
    document.getElementById(id).addEventListener("click", (event) => {
      event.stopImmediatePropagation();
      save();
    }, true);
  }
  document.getElementById("viewer").addEventListener("click", (event) => {
    if (!addingNote) {
      const existing = event.target.closest(".textAnnotation[data-annotation-id]");
      if (existing) {
        event.preventDefault();
        event.stopImmediatePropagation();
        openExistingNote(existing);
      }
      return;
    }
    const page = event.target.closest(".page");
    if (!page) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const index = Number(page.dataset.pageNumber) - 1;
    const view = app.pdfViewer.getPageView(index);
    const rect = page.getBoundingClientRect();
    const [x, y] = view.viewport.convertToPdfPoint(event.clientX - rect.left - page.clientLeft, event.clientY - rect.top - page.clientTop);
    setAdding(false);
    openNoteEditor({ pageIndex: index, x, y, text: "", dirty: false }, true);
  }, true);
  document.getElementById("viewer").addEventListener("keydown", (event) => {
    if (addingNote || (event.key !== "Enter" && event.key !== " ")) return;
    const existing = event.target.closest(".textAnnotation[data-annotation-id]");
    if (!existing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    openExistingNote(existing);
  }, true);
  document.getElementById("viewerContainer").addEventListener("scroll", positionNoteEditor);
  window.addEventListener("resize", positionNoteEditor);
  app.eventBus.on("pagerendered", drawMarkers);
  app.eventBus.on("pagerendered", drawAnnotationSelection);
  app.eventBus.on("annotationlayerrendered", updateExistingNoteElements);
  app.eventBus.on("annotationlayerrendered", updateDeletedAnnotationElements);
  app.eventBus.on("editorsrendered", updateDeletedAnnotationElements);
  app.eventBus.on("outlineloaded", updateOutlineBadges);
  app.eventBus.on("pagesloaded", updateThumbnailBadges);
  let deletedAnnotationFrame = 0;
  new MutationObserver(() => {
    if (deletedAnnotationFrame) return;
    deletedAnnotationFrame = requestAnimationFrame(() => {
      deletedAnnotationFrame = 0;
      updateDeletedAnnotationElements();
    });
  }).observe(document.getElementById("viewer"), {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "style"]
  });
  app.eventBus.on("scalechanging", () => requestAnimationFrame(drawMarkers));
  app.eventBus.on("rotationchanging", () => requestAnimationFrame(drawMarkers));
  app.eventBus.on("scalechanging", () => requestAnimationFrame(drawAnnotationSelection));
  app.eventBus.on("rotationchanging", () => requestAnimationFrame(drawAnnotationSelection));

  localFile = new URL(location.href).searchParams.get("localFile") || "";
  if (!isLocalPdf(localFile)) {
    showStatus("Open a local PDF in Chrome after enabling file URL access for this extension.");
    return;
  }
  try {
    originalName = new URL(location.href).searchParams.get("fileName") ||
      decodeURIComponent(new URL(localFile).pathname.split("/").pop());
    showStatus("");
    const response = await fetch(localFile);
    if (!response.ok) throw new Error(`Could not read file (status ${response.status}).`);
    const data = new Uint8Array(await response.arrayBuffer());
    app.eventBus.on("documentinit", () => {
      const storage = app.pdfDocument.annotationStorage;
      const onSetModified = storage.onSetModified;
      storage.onSetModified = () => {
        pdfDirty = true;
        markSharedFileEdited();
        scheduleAnnotationRefresh();
        onSetModified?.();
      };
    }, { once: true });
    await app.open({ data, originalUrl: originalName });
    document.title = originalName;
    showStatus(new URL(location.href).searchParams.has("windowError")
      ? "Could not open the PDF in a separate maximized window."
      : "");
    refreshList();
  } catch (error) {
    showStatus(`Could not open the local PDF: ${error.message}. Check that “Allow access to file URLs” is enabled in the extension details.`);
    console.error("Could not open the local PDF:", error);
  }
}

app.initializedPromise.then(initialize).catch((error) => {
  console.error("Could not initialize the local PDF editor:", error);
  alert(`Could not initialize the PDF editor: ${error.message}`);
});
