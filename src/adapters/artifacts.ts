/**
 * Circuit artifact loading (wasm + zkey), optimized:
 *  - gzip-compressed artifacts (~52% smaller on the wire; see
 *    scripts/compress-circuits.mjs + circuits/circuits-manifest.json),
 *    decompressed in-browser via DecompressionStream;
 *  - SHA-256 integrity check of the decompressed bytes against the manifest
 *    before anything is cached or used for proving (also validates the
 *    Cache Storage copy, so a stale/corrupt cache entry self-heals);
 *  - lazy: nothing downloads until a proof is requested or prefetch is
 *    explicitly triggered (idle prefetch once the user holds a balance);
 *  - parallel wasm+zkey download with one combined progress fraction;
 *  - Cache Storage persistence of the *raw* bytes (repeat visits: 0 network
 *    requests), plus an in-memory promise cache so prefetch -> prove does
 *    not re-read storage. In-memory bytes are released after each proof.
 * Fallbacks, in order: no manifest / no DecompressionStream / gzip fetch or
 * integrity failure -> plain raw download (still integrity-checked when a
 * manifest entry exists). A raw download that fails integrity is refused.
 */

export type ArtifactProgressFn = (label: string, fraction: number | null) => void;

const CIRCUIT_CACHE = 'unnamed-circuits-v4-gzip';
const MANIFEST_NAME = 'circuits-manifest.json';

export interface ArtifactManifestEntry {
  rawBytes: number;
  gzBytes: number;
  sha256: string; // hex, of the raw (decompressed) artifact
  gzSha256?: string;
}
interface ArtifactManifest {
  version: number;
  files: Record<string, ArtifactManifestEntry>;
}

const manifestPromises = new Map<string, Promise<ArtifactManifest | null>>();
const memoryCache = new Map<string, Promise<Uint8Array>>();

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function gzipSupported(): boolean {
  return typeof DecompressionStream !== 'undefined';
}

async function loadManifest(artifactAbsUrl: string): Promise<ArtifactManifest | null> {
  const manifestUrl = new URL(MANIFEST_NAME, artifactAbsUrl).href;
  let p = manifestPromises.get(manifestUrl);
  if (!p) {
    p = (async () => {
      try {
        const res = await fetch(manifestUrl, { cache: 'no-store' });
        if (!res.ok) return null;
        const data = (await res.json()) as ArtifactManifest;
        return data && typeof data.files === 'object' ? data : null;
      } catch {
        return null;
      }
    })();
    manifestPromises.set(manifestUrl, p);
  }
  return p;
}

async function verify(bytes: Uint8Array, entry: ArtifactManifestEntry | null): Promise<boolean> {
  if (!entry) return true;
  if (bytes.length !== entry.rawBytes) return false;
  return (await sha256Hex(bytes)) === entry.sha256.toLowerCase();
}

