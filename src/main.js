import Peer from "peerjs";
import QRCode from "qrcode";
import "./style.css";

const CHUNK_SIZE = 12 * 1024;
const WINDOW_SIZE = 8;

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
  connected: document.querySelector("#connected-content"),
  connectedTitle: document.querySelector("#connected-title"),
  connectedSubtitle: document.querySelector("#connected-subtitle"),
  transferList: document.querySelector("#transfer-list"),
  join: document.querySelector("#join-content"),
  joinMessage: document.querySelector("#join-message"),
  manualJoin: document.querySelector("#manual-join"),
  roomInput: document.querySelector("#room-input"),
  joinButton: document.querySelector("#join-button"),
  send: document.querySelector("#send-content"),
  fileInput: document.querySelector("#file-input"),
  sendTransferList: document.querySelector("#send-transfer-list"),
  error: document.querySelector("#error-content"),
  errorTitle: document.querySelector("#error-title"),
  errorMessage: document.querySelector("#error-message"),
  retryButton: document.querySelector("#retry-button"),
};

const requestedRoom = new URLSearchParams(window.location.search).get("join");
let peer;
let connection;
let currentRoomId;
let incomingFile;
let pendingAck;

function showPanel(panel) {
  for (const name of ["setup", "connected", "join", "send", "error"]) {
    elements[name].hidden = name !== panel;
  }
}

function setStatus(status, text) {
  elements.status.className = `connection-status ${status}`;
  elements.statusText.textContent = text;
}

function setConnected(isHost) {
  showPanel(isHost ? "connected" : "send");
  elements.cardTitle.textContent = isHost ? "You’re connected" : "Ready to send";
  elements.stepLabel.textContent = isHost ? "DEVICE CONNECTED" : "ON YOUR PHONE";
  elements.connectedTitle.textContent = "Device connected";
  elements.connectedSubtitle.textContent = isHost
    ? "Choose files on the other device to send them here."
    : "Choose files to send them to your computer.";
  setStatus("online", "Connected");
}

function showError(title, message) {
  showPanel("error");
  elements.errorTitle.textContent = title;
  elements.errorMessage.textContent = message;
  elements.cardTitle.textContent = "Connection interrupted";
  setStatus("offline", "Not connected");
}

function addTransferRow(container, name, detail) {
  const row = document.createElement("div");
  row.className = "transfer-row";
  const nameElement = document.createElement("span");
  nameElement.className = "transfer-name";
  nameElement.textContent = name;
  const detailElement = document.createElement("span");
  detailElement.className = "transfer-detail";
  detailElement.textContent = detail;
  row.append(nameElement, detailElement);
  container.prepend(row);
  return detailElement;
}

function waitForAck(nextIndex) {
  return new Promise((resolve, reject) => {
    pendingAck = { nextIndex, resolve, reject };
  });
}

function rejectPendingAck(error) {
  if (!pendingAck) return;
  pendingAck.reject(error);
  pendingAck = undefined;
}

