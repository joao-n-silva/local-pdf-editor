chrome.webNavigation.onBeforeNavigate.addListener(async ({ tabId, frameId, url }) => {
  if (frameId !== 0) return;
  const parsed = new URL(url);
  if (parsed.protocol !== "file:" || !parsed.pathname.toLowerCase().endsWith(".pdf")) return;
  const target = new URL(chrome.runtime.getURL("pdfjs/web/viewer.html"));
  target.searchParams.set("localFile", url);
  try {
    await chrome.tabs.update(tabId, { url: target.href });
  } catch (error) {
    console.error("Could not open the local PDF in the viewer:", error);
    return;
  }
  try {
    await chrome.windows.create({ tabId, type: "popup", state: "maximized" });
  } catch (error) {
    console.error("Could not open the PDF in a maximized window:", error);
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.url === target.href || tab.pendingUrl === target.href) {
        target.searchParams.set("windowError", "1");
        await chrome.tabs.update(tabId, { url: target.href });
      }
    } catch (notificationError) {
      console.error("Could not notify the PDF viewer about the window error:", notificationError);
    }
  }
}, { url: [{ schemes: ["file"] }] });
