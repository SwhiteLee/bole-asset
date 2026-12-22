import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CloseOutlined, DownloadOutlined, HeartFilled, HeartOutlined, LeftOutlined, MinusOutlined,
  PauseOutlined, PlayCircleOutlined, PlusOutlined, RightOutlined, ShoppingCartOutlined,
} from '@ant-design/icons';
import { Button, ConfigProvider, Modal, Select, Slider, Space, Spin, theme } from 'antd';
import { apiUrl, requestJson } from './api';
import { useAssetDownload } from './AssetDownload';
import AudioWave from './AudioWave';
import { collectionId, useCollections } from './collections';
import { assetParams, mightBeSequence, useLightPreview, useMediaPlayback, useSequenceFrames, useSequenceManifest } from './MediaPlayback';
import { usePostscriptPreview, vectorFormats } from './vectorPreview';
import ModelViewer from './ModelViewer';
import { isModelAsset } from './modelPreview';

const zoomLevels = [.5, .75, 1, 1.25, 1.5, 2, 3, 4];
const darkTheme = {
  inherit: false,
  algorithm: theme.darkAlgorithm,
  token: {
    colorBgContainer: '#232528',
    colorBgElevated: '#222426',
    colorBorder: '#3b3d42',
    colorText: '#f1f1f1',
    colorTextSecondary: '#b9bbbf',
    borderRadius: 4,
    controlHeight: 34,
  },
};

function PreviewMessage({ children, loading = false }) {
  return (
    <div className="preview-message" role="status">
      {loading && <Spin size="small" />}
      <span>{children}</span>
    </div>
  );
}

function ZoomControls({ zoom, onChange }) {
  const index = zoomLevels.indexOf(zoom);
  return (
    <div className="preview-zoom-controls" role="group" aria-label="缩放">
      <Button type="text" aria-label="缩小" icon={<MinusOutlined />} disabled={index === 0}
        onClick={() => onChange(zoomLevels[index - 1])} />
      <Button type="text" aria-label="重置缩放" title="重置缩放" onClick={() => onChange(1)}>
        {Math.round(zoom * 100)}%
      </Button>
      <Button type="text" aria-label="放大" icon={<PlusOutlined />} disabled={index === zoomLevels.length - 1}
        onClick={() => onChange(zoomLevels[index + 1])} />
    </div>
  );
}

function ZoomCanvas({ label, size, zoom, onZoom, children }) {
  const [viewport, setViewport] = useState(null);
  const scroll = useRef(null);
  const drag = useRef(null);
  const anchor = useRef(null);
  const zoomRef = useRef(zoom);

  useEffect(() => {
    const node = scroll.current;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setViewport({ width, height });
    });
    observer.observe(node);

    function wheel(event) {
      if (!event.deltaY) return;
      const image = node.querySelector('img:not([hidden])');
      if (!image?.naturalWidth) return;
      event.preventDefault();
      const next = zoomLevels.indexOf(zoomRef.current) + (event.deltaY < 0 ? 1 : -1);
      if (next < 0 || next >= zoomLevels.length) return;
      const box = image.getBoundingClientRect();
      const fraction = (position, start, length) => Math.max(0, Math.min(1, (position - start) / length));
      anchor.current = {
        x: event.clientX, y: event.clientY,
        left: fraction(event.clientX, box.left, box.width), top: fraction(event.clientY, box.top, box.height),
      };
      zoomRef.current = zoomLevels[next];
      onZoom(zoomRef.current);
    }

    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', wheel);
      observer.disconnect();
    };
  }, [onZoom]);

  useLayoutEffect(() => {
    zoomRef.current = zoom;
    const point = anchor.current;
    anchor.current = null;
    if (!point) return;
    const node = scroll.current;
    const box = node.querySelector('img:not([hidden])')?.getBoundingClientRect();
    if (!box) return;
    node.scrollLeft += box.left + point.left * box.width - point.x;
    node.scrollTop += box.top + point.top * box.height - point.y;
  }, [zoom]);

  const width = size?.width && viewport
    ? Math.min(size.width, viewport.width, viewport.height * size.width / size.height) * zoom
    : undefined;

  function startPan(event) {
    const node = event.currentTarget;
    if (event.button !== 0 || (node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight)) return;
    drag.current = { x: event.clientX, y: event.clientY, left: node.scrollLeft, top: node.scrollTop };
    node.setPointerCapture(event.pointerId);
  }

  function pan(event) {
    if (!drag.current) return;
    const { x, y, left, top } = drag.current;
    event.currentTarget.scrollLeft = left + x - event.clientX;
    event.currentTarget.scrollTop = top + y - event.clientY;
  }

  return (
    <div className="preview-image-scroll" ref={scroll} tabIndex={0} aria-label={label}
      data-zoomed={zoom > 1} onPointerDown={startPan} onPointerMove={pan}
      onLostPointerCapture={() => { drag.current = null; }}>
      <div className="preview-image-center">
        {children(width)}
      </div>
    </div>
  );
}

