import { useEffect, useRef, useState } from 'react';
import { apiUrl, requestJson } from './api';

const frameExtensions = new Set(['PNG', 'JPG', 'JPEG', 'WEBP', 'TIF', 'TIFF', 'TGA', 'BMP', 'AVIF']);

export function mightBeSequence(asset, includeUnmerged = false) {
  return (includeUnmerged || !asset.sequenceDisabled) && (Boolean(asset.frameCount) ||
    (frameExtensions.has(asset.extension) && /[0-9]/.test(asset.name.slice(0, asset.name.lastIndexOf('.')))));
}

export function assetParams(asset, library, options = {}) {
  const source = asset.library ?? library;
  const rawPath = typeof asset.path === 'string' ? asset.path : '';
  // Collection entries created by older builds could retain Windows separators
  // or a leading separator. Keep every API request in the same relative format
  // as the browse endpoint returns.
  const path = rawPath.replaceAll('\\', '/').replace(/^\/+/, '')
    .split('/').filter((part) => part && part !== '.').join('/');
  return { path, library: source?.key ?? '', libraryId: source?.id ?? '', ...options };
}

export function useMediaPlayback(source) {
  const element = useRef(null);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const node = element.current;
    if (!source || !node) return undefined;
    let mounted = true;
    setBlocked(false);
    node.src = source;
    node.play().catch((error) => {
      if (mounted && error.name === 'NotAllowedError') setBlocked(true);
    });
    return () => {
      mounted = false;
      node.pause();
      node.removeAttribute('src');
      node.load();
    };
  }, [source]);

  return { element, blocked, onPlay: () => setBlocked(false) };
}

export function useLightPreview(asset, library, enabled = true) {
  const [current, setCurrent] = useState(null);
  const { path, library: libraryKey, libraryId } = assetParams(asset, library);
  const key = JSON.stringify([path, libraryKey, libraryId]);

  useEffect(() => {
    if (!enabled) {
      setCurrent(null);
      return undefined;
    }
    const controller = new AbortController();
    const deadline = Date.now() + 45000;
    let timer;

    async function check() {
      try {
        const params = { path, library: libraryKey, libraryId };
        const result = await requestJson('light-preview', { params, signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.status === 'ready') {
          setCurrent({ key, ...result, source: apiUrl('media', { ...params, mode: 'light' }) });
        } else if (Date.now() < deadline && (result.status === 'queued' || result.status === 'busy')) {
          timer = setTimeout(check, result.status === 'busy' ? 2200 : 850);
        } else {
          setCurrent({ key, status: 'unavailable' });
        }
      } catch {
        if (!controller.signal.aborted) setCurrent({ key, status: 'unavailable' });
      }
    }

    check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [enabled, key, path, libraryKey, libraryId]);

  return enabled && current?.key === key ? current : null;
}

export function useSequenceManifest(asset, library, enabled = true) {
  const [sequence, setSequence] = useState(null);
  const { path, library: libraryKey, libraryId } = assetParams(asset, library);
  const key = JSON.stringify([path, libraryKey, libraryId]);
  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    requestJson('sequence', { params: { path, library: libraryKey, libraryId }, signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setSequence({ key, result });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSequence({ key, unavailable: true });
      });
    return () => controller.abort();
  }, [enabled, key, path, libraryKey, libraryId]);
  return sequence?.key === key ? sequence : null;
}

export function useSequenceFrames({ asset, library, frames, fps, size, firstIndex = 0 }) {
  const [index, setIndex] = useState(firstIndex);
  const [playing, setPlaying] = useState(true);
  const [status, setStatus] = useState(new Map());
  const nodes = useRef(new Map());
  const following = (index + 1) % frames.length;
  const folder = asset.path.slice(0, asset.path.lastIndexOf('/') + 1);
  const neighbors = size === 'hover' ? [0, 1] : [-1, 0, 1, 2];
  const needed = neighbors.map((offset) => (index + frames.length + offset) % frames.length);
  const resident = [...new Set([...status.keys(), ...needed])];
  const cacheLimit = size === 'hover' ? 24 : 12;

  useEffect(() => {
    if (!playing) return undefined;
    let timer;
    function tick() {
      const image = nodes.current.get(following);
      if (image?.complete) {
        setIndex(following);
        if (!image.naturalWidth) setPlaying(false);
      } else {
        timer = setTimeout(tick, 25);
      }
    }
    timer = setTimeout(tick, Math.round(1000 / fps));
    return () => clearTimeout(timer);
  }, [fps, following, playing]);

  function goto(next) {
    setPlaying(false);
    setIndex(next);
  }

  function mark(position, value) {
    setStatus((previous) => {
      const next = new Map(previous);
      next.delete(position);
      next.set(position, value);
      if (next.size > cacheLimit) next.delete(next.keys().next().value);
      return next;
    });
  }

  function renderFrames(style) {
    return resident.map((position) => {
      const frame = frames[position];
      const hidden = position !== index || !status.get(position)?.width;
      return <img key={frame.name}
        ref={(node) => { if (node) nodes.current.set(position, node); else nodes.current.delete(position); }}
        className="sequence-frame" draggable={false}
        src={apiUrl('preview', assetParams(asset, library, { path: folder + frame.name, size }))}
        alt={frame.name} hidden={hidden} style={style}
        onLoad={({ currentTarget: node }) => mark(position, { width: node.naturalWidth, height: node.naturalHeight })}
        onError={() => mark(position, { error: true })} />;
    });
  }

  return { index, playing, setPlaying, goto, status: status.get(index), renderFrames };
}