function handleMessage(data) {
  if (data instanceof ArrayBuffer) {
    if (!incomingFile) {
      showError("Transfer interrupted", "Received file data without a transfer starting.");
      return;
    }

    incomingFile.chunks.push(data);
    incomingFile.received += data.byteLength;
    incomingFile.chunkCount += 1;
    if (
      incomingFile.chunkCount % WINDOW_SIZE === 0 ||
      incomingFile.received === incomingFile.size
    ) {
      connection.send({ type: "file-ack", nextIndex: incomingFile.chunkCount });
    }
    incomingFile.progress.textContent = `${formatBytes(incomingFile.received)} of ${formatBytes(incomingFile.size)}`;
    return;
  }

  if (!data || typeof data !== "object") return;

  if (data.type === "file-ack" && pendingAck && data.nextIndex >= pendingAck.nextIndex) {
    pendingAck.resolve();
    pendingAck = undefined;
    return;
  }

  if (data.type === "file-start") {
    incomingFile = {
      name: data.name,
      size: data.size,
      mime: data.mime,
      chunks: [],
      received: 0,
      chunkCount: 0,
      progress: addTransferRow(elements.transferList, data.name, "Receiving…"),
    };
    return;
  }

  if (data.type === "file-end" && incomingFile) {
    const file = incomingFile;
    incomingFile = undefined;
    const blob = new Blob(file.chunks, { type: file.mime || "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const download = document.createElement("a");
    download.href = url;
    download.download = file.name;
    download.className = "download-link";
    download.textContent = `Download ${file.name}`;
    file.progress.replaceWith(download);
    download.addEventListener("click", () => {
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }, { once: true });
    return;
  }

  if (data.type === "file-error") {
    if (pendingAck) {
      pendingAck.reject(new Error(data.message || "The other device stopped the transfer."));
      pendingAck = undefined;
    }
    showError("Transfer stopped", data.message || "The other device stopped the transfer.");
  }
}

function wireConnection(conn, isHost) {
  connection = conn;
  conn.on("open", () => setConnected(isHost));
  conn.on("data", handleMessage);
  conn.on("close", () => {
    rejectPendingAck(new Error("The connection closed."));
    showError("Device disconnected", "The connection closed. Reopen this page to start again.");
  });
  conn.on("error", (error) => {
    rejectPendingAck(error);
    showError("Connection error", error.message || "The devices could not stay connected.");
  });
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

async function sendFiles(files) {
  if (!connection?.open || files.length === 0) return;

  for (const file of files) {
    const progress = addTransferRow(
      elements.sendTransferList,
      file.name,
      `Sending · 0 of ${formatBytes(file.size)}`,
    );
    const transferId = crypto.randomUUID();
    try {
      connection.send({
        type: "file-start",
        id: transferId,
        name: file.name,
        size: file.size,
        mime: file.type,
      });

      let offset = 0;
      let nextIndex = 0;
      while (offset < file.size) {
        const batchStart = nextIndex;
        for (let sentInBatch = 0; sentInBatch < WINDOW_SIZE && offset < file.size; sentInBatch += 1) {
          const chunk = await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
          connection.send(chunk);
          offset += chunk.byteLength;
          nextIndex += 1;
        }
        await waitForAck(nextIndex);
        progress.textContent = `Sending · ${formatBytes(offset)} of ${formatBytes(file.size)}`;
        if (nextIndex === batchStart) break;
      }

      connection.send({ type: "file-end", id: transferId });
      progress.textContent = `Sent · ${formatBytes(file.size)}`;
    } catch (error) {
      progress.textContent = "Transfer failed";
      if (connection?.open) {
        connection.send({ type: "file-error", message: error.message });
      }
      showError("Transfer failed", error.message || "Please reconnect and try again.");
      return;
    }
  }
}

async function startRoom() {
  requestedRoom
    ? showPanel("join")
    : showPanel("setup");
  elements.stepLabel.textContent = requestedRoom ? "CONNECTING TO COMPUTER" : "ON YOUR COMPUTER";
  elements.cardTitle.textContent = requestedRoom ? "Joining your computer" : "Ready to receive";
  setStatus("waiting", requestedRoom ? "Joining" : "Connecting");

  peer = new Peer();
  peer.on("open", async (id) => {
    if (requestedRoom) {
      connectToRoom(requestedRoom);
      return;
    }
    currentRoomId = id;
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

function connectToRoom(roomId) {
  if (!peer || !roomId.trim()) return;
  elements.manualJoin.hidden = true;
  elements.joinMessage.textContent = "Joining the computer…";
  setStatus("waiting", "Joining");
  wireConnection(peer.connect(roomId.trim(), { reliable: true }), false);
}

elements.copyCode.addEventListener("click", async () => {
  if (!currentRoomId) return;
  try {
    await navigator.clipboard.writeText(currentRoomId);
    elements.copyCode.textContent = "Copied";
    window.setTimeout(() => (elements.copyCode.textContent = "Copy"), 1500);
  } catch {
    elements.setupHint.textContent = "Copy isn’t available here. You can scan the QR code instead.";
  }
});

elements.joinButton.addEventListener("click", () => connectToRoom(elements.roomInput.value));
elements.roomInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") connectToRoom(elements.roomInput.value);
});
elements.fileInput.addEventListener("change", (event) => {
  sendFiles(Array.from(event.target.files || []));
  elements.fileInput.value = "";
});
elements.retryButton.addEventListener("click", () => window.location.reload());

startRoom();
