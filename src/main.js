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
  setupJoinForm: document.querySelector("#setup-join-form"),
  setupRoomInput: document.querySelector("#setup-room-input"),
  setupJoinError: document.querySelector("#setup-join-error"),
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
  joinError: document.querySelector("#join-error"),
  error: document.querySelector("#error-content"),
  errorTitle: document.querySelector("#error-title"),
  errorMessage: document.querySelector("#error-message"),
  retryButton: document.querySelector("#retry-button"),
};

const panels = ["setup", "chat", "join", "error"];
const objectUrls = new Set();
let peer;
let connection;
let ownDevice;

function normalizeRoomCode(value) {
  const code = value.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-Z0-9]{8}$/.test(code) ? code : null;
}

function formatRoomCode(value) {
  return `${value.slice(0, 4)}-${value.slice(4)}`;
}

function generateRoomCode() {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const random = new Uint8Array(8);
  crypto.getRandomValues(random);
  return Array.from(random, (byte) => alphabet[byte & 31]).join("");
}

function formatRoomInput(input) {
  const code = input.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  input.value = code.length > 4 ? formatRoomCode(code) : code;
}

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

function getMimeType(name, mime) {
  if (mime && mime !== "application/octet-stream") return mime;

  const extension = name.split(".").pop()?.toLowerCase();
  const knownTypes = {
    avif: "image/avif",
    bmp: "image/bmp",
    gif: "image/gif",
    heic: "image/heic",
    heif: "image/heif",
    jpeg: "image/jpeg",
    jpg: "image/jpeg",
    png: "image/png",
    svg: "image/svg+xml",
    webp: "image/webp",
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
  };
  return knownTypes[extension] || mime || "";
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
    const data = file.data instanceof ArrayBuffer
      ? file.data
      : ArrayBuffer.isView(file.data)
        ? file.data.buffer.slice(file.data.byteOffset, file.data.byteOffset + file.data.byteLength)
        : null;
    if (!data) {
      appendMessageError(message, "This attachment couldn’t be opened.");
    } else {
      const mime = getMimeType(file.name, file.mime);
      const blob = new Blob([data], { type: mime || "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      objectUrls.add(url);
      const media = document.createElement("div");
      media.className = "message-media";

      if (mime.startsWith("image/")) {
        const image = document.createElement("img");
        image.src = url;
        image.alt = file.name;
        image.addEventListener("error", () => {
          image.remove();
          appendMessageError(message, "This image format couldn’t be displayed. Download it to view it.");
        }, { once: true });
        media.append(image);
      } else if (mime.startsWith("video/")) {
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
  if (!peer || !roomId) return;
  elements.joinMessage.textContent = "Joining the computer…";
  setStatus("waiting", "Joining");
  wireConnection(peer.connect(roomId, { reliable: true }), false);
}

function joinWithCode(input, errorElement) {
  const roomCode = normalizeRoomCode(input.value);
  if (!roomCode) {
    errorElement.textContent = "Enter all 8 letters and numbers from the code.";
    errorElement.hidden = false;
    input.focus();
    return;
  }
  errorElement.hidden = true;
  startRoom(roomCode, 0, true);
}

async function startRoom(roomToJoin = null, hostAttempt = 0, showManualJoin = false) {
  const joining = roomToJoin !== null;
  if (joining) {
    roomToJoin = normalizeRoomCode(roomToJoin);
    if (!roomToJoin) {
      showPanel("join");
      elements.stepLabel.textContent = "CONNECT TO COMPUTER";
      elements.cardTitle.textContent = "Enter a room code";
      elements.joinMessage.textContent = "Use the short code shown on your computer.";
      elements.manualJoin.hidden = false;
      setStatus("offline", "Code needed");
      return;
    }
  }

  if (peer && !peer.destroyed) peer.destroy();
  showPanel(joining ? "join" : "setup");
  elements.stepLabel.textContent = joining ? "CONNECTING TO COMPUTER" : "ON YOUR COMPUTER";
  elements.cardTitle.textContent = joining ? "Joining your computer" : "Ready to receive";
  elements.manualJoin.hidden = !showManualJoin;
  setStatus("waiting", joining ? "Joining" : "Connecting");

  const currentPeer = joining ? new Peer() : new Peer(generateRoomCode());
  peer = currentPeer;
  currentPeer.on("open", async (id) => {
    if (peer !== currentPeer) return;
    if (joining) {
      connectToRoom(roomToJoin);
      return;
    }

    elements.roomCode.textContent = formatRoomCode(id);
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
      elements.setupHint.textContent = "Keep this page open; another device can scan or enter this code.";
    } catch (error) {
      showError("Couldn’t create a QR code", error.message);
    }
    setStatus("waiting", "Waiting for phone");
  });
  currentPeer.on("connection", (conn) => wireConnection(conn, true));
  currentPeer.on("error", (error) => {
    if (peer !== currentPeer) return;
    if (!joining && error.type === "unavailable-id" && hostAttempt < 5) {
      window.setTimeout(() => startRoom(null, hostAttempt + 1), 0);
      return;
    }
    if (error.type === "peer-unavailable" && joining) {
      elements.joinMessage.textContent = "That room isn’t available. Check the code and try again.";
      elements.manualJoin.hidden = false;
      setStatus("offline", "Room not found");
      return;
    }
    showError("Couldn’t connect", error.message || "Check your internet connection and try again.");
  });
  currentPeer.on("disconnected", () => {
    if (peer !== currentPeer) return;
    if (!connection?.open) {
      showError("Connection interrupted", "The connection service was interrupted. Reload to try again.");
    }
  });

  if (joining && !showManualJoin) {
    elements.joinMessage.textContent = "Joining the computer…";
    setTimeout(() => {
      if (!connection?.open) elements.manualJoin.hidden = false;
    }, 5000);
  }
}

elements.copyCode.addEventListener("click", async () => {
  const roomCode = elements.roomCode.textContent?.replace("-", "");
  if (!roomCode || roomCode === "—") return;
  try {
    await navigator.clipboard.writeText(formatRoomCode(roomCode));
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
elements.setupJoinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  joinWithCode(elements.setupRoomInput, elements.setupJoinError);
});
elements.joinButton.addEventListener("click", () => joinWithCode(elements.roomInput, elements.joinError));
elements.setupRoomInput.addEventListener("input", () => formatRoomInput(elements.setupRoomInput));
elements.roomInput.addEventListener("input", () => formatRoomInput(elements.roomInput));
elements.roomInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") joinWithCode(elements.roomInput, elements.joinError);
});
elements.retryButton.addEventListener("click", () => window.location.reload());
window.addEventListener("beforeunload", () => {
  for (const url of objectUrls) URL.revokeObjectURL(url);
});

const requestedRoom = new URLSearchParams(window.location.search).get("join");
startRoom(requestedRoom);
