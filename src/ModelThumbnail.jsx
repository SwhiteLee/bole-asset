import { useEffect, useRef, useState } from 'react';
import { CodeSandboxOutlined } from '@ant-design/icons';
import * as THREE from 'three';
import { useCollections } from './collections';
import { apiUrl } from './api';
import { assetParams } from './MediaPlayback';
import { frameModel, readModel, releaseObject } from './modelScene';

const snapshots = new Map();
const jobs = new Map();
const pending = [];
let active = 0;
let renderer;
let idleTimer;

function remember(key, image) {
  snapshots.delete(key);
  snapshots.set(key, image);
  if (snapshots.size > 48) snapshots.delete(snapshots.keys().next().value);
}

function visiblePixels(ctx) {
  const pixels = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height).data;
  let visible = 0;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] > 10 && ++visible >= 12) return true;
  }
  return false;
}

async function decode(blob) {
  if (blob.type !== 'image/png' || !blob.size || blob.size > 8 * 1024 * 1024) return '';
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return visiblePixels(ctx) ? canvas.toDataURL() : '';
  } finally { bitmap.close(); }
}

// Share one offscreen WebGL context. Never mount the renderer in a card.
function snapshot(model) {
  clearTimeout(idleTimer);
  if (!renderer || renderer.getContext().isContextLost()) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setSize(512, 384, false);
    renderer.setClearColor(0, 0);
  }
  idleTimer = setTimeout(() => {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer = null;
  }, 20000);
  const { scene, camera, fit } = frameModel(model, 4 / 3, false);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  try {
    for (const view of ['angle', 'back', 'side', 'top']) {
      fit(view);
      renderer.render(scene, camera);
      ctx.clearRect(0, 0, 512, 384);
      ctx.drawImage(renderer.domElement, 0, 0);
      if (visiblePixels(ctx)) return canvas.toDataURL();
    }
    throw new Error('空白快照');
  } finally {
    renderer.renderLists.dispose();
  }
}

function display(job, image) {
  if (job.controller.signal.aborted) return;
  if (image) remember(job.id, image);
  for (const callback of job.listeners) callback(image);
}

async function thumbnail(job) {
  const { key, params, controller: { signal } } = job;
  if (snapshots.has(job.id)) return display(job, snapshots.get(job.id));
  try {
    const response = await fetch(key, { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]), cache: 'no-store' });
    if (response.status === 200) {
      const image = await decode(await response.blob());
      if (image) return display(job, image);
    }
  } catch { signal.throwIfAborted(); }
  const { object, missing } = await readModel(params, signal);
  let image;
  try {
    signal.throwIfAborted();
    image = snapshot(object);
  } finally { releaseObject(object); }
  // Render immediately. A slow or refused cache write must never hide a good image.
  display(job, image);
  if (job.canEdit && !missing) {
    const png = atob(image.slice(image.indexOf(',') + 1));
    const body = Uint8Array.from(png, (ch) => ch.charCodeAt(0));
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const saved = await fetch(key, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body,
          signal: AbortSignal.timeout(8000) });
        if (saved.ok || saved.status < 500) break;
      } catch { /* keep the in-memory thumbnail */ }
      if (!attempt) await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
}

function pump() {
  while (active < 2 && pending.length) {
    const job = pending.shift();
    if (job.controller.signal.aborted) continue;
    active++;
    thumbnail(job).catch(() => {
      if (!snapshots.has(job.id)) display(job, '');
    }).finally(() => {
      active--;
      if (jobs.get(job.id) === job) jobs.delete(job.id);
      pump();
    });
  }
}

function subscribe(id, key, params, canEdit, callback) {
  if (snapshots.has(id)) { callback(snapshots.get(id)); return; }
  let job = jobs.get(id);
  if (!job) {
    job = { id, key, params, canEdit, listeners: new Set(), controller: new AbortController() };
    jobs.set(id, job);
    pending.push(job);
  }
  job.listeners.add(callback);
  pump();
  return () => {
    job.listeners.delete(callback);
    if (!job.listeners.size && jobs.get(id) === job) {
      jobs.delete(id);
      job.controller.abort();
    }
  };
}

export default function ModelThumbnail({ asset, library }) {
  const root = useRef(null);
  const { canEdit } = useCollections();
  const { path, library: libraryKey, libraryId } = assetParams(asset, library);
  const key = apiUrl('model-thumbnail', { path, library: libraryKey, libraryId, cacheVersion: 4 });
  const id = key + ':' + (asset.modelVersion || '');
  const [result, setResult] = useState(null);
  useEffect(() => {
    let cancel;
    let retry = 0;
    let timer;
    const load = () => {
      cancel = subscribe(id, key, { path, library: libraryKey, libraryId }, canEdit, (image) => {
        if (!image && retry++ < 1) timer = window.setTimeout(load, 2500);
        setResult({ id, image });
      });
    };
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, { rootMargin: '320px' });
    observer.observe(root.current);
    return () => { observer.disconnect(); clearTimeout(timer); cancel?.(); };
  }, [id, key, path, libraryKey, libraryId, canEdit]);
  const image = result?.id === id && result.image;
  return <span ref={root} className="model-thumbnail">
    {image ? <img className="model-viewer-snapshot" src={image} alt={asset.name}
      onError={() => { snapshots.delete(id); setResult(null); }} />
      : <span className="model-viewer-placeholder"><CodeSandboxOutlined aria-hidden="true" /></span>}
  </span>;
}
