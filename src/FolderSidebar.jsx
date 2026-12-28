import { useEffect, useRef, useState } from 'react';
import { Layout } from 'antd';
import FolderTree from './FolderTree';

const widthKey = 'react-antd-asset-gallery:folder-tree-width';
const minWidth = 160;
const maxWidth = 480;
const defaultWidth = 244;

function readWidth() {
  try {
    const saved = Number(localStorage.getItem(widthKey));
    if (Number.isInteger(saved) && saved >= minWidth && saved <= maxWidth) return saved;
  } catch {
    // 浏览器限制存储时仍可以调整宽度。
  }
  return defaultWidth;
}

function availableWidth() {
  return Math.max(minWidth, Math.min(maxWidth, Math.floor(window.innerWidth * 0.45)));
}

export default function FolderSidebar({ library, folder, selected, onOpen }) {
  const [width, setWidth] = useState(readWidth);
  const [limit, setLimit] = useState(availableWidth);
  const [dragging, setDragging] = useState(false);
  const drag = useRef(null);
  const visibleWidth = Math.min(width, limit);

  useEffect(() => {
    const onResize = () => setLimit(availableWidth());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (dragging) return;
    try {
      localStorage.setItem(widthKey, width);
    } catch {
      // 当前页面仍可使用调整后的宽度。
    }
  }, [width, dragging]);

  function resize(nextWidth) {
    setWidth(Math.max(minWidth, Math.min(limit, Math.round(nextWidth))));
  }

  function startDrag(event) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointer: event.pointerId, x: event.clientX, width: visibleWidth };
    setDragging(true);
  }

  function moveDrag(event) {
    const start = drag.current;
    if (event.pointerId === start?.pointer) resize(start.width + event.clientX - start.x);
  }

  function finishDrag(event) {
    if (event.pointerId !== drag.current?.pointer) return;
    drag.current = null;
    setDragging(false);
  }

  function resizeWithKeys(event) {
    const widths = {
      ArrowLeft: visibleWidth - 16,
      ArrowRight: visibleWidth + 16,
      Home: minWidth,
      End: limit,
    };
    if (!Object.hasOwn(widths, event.key)) return;
    event.preventDefault();
    resize(widths[event.key]);
  }

  return (
    <Layout.Sider className="gallery-sidebar" theme="light" width={visibleWidth}>
      <FolderTree library={library} folder={folder} selected={selected} onOpen={onOpen} />
      <div className="folder-tree-resizer" data-dragging={dragging} role="separator" tabIndex={0}
        aria-label="文件夹树宽度" aria-orientation="vertical" aria-valuemin={minWidth}
        aria-valuemax={limit} aria-valuenow={visibleWidth} title="拖动调整文件夹树宽度"
        onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={finishDrag}
        onPointerCancel={finishDrag} onLostPointerCapture={finishDrag} onKeyDown={resizeWithKeys} />
    </Layout.Sider>
  );
}
