const gift = document.body.className;
const artwork = document.querySelector(".artwork");
const keyBytes = new URLSearchParams(location.hash.slice(1)).get("k");
const audio = document.querySelector("audio");
const button = document.querySelector(".toggle");
const status = document.querySelector('[role="status"]');
const mediaSession = navigator.mediaSession;
const channel = typeof BroadcastChannel === "function"
  ? new BroadcastChannel("arrakis-panem-playback")
  : null;

const compatibleAudio = new URLSearchParams(location.search).get("audio") === "compatible";
let ownership = 0;
let startTimer;

function updateControl() {
  const active = !audio.paused && !audio.ended;
  button.toggleAttribute("data-playing", active);
  button.setAttribute("aria-label", active ? "Wstrzymaj muzykę" : "Odtwórz muzykę");

  if (mediaSession) {
    mediaSession.playbackState = active ? "playing" : audio.ended ? "none" : "paused";
  }
}

function setStatus(message = "", visible = true) {
  status.textContent = message;
  status.toggleAttribute("data-message", visible && Boolean(message));
}

function switchToCompatibleAudio() {
  clearTimeout(startTimer);
  const target = new URL(location.href);
  target.searchParams.set("audio", "compatible");
  location.replace(target.href);
}

async function startPlayback() {
  setStatus();
  if (audio.error) audio.load();

  if (!compatibleAudio) {
    clearTimeout(startTimer);
    const startAt = audio.ended ? 0 : audio.currentTime;
    startTimer = setTimeout(() => {
      if (!audio.paused && !audio.ended && Math.abs(audio.currentTime - startAt) < 0.1) {
        switchToCompatibleAudio();
      }
    }, 6500);
  }

  try {
    await audio.play();
  } catch (error) {
    clearTimeout(startTimer);
    if (error.name === "NotAllowedError" || error.name === "AbortError") return;
    if (compatibleAudio) {
      setStatus("Nie udało się odtworzyć muzyki. Spróbuj ponownie.");
    } else {
      switchToCompatibleAudio();
    }
  } finally {
    updateControl();
  }
}

button.addEventListener("click", () => {
  if (audio.paused || audio.ended) {
    void startPlayback();
  } else {
    audio.pause();
  }
});

audio.addEventListener("play", () => {
  ownership = performance.timeOrigin + performance.now() + Math.random() / 100;
  channel?.postMessage(ownership);

  if (mediaSession && typeof MediaMetadata === "function") {
    mediaSession.metadata = new MediaMetadata({
      title: audio.dataset.title,
      artist: audio.dataset.artist,
    });
  }
  updateControl();
});

for (const event of ["playing", "pause", "ended", "error", "emptied"]) {
  audio.addEventListener(event, updateControl);
}

audio.addEventListener("pause", () => clearTimeout(startTimer));
audio.addEventListener("error", () => {
  if (compatibleAudio) {
    audio.pause();
    setStatus("Nie udało się odtworzyć muzyki. Spróbuj ponownie.");
  } else {
    switchToCompatibleAudio();
  }
});

channel?.addEventListener("message", ({ data }) => {
  if (typeof data === "number" && data >= ownership && !audio.paused) {
    audio.pause();
  }
});

async function readEncrypted(filename, label, key) {
  const response = await fetch(`../${filename}`, { referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error("Media unavailable");
  const encrypted = new Uint8Array(await response.arrayBuffer());
  return crypto.subtle.decrypt({
    name: "AES-GCM",
    iv: encrypted.subarray(0, 12),
    additionalData: new TextEncoder().encode(label),
  }, key, encrypted.subarray(12));
}

async function showArtwork(key) {
  const plaintext = await readEncrypted(`${gift}.scene.bin`, `${gift}:scene:0`, key);
  const artworkUrl = URL.createObjectURL(new Blob([plaintext], { type: "image/webp" }));
  artwork.addEventListener("load", () => URL.revokeObjectURL(artworkUrl), { once: true });
  artwork.src = artworkUrl;
}

async function prepareCompatibleAudio(key) {
  setStatus("Ładowanie muzyki…");
  const chunks = [];
  const count = Number(audio.dataset.blocks);
  for (let first = 0; first < count; first += 5) {
    const blocks = Array.from({ length: Math.min(5, count - first) }, (_, offset) => {
      const index = first + offset;
      return readEncrypted(`${gift}.audio.${index}.bin`, `${gift}:audio:${index}`, key);
    });
    chunks.push(...await Promise.all(blocks));
  }
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(new Uint8Array(chunk), offset);
    offset += chunk.byteLength;
  }
  audio.preload = "metadata";
  audio.src = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
  setStatus();
}

async function prepareStreaming(key) {
  const worker = navigator.serviceWorker;
  worker.addEventListener("message", ({ data, ports }) => {
    if (data?.type === "gift-key" && data.gift === gift) {
      ports[0]?.postMessage(key);
    }
  });

  await worker.register("../player-worker.js");
  await worker.ready;
  if (!worker.controller) {
    await new Promise(resolve => worker.addEventListener("controllerchange", resolve, { once: true }));
  }
  audio.src = "soundtrack.mp3";
}

function installPlaybackControls() {
  button.disabled = false;
  button.hidden = false;

  if (mediaSession) {
    for (const [action, handler] of [["play", startPlayback], ["pause", () => audio.pause()]]) {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // Some browsers implement only a subset of Media Session actions.
      }
    }
  }

  if (!compatibleAudio) void startPlayback();
}

async function openGift() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(keyBytes ?? "")) return;
  const rawKey = Uint8Array.from(atob(keyBytes.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  await showArtwork(key);
  if (compatibleAudio) {
    await prepareCompatibleAudio(key);
  } else {
    try {
      await prepareStreaming(key);
    } catch {
      switchToCompatibleAudio();
      return;
    }
  }
  installPlaybackControls();
}

openGift().catch(error => {
  setStatus("Nie udało się otworzyć prezentu. Odśwież stronę i spróbuj ponownie.", error.name !== "OperationError");
});