async function cacheRead(abs: string): Promise<Uint8Array | null> {
  if (!('caches' in window)) return null;
  try {
    const cache = await caches.open(CIRCUIT_CACHE);
    const hit = await cache.match(abs);
    return hit ? new Uint8Array(await hit.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
async function cacheWrite(abs: string, bytes: Uint8Array): Promise<void> {
  if (!('caches' in window)) return;
  try {
    const cache = await caches.open(CIRCUIT_CACHE);
    await cache.put(
      abs,
      new Response(bytes.slice() as BodyInit, {
        headers: { 'content-type': 'application/octet-stream' },
      })
    );
  } catch {
    /* non-fatal: quota / insecure origin */
  }
}
async function cacheDelete(abs: string): Promise<void> {
  if (!('caches' in window)) return;
  try {
    const cache = await caches.open(CIRCUIT_CACHE);
    await cache.delete(abs);
  } catch {
    /* ignore */
  }
}

async function download(
  url: string,
  expectedBytes: number,
  onBytes: (got: number, total: number) => void
): Promise<Uint8Array> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
  const total = Number(res.headers.get('content-length')) || expectedBytes || 0;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onBytes(buf.length, total || buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(got, total);
  }
  const buf = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.length;
  }
  return buf;
}

export interface ArtifactRequest {
  url: string; // relative to page, as configured
  label: string;
}

/**
 * Load several artifacts in parallel; progress is one combined fraction
 * weighted by expected wire bytes. Results keep request order.
 */
export async function loadArtifacts(
  requests: ArtifactRequest[],
  onProgress?: ArtifactProgressFn
): Promise<Uint8Array[]> {
  const absUrls = requests.map((r) => new URL(r.url, window.location.href).href);
  const manifests = await Promise.all(absUrls.map(loadManifest));
  const entries = requests.map((r, i) => {
    const name = r.url.split('/').pop() || '';
    return manifests[i]?.files[name] ?? null;
  });
  const wireBytes = entries.map((e) =>
    e ? (gzipSupported() ? e.gzBytes : e.rawBytes) : 0
  );
  const totalWire = wireBytes.reduce((a, b) => a + b, 0);
  const gotWire = requests.map(() => 0);
  const report = (label: string) => {
    if (!onProgress) return;
    if (totalWire > 0) {
      const got = gotWire.reduce((a, b) => a + b, 0);
      const mb = (n: number) => (n / 1048576).toFixed(1);
      onProgress(
        `Downloading proof files ${mb(got)}MB / ${mb(totalWire)}MB`,
        Math.min(1, got / totalWire)
      );
    } else {
      onProgress(label, null);
    }
  };

  const loadOne = async (idx: number): Promise<Uint8Array> => {
    const { label } = requests[idx];
    const abs = absUrls[idx];
    const entry = entries[idx];

    const cached = await cacheRead(abs);
    if (cached) {
      if (await verify(cached, entry)) {
        gotWire[idx] = wireBytes[idx];
        report(`${label} (cached)`);
        return cached;
      }
      await cacheDelete(abs); // stale/corrupt: self-heal by refetching
    }

    // Preferred: gzip artifact + in-browser decompression.
    if (entry && gzipSupported()) {
      try {
        const gz = await download(abs + '.gz', entry.gzBytes, (got) => {
          gotWire[idx] = Math.min(got, entry.gzBytes);
          report(label);
        });
        onProgress?.(`Decompressing ${label}…`, totalWire ? gotWire.reduce((a, b) => a + b, 0) / totalWire : null);
        const raw = await gunzip(gz);
        if (!(await verify(raw, entry)))
          throw new Error(`${label} failed integrity check after decompression`);
        gotWire[idx] = wireBytes[idx];
        report(label);
        await cacheWrite(abs, raw);
        return raw;
      } catch {
        gotWire[idx] = 0; // fall through to the raw artifact
      }
    }

    const raw = await download(abs, entry?.rawBytes ?? 0, (got, total) => {
      gotWire[idx] = total > 0 ? Math.min(got, wireBytes[idx] || got) : got;
      report(label);
    }).catch((e) => {
      throw new Error(`${label} failed to load: ${(e as Error).message}`);
    });
    if (!(await verify(raw, entry)))
      throw new Error(`${label} failed integrity check — refusing to prove with it`);
    gotWire[idx] = wireBytes[idx];
    report(label);
    await cacheWrite(abs, raw);
    return raw;
  };

  return Promise.all(
    requests.map((r, i) => {
      const abs = absUrls[i];
      let p = memoryCache.get(abs);
      if (!p) {
        p = loadOne(i).catch((e) => {
          memoryCache.delete(abs); // allow retry on next attempt
          throw e;
        });
        memoryCache.set(abs, p);
      } else {
        gotWire[i] = wireBytes[i];
        report(`${r.label} (ready)`);
      }
      return p;
    })
  );
}

/** Drop in-memory artifact bytes (Cache Storage copy remains). */
export function releaseArtifactMemory(urls: string[]): void {
  for (const u of urls) memoryCache.delete(new URL(u, window.location.href).href);
}

/**
 * Idle prefetch: warm memory + Cache Storage without blocking the UI.
 * Errors are swallowed — the real proof attempt retries and reports.
 */
export function prefetchArtifacts(requests: ArtifactRequest[]): void {
  const run = () => {
    void loadArtifacts(requests).catch(() => undefined);
  };
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => void })
    .requestIdleCallback;
  if (ric) ric(run);
  else window.setTimeout(run, 1500);
}
