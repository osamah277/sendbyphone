import Peer from "peerjs";
import QRCode from "qrcode";
import "./style.css";

const elements = {
  stepLabel: document.querySelector("#step-label"),
  cardTitle: document.querySelector("#card-title"),
  status: document.querySelector("#connection-status"),
  statusText: document.querySelector("#status-text"),
  setup: document.querySelector("#setup-content"),
  qrPanel: document.querySelector("#qr-panel"),
  qrCode: document.querySelector("#qr-code"),
  roomCode: document.querySelector("#room-code"),
  setupHint: document.querySelector("#setup-hint"),
  copyCode: document.querySelector("#copy-code"),
  chat: document.querySelector("#chat-content"),
  chatPeerName: document.querySelector("#chat-peer-name"),
  chatMessages: document.querySelector("#chat-messages"),
  chatEmpty: document.querySelector("#chat-empty"),
  chatForm: document.querySelector("#chat-form"),
  messageInput: document.querySelector("#message-input"),
  sendButton: document.querySelector("#send-button"),
  fileInput: document.querySelector("#file-input"),
  join: document.querySelector("#join-content"),
  joinMessage: document.querySelector("#join-message"),
  manualJoin: document.querySelector("#manual-join"),
  roomInput: document.querySelector("#room-input"),
  joinButton: document.querySelector("#join-button"),
  error: document.querySelector("#error-content"),
  errorTitle: document.querySelector("#error-title"),
  errorMessage: document.querySelector("#error-message"),
  retryButton: document.querySelector("#retry-button"),
};

const panels = ["setup", "chat", "join", "error"];
const requestedRoom = new URLSearchParams(window.location.search).get("join");
const objectUrls = new Set();
let peer;
let connection;
let ownDevice;

function showPanel(panel) {
  for (const name of panels) elements[name].hidden = name !== panel;
}

function setStatus(status, text) {
  elements.status.className = `connection-status ${status}`;
  elements.statusText.textContent = text;
}

function setConnected(isHost) {
  ownDevice = isHost ? "This computer" : "This phone";
  showPanel("chat");
  elements.cardTitle.textContent = "Your private chat";
  elements.stepLabel.textContent = "CONNECTED DEVICE";
  elements.chatPeerName.textContent = isHost ? "Your phone" : "Your computer";
  setStatus("online", "Connected");
}

function showError(title, message) {
  showPanel("error");
  elements.errorTitle.textContent = title;
  elements.errorMessage.textContent = message;
  elements.cardTitle.textContent = "Connection interrupted";
  setStatus("offline", "Not connected");
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

function appendLinkedText(container, text) {
  const linkPattern = /https?:\/\/[^\s<>"']+/gi;
  let cursor = 0;

  for (const match of text.matchAll(linkPattern)) {
    const rawUrl = match[0];
    const url = rawUrl.replace(/[.,!?;:)\]}]+$/, "");
    const start = match.index;
    if (!url) continue;

    container.append(document.createTextNode(text.slice(cursor, start)));
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        container.append(document.createTextNode(url));
      } else {
        const link = document.createElement("a");
        link.href = parsed.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = url;
        container.append(link);
      }
    } catch {
      container.append(document.createTextNode(url));
    }

    const trailing = rawUrl.slice(url.length);
    if (trailing) container.append(document.createTextNode(trailing));
    cursor = start + rawUrl.length;
  }

  container.append(document.createTextNode(text.slice(cursor)));
}

function addMessage({ sender, text, file, timestamp = Date.now() }) {
  elements.chatEmpty.hidden = true;
  const message = document.createElement("article");
  message.className = `chat-message ${sender === "me" ? "outgoing" : "incoming"}`;

  if (file) {
    if (!(file.data instanceof ArrayBuffer)) {
      appendMessageError(message, "This attachment couldn’t be opened.");
    } else {
      const blob = new Blob([file.data], { type: file.mime || "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      objectUrls.add(url);
      const media = document.createElement("div");
      media.className = "message-media";

      if (file.mime?.startsWith("image/")) {
        const image = document.createElement("img");
        image.src = url;
        image.alt = file.name;
        image.loading = "lazy";
        media.append(image);
      } else if (file.mime?.startsWith("video/")) {
        const video = document.createElement("video");
        video.src = url;
        video.controls = true;
        video.preload = "metadata";
        video.setAttribute("aria-label", file.name);
        media.append(video);
      }

      const download = document.createElement("a");
      download.href = url;
      download.download = file.name;
      download.className = "message-attachment";
      download.textContent = `${file.name} · ${formatBytes(file.size)}`;
      media.append(download);
      message.append(media);
    }
  }

  if (text) {
    const body = document.createElement("div");
    body.className = "message-text";
    appendLinkedText(body, text);
    message.append(body);
  }

  const meta = document.createElement("div");
  meta.className = "message-meta";
  const senderName = document.createElement("span");
  senderName.textContent = sender === "me" ? ownDevice : elements.chatPeerName.textContent;
  const time = document.createElement("time");
  time.dateTime = new Date(timestamp).toISOString();
  time.textContent = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp));
  meta.append(senderName, time);
  message.append(meta);
  elements.chatMessages.append(message);
  elements.chatMessages.scrollTop = elements.chatMessages.scrollHeight;
}

function appendMessageError(message, text) {
  const error = document.createElement("p");
  error.className = "message-error";
  error.textContent = text;
  message.append(error);
}

