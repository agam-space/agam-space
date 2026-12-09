// Minimal service worker: caches only immutable static assets, never HTML.
// Cache name is version-stamped at build time (see scripts/inject-sw-version.js)
// so every deploy gets a fresh cache and old ones are purged on activate.
const CACHE_NAME = 'agam-static-__SW_VERSION__';
const OFFLINE_URL = '/offline.html';
// Dev registers /sw.js?dev=1 so the media range server is available under
// `next dev` without caching Next's changing dev assets.
const IS_DEV = new URL(self.location.href).searchParams.has('dev');

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.add(OFFLINE_URL)));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(key => key !== CACHE_NAME && key.startsWith('agam-static-'))
          .map(key => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

// Range server for decrypted media blocks supplied by the page over a MessagePort.
// The page owns the file key; this worker only sees plaintext blocks.
const MEDIA_PATH_PREFIX = '/media/';
const MEDIA_MAX_BLOCKS_PER_REQUEST = 8;
const MEDIA_CACHE_SIZE = 6;
const MEDIA_BLOCK_TIMEOUT_MS = 30 * 1000;
const MEDIA_MIME_PATTERN = /^(video|audio)\/[a-z0-9.+-]+$/;
const MEDIA_SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'",
};

const mediaStreams = new Map();

self.addEventListener('message', event => {
  const data = event.data;
  if (data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data?.type === 'media/register') {
    registerMediaStream(event);
    return;
  }
  if (data?.type === 'media/unregister') {
    unregisterMediaStream(data.id);
  }
});

function registerMediaStream(event) {
  const { id, blockSizes, totalSize, mimeType } = event.data;
  const port = event.ports[0];
  if (!id || !port || !Array.isArray(blockSizes) || !(totalSize > 0)) return;

  let totalBlocks = 0;
  for (const size of blockSizes) {
    if (!Number.isInteger(size) || size <= 0) return;
    totalBlocks += size;
  }
  if (totalBlocks !== totalSize) return;

  unregisterMediaStream(id);

  const stream = {
    blockSizes,
    totalSize,
    mimeType,
    port,
    cache: new Map(),
    pending: new Map(),
    requestSeq: 0,
  };
  port.onmessage = message => handleMediaPortMessage(stream, message.data);
  mediaStreams.set(id, stream);
  port.postMessage({ type: 'media/registered', id });
}

function unregisterMediaStream(id) {
  const stream = mediaStreams.get(id);
  if (!stream) return;
  mediaStreams.delete(id);
  for (const request of stream.pending.values()) {
    clearTimeout(request.timeout);
    request.reject(new Error('Media stream unregistered'));
  }
  stream.pending.clear();
  stream.port.onmessage = null;
  stream.port.close();
}

function handleMediaPortMessage(stream, data) {
  if (!data || typeof data.requestId !== 'string') return;
  const request = stream.pending.get(data.requestId);
  if (!request) return;
  stream.pending.delete(data.requestId);
  clearTimeout(request.timeout);

  if (data.type === 'media/blocks' && Array.isArray(data.blocks)) {
    request.resolve(data.blocks.map(block => new Uint8Array(block)));
    return;
  }
  request.reject(
    new Error(typeof data.message === 'string' ? data.message : 'Media block request failed')
  );
}

function requestMediaBlocks(stream, indices) {
  return new Promise((resolve, reject) => {
    const requestId = `${++stream.requestSeq}`;
    const timeout = setTimeout(() => {
      stream.pending.delete(requestId);
      reject(new Error('Media block request timed out'));
    }, MEDIA_BLOCK_TIMEOUT_MS);
    stream.pending.set(requestId, { resolve, reject, timeout });
    stream.port.postMessage({ type: 'media/getBlocks', requestId, indices });
  });
}

function cacheMediaBlock(stream, index, block) {
  stream.cache.delete(index);
  stream.cache.set(index, block);
  if (stream.cache.size > MEDIA_CACHE_SIZE) {
    const oldest = stream.cache.keys().next().value;
    if (oldest !== undefined) stream.cache.delete(oldest);
  }
}

function parseMediaRange(rangeHeader, totalSize) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match || (match[1] === '' && match[2] === '')) return null;

  const [, startText, endText] = match;
  if (startText === '') {
    const suffixLength = Number(endText);
    if (suffixLength <= 0) return null;
    return { start: Math.max(totalSize - suffixLength, 0), end: totalSize - 1 };
  }

  const start = Number(startText);
  if (start >= totalSize) return null;
  const end = endText === '' ? totalSize - 1 : Math.min(Number(endText), totalSize - 1);
  if (end < start) return null;
  return { start, end };
}