function ImageViewer({ asset, library, controls }) {
  const [zoom, setZoom] = useState(1);
  const [imageSize, setImageSize] = useState(null);
  const [failed, setFailed] = useState(false);
  const [animated, setAnimated] = useState(asset.extension === 'GIF');
  const psd = ['PSD', 'PSB'].includes(asset.extension);
  const vector = vectorFormats.has(asset.extension);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const fallback = usePostscriptPreview(asset, library, 1920, failed);
  const unavailable = failed && !fallback.pending && (!fallback.source || fallbackFailed);
  const source = animated ? apiUrl('media', assetParams(asset, library))
    : fallback.source ?? apiUrl('preview', assetParams(asset, library, { size: 'large' }));
  let failure = '暂时无法读取这张图片。';
  if (psd) failure = '此 PSD 无法生成预览。可在同一目录提供同名 .preview.png。';
  if (vector) {
    failure = asset.extension === 'AI' ? '无法预览此 AI 文件。可在 Illustrator 中勾选「创建 PDF 兼容文件」后重新保存。'
      : '无法预览此文件。可在同一目录提供同名 .preview.png。';
  }

  return (
    <div className="preview-media-stack">
      {unavailable ? <PreviewMessage>{failure}</PreviewMessage> : fallback.pending
        ? <PreviewMessage loading>正在生成预览</PreviewMessage>
        : (
        <ZoomCanvas label="图片画布" size={imageSize} zoom={zoom} onZoom={setZoom}>
          {(width) => <>
            {!imageSize && <PreviewMessage loading>正在加载图片</PreviewMessage>}
            <img className="preview-photo" src={source} alt={asset.name}
              draggable={false} style={imageSize ? { width } : { visibility: 'hidden', width: 1, height: 1 }}
              onLoad={({ currentTarget }) => setImageSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
              onError={() => {
                if (animated) setAnimated(false);
                else if (fallback.source) setFallbackFailed(true);
                else setFailed(true);
              }} />
          </>}
        </ZoomCanvas>
      )}
      <div className="preview-tools">
        {imageSize && !unavailable && <ZoomControls zoom={zoom} onChange={setZoom} />}
        {psd && !failed && <span className="preview-detail">合成预览</span>}
        {controls}
      </div>
    </div>
  );
}

function MediaViewer({ asset, library }) {
  const [mode, setMode] = useState('original');
  const [aspectRatio, setAspectRatio] = useState(null);
  const [playing, setPlaying] = useState(false);
  const audio = asset.kind === 'audio';
  const light = useLightPreview(asset, library, mode === 'light');
  const source = mode === 'original' ? apiUrl('media', assetParams(asset, library)) : light?.source;
  const { element, blocked, onPlay } = useMediaPlayback(source);
  const Player = audio ? 'audio' : 'video';

  function updateAspectRatio({ currentTarget: video }) {
    if (video.videoWidth && video.videoHeight) setAspectRatio(video.videoWidth / video.videoHeight);
  }

  if (mode === 'light' && !light) return <PreviewMessage loading>正在生成轻量预览</PreviewMessage>;
  if (mode === 'failed' || light?.status === 'unavailable') return <PreviewMessage>
    {audio ? '此音频暂时无法播放。' : '此视频暂时无法播放。'}
    <Button size="small" onClick={() => setMode('original')}>重试播放</Button>
  </PreviewMessage>;

  return (
    <div className={audio ? 'preview-audio-stage' : 'preview-video-stage'}
      style={aspectRatio ? { '--preview-video-ratio': aspectRatio } : undefined}>
      {audio && <AudioWave />}
      <Player ref={element} aria-label={asset.name} controls playsInline preload="metadata" controlsList="nodownload"
        data-playing={playing} onLoadedMetadata={audio ? undefined : updateAspectRatio}
        onResize={audio ? undefined : updateAspectRatio} onPlay={onPlay}
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onWaiting={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onError={() => { setPlaying(false); setMode(mode === 'original' ? 'light' : 'failed'); }} />
      {light?.source && <span className="light-preview-label">轻量预览 · 最多 {light.maxSeconds} 秒</span>}
      {blocked && <Button className="preview-play-prompt" onClick={() => element.current?.play().catch(() => {})}
        icon={<PlayCircleOutlined />}>播放{audio ? '音频' : '视频'}</Button>}
    </div>
  );
}

function TextViewer({ asset, library }) {
  const [encoding, setEncoding] = useState('auto');
  const [content, setContent] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [copied, setCopied] = useState('');
  const current = content?.encoding === encoding ? content : null;

  useEffect(() => {
    const controller = new AbortController();
    requestJson('text-preview', { params: assetParams(asset, library, { encoding }), signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setContent({ encoding, result });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setContent({ encoding, error: error.code || 'share_unavailable' });
      });
    return () => controller.abort();
  }, [asset, library, encoding]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(current.result.text);
      setCopied('已复制');
    } catch {
      setCopied('未复制，可选中后手动复制');
    }
  }

  return (
    <div className="preview-media-stack">
      {!current && <PreviewMessage loading>正在读取文本</PreviewMessage>}
      {current?.error && <PreviewMessage>
        {current.error === 'invalid_encoding' ? '无法用此编码读取，请切换编码。' : '暂时无法读取这份文本。'}
      </PreviewMessage>}
      {current?.result && (
        <div className="preview-text-stage" tabIndex={0} aria-label="文本内容" data-preview-surface>
          <div className="preview-text-lines" style={{ fontSize: 14 * zoom }}>
            {current.result.text.split('\n').map((line, index) => (
              <div className="preview-text-line" key={index}>
                <span className="preview-line-number" aria-hidden="true">{index + 1}</span>
                <span>{line || ' '}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="preview-tools">
        <Select aria-label="文本编码" size="small" className="preview-encoding"
          value={encoding} onChange={(value) => { setEncoding(value); setCopied(''); }}
          options={[
            { value: 'auto', label: '自动识别' },
            { value: 'utf-8-sig', label: 'UTF-8' },
            { value: 'utf-16', label: 'UTF-16' },
            { value: 'gb18030', label: 'GB18030' },
          ]} />
        {current?.result && <>
          <ZoomControls zoom={zoom} onChange={setZoom} />
          <Button onClick={copy}>复制文本</Button>
          <span className="preview-detail" role="status">
            {[current.result.encoding.toUpperCase(), current.result.truncated ? '仅显示开头' : '', copied].filter(Boolean).join(' · ')}
          </span>
        </>}
      </div>
    </div>
  );
}

function SequenceViewer({ asset, library, sequence, onSingleFrame }) {
  const { frames, missing, limited } = sequence;
  const [fps, setFps] = useState(24);
  const [zoom, setZoom] = useState(1);
  const { index, playing, setPlaying, goto, status, renderFrames } = useSequenceFrames({
    asset, library, frames, fps, size: 'frame',
    firstIndex: Math.max(0, frames.findIndex((frame) => frame.name === asset.name)),
  });
  const current = frames[index];
  const folder = asset.path.slice(0, asset.path.lastIndexOf('/') + 1);

  return (
    <div className="preview-media-stack">
      <ZoomCanvas label="序列帧画布" size={status} zoom={zoom} onZoom={setZoom}>
        {(width) => <>
          {renderFrames({ width })}
          {status?.error && <PreviewMessage>第 {current.number} 帧暂时无法读取。</PreviewMessage>}
          {!status && <PreviewMessage loading>正在加载第 {current.number} 帧</PreviewMessage>}
        </>}
      </ZoomCanvas>
      <div className="preview-sequence-controls">
        <Space.Compact>
          <Button aria-label="上一帧" icon={<LeftOutlined />} disabled={index === 0} onClick={() => goto(index - 1)} />
          <Button aria-label={playing ? '暂停序列帧' : '播放序列帧'}
            icon={playing ? <PauseOutlined /> : <PlayCircleOutlined />} onClick={() => setPlaying(!playing)} />
          <Button aria-label="下一帧" icon={<RightOutlined />} disabled={index === frames.length - 1} onClick={() => goto(index + 1)} />
        </Space.Compact>
        <Slider ariaLabelForHandle="序列帧进度" className="preview-sequence-slider"
          min={0} max={frames.length - 1} value={index} onChange={goto}
          tooltip={{ formatter: (position) => frames[position]?.name }} />
        <span className="preview-detail">{index + 1} / {frames.length} 帧</span>
        <Select aria-label="帧率" size="small" value={fps} onChange={setFps}
          options={[12, 24, 30].map((value) => ({ value, label: value + ' fps' }))} />
      </div>
      <div className="preview-tools">
        <ZoomControls zoom={zoom} onChange={setZoom} />
        <span className="preview-detail">
          {current.name}{missing > 0 ? ' · 缺 ' + missing + ' 帧' : ''}{limited ? ' · 目录较大，仅检查前 2,000 项' : ''}
        </span>
        <Button size="small" onClick={() => onSingleFrame({ name: current.name, path: folder + current.name })}>
          查看当前帧
        </Button>
      </div>
    </div>
  );
}

function VisualPreview({ asset, library }) {
  const [singleFrame, setSingleFrame] = useState(null);
  const [showSingle, setShowSingle] = useState(false);
  const sequence = useSequenceManifest(asset, library, mightBeSequence(asset));
  const selected = singleFrame ? { ...asset, ...singleFrame } : asset;

  if (!asset.sequenceDisabled && asset.frameCount && !sequence) return <PreviewMessage loading>正在读取序列帧</PreviewMessage>;
  if (!showSingle && sequence?.result) {
    return <SequenceViewer asset={selected} library={library} sequence={sequence.result}
      onSingleFrame={(frame) => { setSingleFrame(frame); setShowSingle(true); }} />;
  }
  return <ImageViewer key={selected.path} asset={selected} library={library} controls={sequence?.result && (
    <Button size="small" onClick={() => setShowSingle(false)}>查看序列帧 · {sequence.result.frames.length} 帧</Button>
  )} />;
}

function PreviewContent({ asset, library }) {
  if (isModelAsset(asset)) return <ModelViewer asset={asset} library={library} controls />;
  if (asset.kind === 'video' || asset.kind === 'audio') return <MediaViewer asset={asset} library={library} />;
  if (asset.kind === 'text') return <TextViewer asset={asset} library={library} />;
  if (asset.preview) return <VisualPreview asset={asset} library={library} />;
  return <PreviewMessage>{asset.extension ? '暂未提供 ' + asset.extension + ' 格式的网页预览。' : '此文件暂无网页预览。'}</PreviewMessage>;
}

export default function AssetPreview({ asset, library, position, total, category, onClose, onMove,
  canPrevious, canNext, navigating, navigationError }) {
  const close = useRef(null);
  const backdropStart = useRef(null);
  const store = useCollections();
  const download = useAssetDownload();
  const title = asset?.sequenceName || asset?.name;
  const source = asset?.library ?? library;
  const id = asset && source ? collectionId(asset, source) : null;
  const favorite = store.favoriteIds.has(id);
  const inCart = store.cartIds.has(id);
  const favoriteText = favorite ? '取消收藏' : '收藏';
  const cartText = inCart ? '移出购物车' : '添加到购物车';

  function isBlank(event) {
    return event.target instanceof Element && event.currentTarget.contains(event.target)
      && !event.target.closest('img, video, audio, button, .ant-select, .ant-slider, [data-preview-surface]');
  }

  function startBackdrop(event) {
    backdropStart.current = event.button === 0 && isBlank(event) ? { x: event.clientX, y: event.clientY } : null;
  }

  function closeFromBackdrop(event) {
    const start = backdropStart.current;
    backdropStart.current = null;
    if (start && isBlank(event) && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) onClose();
  }

  function keyboard(event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented
      || event.target.closest('input, textarea, select, video, audio, [role="slider"], [contenteditable="true"]')) return;
    if (event.key === 'ArrowLeft' && canPrevious) {
      event.preventDefault();
      onMove(-1);
    }
    if (event.key === 'ArrowRight' && canNext) {
      event.preventDefault();
      onMove(1);
    }
  }

  return (
    <ConfigProvider theme={darkTheme} button={{ autoInsertSpace: false }} wave={{ disabled: true }}>
      <Modal title={title}
        className="asset-preview" rootClassName="asset-preview-root" width="100vw" open={Boolean(asset)}
        onCancel={onClose} footer={null} closable={false} destroyOnHidden mask={{ closable: true }}
        transitionName="asset-preview-fade"
        afterOpenChange={(open) => { if (open) close.current?.focus({ preventScroll: true }); }}>
        {asset && <div className="preview-shell" onKeyDown={keyboard}
          onPointerDownCapture={startBackdrop} onClick={closeFromBackdrop}>
          <div className="preview-header">
            <div className="preview-heading">
              <strong title={asset.name}>{title}</strong>
              <span>{category}{asset.extension ? ' · ' + asset.extension : ''}</span>
            </div>
            <span className="preview-position" aria-live="polite">{position} / {total}</span>
            <Space size={8}>
              {source && <Button aria-label="下载" title="下载" type="text" icon={<DownloadOutlined />}
                onClick={() => download([{ asset, library: source }])} />}
              {id && store.canEdit && <>
                <Button aria-label={favoriteText} title={favoriteText} aria-pressed={favorite}
                  type="text" icon={favorite ? <HeartFilled /> : <HeartOutlined />} disabled={store.busy}
                  onClick={() => store.toggleFavorite(asset, source)} />
                <Button aria-label={cartText} title={cartText} aria-pressed={inCart} type="text" icon={<ShoppingCartOutlined />}
                  disabled={store.busy} onClick={() => store.toggleCart(asset, source)} />
              </>}
              <Button ref={close} aria-label="关闭预览" title="关闭预览（Esc）" type="text" icon={<CloseOutlined />} onClick={onClose} />
            </Space>
          </div>
          <div className="preview-main">
            <Button className="preview-step" aria-label="上一个素材" title="上一个素材（←）" type="text"
              disabled={!canPrevious || navigating} icon={<LeftOutlined />} onClick={() => onMove(-1)} />
            <div className="preview-content">
              <PreviewContent key={(asset.library?.id ?? library.id) + ':' + asset.id} asset={asset} library={library} />
              {navigating && <div className="preview-navigation-status" role="status"><Spin size="small" /> 正在读取素材</div>}
              {navigationError && <div className="preview-navigation-status" role="status">无法读取相邻素材，请重试。</div>}
            </div>
            <Button className="preview-step" aria-label="下一个素材" title="下一个素材（→）" type="text"
              disabled={!canNext || navigating} icon={<RightOutlined />} onClick={() => onMove(1)} />
          </div>
        </div>}
      </Modal>
    </ConfigProvider>
  );
}
