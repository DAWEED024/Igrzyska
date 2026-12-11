const media = {"arrakis":7916448,"panem":3769536};
const blockSize = 262144;

self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

function selectRange(header, size) {
  if (!header) return { start: 0, end: size - 1 };

  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;

  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start < size && end >= start ? { start, end } : null;
}

async function requestKey(clientId, gift) {
  const client = await self.clients.get(clientId);
  if (!client) return null;
  const { port1, port2 } = new MessageChannel();

  return new Promise(resolve => {
    const finish = key => {
      clearTimeout(timer);
      port1.close();
      resolve(key);
    };

    const timer = setTimeout(() => finish(null), 3000);
    port1.onmessage = ({ data }) => finish(data instanceof CryptoKey ? data : null);
    client.postMessage({ type: "gift-key", gift }, [port2]);
  });
}

async function readBlock(gift, index, key) {
  const url = new URL(`${gift}.audio.${index}.bin`, self.registration.scope);
  const response = await fetch(url, { referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error("Audio block unavailable");

  const bytes = new Uint8Array(await response.arrayBuffer());
  return new Uint8Array(await crypto.subtle.decrypt({
    name: "AES-GCM",
    iv: bytes.subarray(0, 12),
    additionalData: new TextEncoder().encode(`${gift}:audio:${index}`),
  }, key, bytes.subarray(12)));
}

async function playAudio(event, gift) {
  const key = await requestKey(event.clientId, gift);
  if (!key) return new Response(null, { status: 404 });

  const size = media[gift];
  const header = event.request.headers.get("Range");
  const range = selectRange(header, size);
  if (!range) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });

  const { start, end } = range;
  const headers = {
    "Content-Type": "audio/mpeg",
    "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
    "Cache-Control": "private, no-store",
  };
  if (header) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;

  let first = start;
  const stream = event.request.method === "HEAD" ? null : new ReadableStream({
    async pull(controller) {
      const index = Math.floor(first / blockSize);
      const block = await readBlock(gift, index, key);
      const offset = first % blockSize;
      const length = Math.min(end - first + 1, block.length - offset);
      if (length <= 0) throw new Error("Invalid audio block");
      controller.enqueue(block.subarray(offset, offset + length));

      first += length;
      if (first > end) controller.close();
    },
  });
  return new Response(stream, { status: header ? 206 : 200, headers });
}

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const match = /^(arrakis|panem)\/soundtrack\.mp3$/.exec(url.pathname.slice(scope.pathname.length));
  if (match) event.respondWith(playAudio(event, match[1]));
});
