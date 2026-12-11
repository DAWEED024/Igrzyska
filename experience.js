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

let ownership = 0;

function updateControl() {
  const active = !audio.paused && !audio.ended;
  button.toggleAttribute("data-playing", active);
  button.setAttribute("aria-label", active ? "Wstrzymaj muzykę" : "Odtwórz muzykę");

  if (mediaSession) {
    mediaSession.playbackState = active ? "playing" : audio.ended ? "none" : "paused";
  }
}

async function startPlayback() {
  status.textContent = "";
  if (audio.error) audio.load();

  try {
    await audio.play();
  } catch (error) {
    if (error.name !== "NotAllowedError" && error.name !== "AbortError") {
      status.textContent = "Nie udało się odtworzyć muzyki. Spróbuj ponownie.";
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

channel?.addEventListener("message", ({ data }) => {
  if (typeof data === "number" && data >= ownership && !audio.paused) {
    audio.pause();
  }
});

async function showArtwork(key) {
  const response = await fetch(`../${gift}.scene.bin`, { referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error("Artwork unavailable");
  const encrypted = new Uint8Array(await response.arrayBuffer());
  const plaintext = await crypto.subtle.decrypt({
    name: "AES-GCM",
    iv: encrypted.subarray(0, 12),
    additionalData: new TextEncoder().encode(`${gift}:scene:0`),
  }, key, encrypted.subarray(12));

  const artworkUrl = URL.createObjectURL(new Blob([plaintext], { type: "image/webp" }));
  artwork.addEventListener("load", () => URL.revokeObjectURL(artworkUrl), { once: true });
  artwork.src = artworkUrl;
}

async function preparePlayback(key) {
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

  void startPlayback();
}

async function openGift() {
  if (!/^[A-Za-z0-9_-]{43}$/.test(keyBytes ?? "")) return;
  const rawKey = Uint8Array.from(atob(keyBytes.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  await showArtwork(key);
  await preparePlayback(key);
}

openGift().catch(() => {
  status.textContent = "Nie udało się otworzyć prezentu. Spróbuj ponownie.";
});
