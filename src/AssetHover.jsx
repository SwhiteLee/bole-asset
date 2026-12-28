import { useEffect, useRef, useState } from 'react';
import { apiUrl } from './api';
import { assetParams, mightBeSequence, useLightPreview, useMediaPlayback, useSequenceFrames, useSequenceManifest } from './MediaPlayback';
import ModelViewer from './ModelViewer';
import { isModelAsset } from './modelPreview';

export function hoverKind(asset) {
  if (isModelAsset(asset)) return 'model';
  if (mightBeSequence(asset)) return 'sequence';
  if (asset.extension === 'GIF') return 'gif';
  if (asset.kind === 'video' || asset.kind === 'audio') return asset.kind;
  return null;
}

function HoverMedia({ mimeKind, source, onError }) {
  const [playing, setPlaying] = useState(false);
  const { element, onPlay, blocked } = useMediaPlayback(source);
  const audio = mimeKind === 'audio';
  const Player = audio ? 'audio' : 'video';

  return (
    <><Player
      ref={element}
      className={audio ? 'hover-audio' : 'hover-picture'}
      data-playing={playing}
      loop
      playsInline
      preload="none"
      onPlay={onPlay}
      onPlaying={() => setPlaying(true)}
      onPause={() => setPlaying(false)}
      onWaiting={() => setPlaying(false)}
      onError={() => { setPlaying(false); onError(); }}
    />{blocked && <span className="hover-generating">点击预览后播放</span>}</>
  );
}

function HoverGif({ source }) {
  const [ready, setReady] = useState(false);
  const image = useRef(null);
  useEffect(() => {
    const node = image.current;
    return () => node.removeAttribute('src');
  }, []);
  return <img ref={image} className="hover-picture" data-playing={ready} src={source} alt=""
    onLoad={() => setReady(true)} onError={() => setReady(false)} />;
}

function HoverFrames({ asset, library, frames }) {
  const firstIndex = Math.max(0, frames.findIndex((frame) => frame.name === asset.name));
  const player = useSequenceFrames({ asset, library, frames, firstIndex, size: 'hover', fps: 18 });
  return player.renderFrames();
}

function HoverSequence({ asset, library }) {
  const manifest = useSequenceManifest(asset, library);
  return manifest?.result && <HoverFrames asset={asset} library={library} frames={manifest.result.frames} />;
}

export default function AssetHover({ asset, library, kind }) {
  const [fallback, setFallback] = useState(false);
  const original = apiUrl('media', assetParams(asset, library));
  const light = useLightPreview(asset, library, kind === 'video' || kind === 'audio');
  const source = fallback || light?.status === 'unavailable' ? original : light?.source;
  return (
    <span className="asset-hover" aria-hidden="true">
      {kind === 'model' ? <ModelViewer asset={asset} library={library} compact autoRotate loadingText="读取中" /> :
        kind === 'sequence' ? <HoverSequence asset={asset} library={library} /> :
        kind === 'gif' ? <HoverGif source={original} /> :
          source ? <HoverMedia key={source} mimeKind={kind} source={source} onError={() => setFallback(true)} /> :
            kind === 'video' && <span className="hover-generating">正在生成预览</span>}
    </span>
  );
}