function handleMessage(data) {
  if (!data || typeof data !== "object") return;

  if (data.type === "chat-text" && typeof data.text === "string" && data.text.trim()) {
    addMessage({
      sender: "them",
      text: data.text.slice(0, 10000),
      timestamp: Number.isFinite(data.timestamp) ? data.timestamp : Date.now(),
    });
    return;
  }

  if (data.type === "chat-file" && typeof data.name === "string") {
    addMessage({
      sender: "them",
      file: {
        name: data.name.slice(0, 255),
        mime: typeof data.mime === "string" ? data.mime : "",
        size: Number.isFinite(data.size) ? data.size : 0,
        data: data.data,
      },
      timestamp: Number.isFinite(data.timestamp) ? data.timestamp : Date.now(),
    });
  }
}

function wireConnection(conn, isHost) {
  connection = conn;
  conn.on("open", () => setConnected(isHost));
  conn.on("data", handleMessage);
  conn.on("close", () => {
    showError("Device disconnected", "The connection closed. Reopen this page to start again.");
  });
  conn.on("error", (error) => {
    showError("Connection error", error.message || "The devices could not stay connected.");
  });
}

function sendText(text) {
  const trimmed = text.trim();
  if (!connection?.open || !trimmed || trimmed.length > 10000) return;

  const timestamp = Date.now();
  connection.send({ type: "chat-text", text: trimmed, timestamp });
  addMessage({ sender: "me", text: trimmed, timestamp });
  elements.messageInput.value = "";
  elements.messageInput.style.height = "auto";
  elements.sendButton.disabled = true;
}

function sendFiles(files) {
  if (!connection?.open) return;

  for (const file of files) {
    const timestamp = Date.now();
    file.arrayBuffer().then((data) => {
      if (!connection?.open) return;
      const fileMessage = {
        type: "chat-file",
        name: file.name,
        mime: file.type,
        size: file.size,
        timestamp,
        data,
      };
      connection.send(fileMessage);
      addMessage({
        sender: "me",
        file: { ...fileMessage, data },
        timestamp,
      });
    }).catch((error) => {
      addMessage({ sender: "me", text: `Could not attach ${file.name}: ${error.message}` });
    });
  }
}

function connectToRoom(roomId) {
  if (!peer || !roomId.trim()) return;
  elements.manualJoin.hidden = true;
  elements.joinMessage.textContent = "Joining the computer…";
  setStatus("waiting", "Joining");
  wireConnection(peer.connect(roomId.trim(), { reliable: true }), false);
}

async function startRoom() {
  showPanel(requestedRoom ? "join" : "setup");
  elements.stepLabel.textContent = requestedRoom ? "CONNECTING TO COMPUTER" : "ON YOUR COMPUTER";
  elements.cardTitle.textContent = requestedRoom ? "Joining your computer" : "Ready to receive";
  setStatus("waiting", requestedRoom ? "Joining" : "Connecting");

  peer = new Peer();
  peer.on("open", async (id) => {
    if (requestedRoom) {
      connectToRoom(requestedRoom);
      return;
    }

    elements.roomCode.textContent = id;
    const joinUrl = new URL(window.location.href);
    joinUrl.searchParams.set("join", id);
    try {
      await QRCode.toCanvas(elements.qrCode, joinUrl.toString(), {
        width: 184,
        margin: 1,
        color: { dark: "#183c34", light: "#ffffff" },
      });
      elements.setup.hidden = false;
      elements.qrPanel.hidden = false;
      elements.setupHint.textContent = "Keep this page open. Your devices connect directly.";
    } catch (error) {
      showError("Couldn’t create a QR code", error.message);
    }
    setStatus("waiting", "Waiting for phone");
  });
  peer.on("connection", (conn) => wireConnection(conn, true));
  peer.on("error", (error) => {
    if (error.type === "peer-unavailable" && requestedRoom) {
      elements.joinMessage.textContent = "That room isn’t available. Check the code and try again.";
      elements.manualJoin.hidden = false;
      setStatus("offline", "Room not found");
      return;
    }
    showError("Couldn’t connect", error.message || "Check your internet connection and try again.");
  });
  peer.on("disconnected", () => {
    if (!connection?.open) {
      showError("Connection interrupted", "The connection service was interrupted. Reload to try again.");
    }
  });

  if (requestedRoom) {
    elements.joinMessage.textContent = "Joining the computer…";
    setTimeout(() => {
      if (!connection?.open) elements.manualJoin.hidden = false;
    }, 5000);
  }
}

elements.copyCode.addEventListener("click", async () => {
  const roomCode = elements.roomCode.textContent;
  if (!roomCode || roomCode === "—") return;
  try {
    await navigator.clipboard.writeText(roomCode);
    elements.copyCode.textContent = "Copied";
    window.setTimeout(() => (elements.copyCode.textContent = "Copy"), 1500);
  } catch {
    elements.setupHint.textContent = "Copy isn’t available here. You can scan the QR code instead.";
  }
});

elements.chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendText(elements.messageInput.value);
});
elements.messageInput.addEventListener("input", () => {
  elements.messageInput.style.height = "auto";
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 120)}px`;
  elements.sendButton.disabled = !elements.messageInput.value.trim();
});
elements.messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    elements.chatForm.requestSubmit();
  }
});
elements.fileInput.addEventListener("change", (event) => {
  sendFiles(Array.from(event.target.files || []));
  elements.fileInput.value = "";
});
elements.joinButton.addEventListener("click", () => connectToRoom(elements.roomInput.value));
elements.roomInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") connectToRoom(elements.roomInput.value);
});
elements.retryButton.addEventListener("click", () => window.location.reload());
window.addEventListener("beforeunload", () => {
  for (const url of objectUrls) URL.revokeObjectURL(url);
});

startRoom();