function getMediaBlockIndices(start, end, blockSizes) {
  const indices = [];
  let offset = 0;
  for (let index = 0; index < blockSizes.length; index++) {
    const blockEnd = offset + blockSizes[index] - 1;
    if (end >= offset && start <= blockEnd) indices.push(index);
    offset = blockEnd + 1;
  }
  return indices;
}

function getMediaContentType(mimeType) {
  const normalized = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : '';
  return MEDIA_MIME_PATTERN.test(normalized) ? normalized : 'application/octet-stream';
}

function mediaErrorResponse(status, statusText) {
  return new Response(null, { status, statusText, headers: MEDIA_SECURITY_HEADERS });
}

async function handleMediaRequest(request, url) {
  if (request.method !== 'GET') {
    return mediaErrorResponse(405, 'Method Not Allowed');
  }

  const id = url.pathname.slice(MEDIA_PATH_PREFIX.length);
  const stream = mediaStreams.get(id);
  if (!stream) {
    return mediaErrorResponse(404, 'Not Found');
  }

  const rangeHeader = request.headers.get('Range');
  if (!rangeHeader) {
    return mediaErrorResponse(400, 'Bad Request');
  }

  const range = parseMediaRange(rangeHeader, stream.totalSize);
  if (!range) {
    return new Response(null, {
      status: 416,
      statusText: 'Range Not Satisfiable',
      headers: {
        'Content-Range': `bytes */${stream.totalSize}`,
        ...MEDIA_SECURITY_HEADERS,
      },
    });
  }

  try {
    const { start } = range;
    let { end } = range;
    let indices = getMediaBlockIndices(start, end, stream.blockSizes);
    if (indices.length === 0) {
      return new Response(null, {
        status: 416,
        statusText: 'Range Not Satisfiable',
        headers: {
          'Content-Range': `bytes */${stream.totalSize}`,
          ...MEDIA_SECURITY_HEADERS,
        },
      });
    }

    // Open-ended ranges (`bytes=0-`) are what media elements send on first
    // play. Return one block so playback can start without fetching the file.
    const maxBlocks = /^bytes=\d+-$/.test(rangeHeader) ? 1 : MEDIA_MAX_BLOCKS_PER_REQUEST;
    if (indices.length > maxBlocks) {
      indices = indices.slice(0, maxBlocks);
      const lastIndex = indices[indices.length - 1];
      let blockEnd = 0;
      for (let index = 0; index <= lastIndex; index++) {
        blockEnd += stream.blockSizes[index];
      }
      end = blockEnd - 1;
    }

    const blocks = new Map();
    const missing = [];
    for (const index of indices) {
      const cached = stream.cache.get(index);
      if (cached) {
        cacheMediaBlock(stream, index, cached);
        blocks.set(index, cached);
      } else {
        missing.push(index);
      }
    }

    if (missing.length > 0) {
      const fetched = await requestMediaBlocks(stream, missing);
      for (let i = 0; i < missing.length; i++) {
        const index = missing[i];
        blocks.set(index, fetched[i]);
        cacheMediaBlock(stream, index, fetched[i]);
      }
    }

    let blockOffset = 0;
    for (let index = 0; index < indices[0]; index++) {
      blockOffset += stream.blockSizes[index];
    }

    let mergedLength = 0;
    for (const index of indices) mergedLength += blocks.get(index).byteLength;
    const merged = new Uint8Array(mergedLength);
    let position = 0;
    for (const index of indices) {
      const block = blocks.get(index);
      merged.set(block, position);
      position += block.byteLength;
    }

    const sliceStart = start - blockOffset;
    const body = merged.subarray(sliceStart, sliceStart + (end - start + 1));

    return new Response(body, {
      status: 206,
      statusText: 'Partial Content',
      headers: {
        'Content-Type': getMediaContentType(stream.mimeType),
        'Content-Length': String(body.byteLength),
        'Content-Range': `bytes ${start}-${end}/${stream.totalSize}`,
        'Accept-Ranges': 'bytes',
        ...MEDIA_SECURITY_HEADERS,
      },
    });
  } catch {
    return mediaErrorResponse(500, 'Internal Server Error');
  }
}

function isImmutableStaticAsset(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/_next/static/');
}

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  if (url.origin === self.location.origin && url.pathname.startsWith(MEDIA_PATH_PREFIX)) {
    event.respondWith(handleMediaRequest(request, url));
    return;
  }

  if (request.method !== 'GET') return;

  // Never intercept HTML/navigation requests, so we always serve the freshest
  // markup (which references correctly-hashed, SRI-verified assets).
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(OFFLINE_URL).then(res => res || Response.error()))
    );
    return;
  }

  if (!IS_DEV && isImmutableStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(response => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
          }
          return response;
        });
      })
    );
  }
});
