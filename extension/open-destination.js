const token = new URL(location.href).searchParams.get("request");
const error = document.getElementById("error");
const fileName = document.getElementById("fileName");
const buttons = [...document.querySelectorAll("[data-destination]")];

function setBusy(value) {
  buttons.forEach(button => { button.disabled = value; });
  document.getElementById("cancel").disabled = value;
}

async function sendMessage(message) {
  const response = await chrome.runtime.sendMessage({ ...message, token });
  if (!response || response.error) {
    throw new Error(response?.error || "The PDF viewer did not respond.");
  }
  return response;
}

for (const button of buttons) {
  button.addEventListener("click", async () => {
    setBusy(true);
    error.textContent = "";
    try {
      await sendMessage({
        type: "open-pdf",
        destination: button.dataset.destination
      });
      window.close();
    } catch (exception) {
      error.textContent = exception.message;
      setBusy(false);
    }
  });
}

document.getElementById("cancel").addEventListener("click", async () => {
  try {
    await sendMessage({ type: "cancel-pdf-open" });
  } catch (exception) {
    console.error("Could not cancel the PDF open request:", exception);
  }
  window.close();
});

(async () => {
  if (!token) {
    error.textContent = "This PDF open request is invalid.";
    setBusy(true);
    return;
  }
  try {
    const { fileUrl } = await sendMessage({ type: "get-pdf-open-request" });
    fileName.textContent = decodeURIComponent(new URL(fileUrl).pathname.split("/").pop()) || "PDF document";
  } catch (exception) {
    error.textContent = exception.message;
    setBusy(true);
  }
})();
