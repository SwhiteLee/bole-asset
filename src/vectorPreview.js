import { useEffect, useState } from 'react';
import { apiUrl } from './api';
import { assetParams } from './MediaPlayback';

export const vectorFormats = new Set(['SVG', 'AI', 'EPS', 'EPSF', 'EPSI', 'PDF']);
const postscriptFormats = new Set(['AI', 'EPS', 'EPSF', 'EPSI']);
const pngCache = new Map();
let renderer;
const pendingRenders = [];
let rendering = false;

async function renderNext() {
  if (rendering || !pendingRenders.length) return;
  const { run, resolve, reject } = pendingRenders.shift();
  rendering = true;
  try {
    resolve(await run());
  } catch (error) {
    reject(error);
  } finally {
    rendering = false;
    renderNext();
  }
}

function pageSize(source, maxSide) {
  const decoder = new TextDecoder();
  const comments = decoder.decode(source.slice(0, 65536)) + '\n' + decoder.decode(source.slice(-65536));
  const bounds = [...comments.matchAll(/^%%(?:HiRes)?BoundingBox:[ \t]+(-?\d+(?:\.\d+)?)[ \t]+(-?\d+(?:\.\d+)?)[ \t]+(-?\d+(?:\.\d+)?)[ \t]+(-?\d+(?:\.\d+)?)/gm)];
  const box = bounds.find(([line]) => line.startsWith('%%HiRes')) ?? bounds[0];
  if (box) {
    const [left, bottom, right, top] = box.slice(1).map(Number);
    const width = right - left;
    const height = top - bottom;
    const largest = Math.max(width, height);
    if (width > 0 && height > 0 && Number.isFinite(largest)) {
      return [width, height].map((side) => Math.max(1, Math.round(maxSide * (side / largest))));
    }
  }
  return [maxSide, maxSide];
}

async function renderPostscript(url, size) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('PostScript preview is unavailable');
  const source = new Uint8Array(await response.arrayBuffer());
  const dimensions = pageSize(source, size);
  renderer ??= import('@wasm-zoo/ghostscript').then(({ load }) => load()).catch((error) => {
    renderer = undefined;
    throw error;
  });
  const engine = await renderer;
  const output = '/preview.png';
  const input = '/asset.eps';
  const result = await engine.exec([
    '-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-dFIXEDMEDIA', '-dEPSFitPage',
    '-dFirstPage=1', '-dLastPage=1', '-sDEVICE=pngalpha', '-r72',
    '-g' + dimensions.join('x'), '-sOutputFile=' + output, input,
  ], { files: [{ name: input, data: source }], outputs: [output], timeoutMs: 6500 });
  const data = result.files[0]?.data;
  if (!data?.length || data.length > 16 * 1024 * 1024) throw new Error('Invalid PostScript preview');
  return new Blob([data], { type: 'image/png' });
}

function requestBitmap(url, size) {
  const key = JSON.stringify([url, size]);
  const cached = pngCache.get(key);
  if (cached) return cached;
  const bitmap = new Promise((resolve, reject) => {
    const job = { run: () => renderPostscript(url, size), resolve, reject };
    if (size > 500) pendingRenders.unshift(job);
    else pendingRenders.push(job);
    renderNext();
  });
  pngCache.set(key, bitmap);
  if (pngCache.size > 20) pngCache.delete(pngCache.keys().next().value);
  bitmap.catch(() => { if (pngCache.get(key) === bitmap) pngCache.delete(key); });
  return bitmap;
}

export function usePostscriptPreview(asset, library, size, enabled) {
  const url = enabled && postscriptFormats.has(asset.extension)
    ? apiUrl('postscript-preview-source', assetParams(asset, library)) : null;
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!url) return;
    let active = true;
    let objectUrl;
    requestBitmap(url, size).then((data) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(data);
      setResult({ url, size, objectUrl });
    }).catch(() => { if (active) setResult({ url, size }); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, size]);

  const current = url && result?.url === url && result.size === size ? result : null;
  return { pending: Boolean(url && !current), source: current?.objectUrl };
}
