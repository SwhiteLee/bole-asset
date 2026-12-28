import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { CheckOutlined, DeleteOutlined, DownloadOutlined, FolderOutlined, HeartOutlined, ShoppingCartOutlined } from '@ant-design/icons';
import { Button, Dropdown, Flex, Switch, Typography } from 'antd';
import { useAssetDownload } from './AssetDownload';

export function useBatchSelection(scope, enabled, escapeEnabled) {
  const [batchMode, setBatchMode] = useState(false);
  const [selection, setSelection] = useState(() => ({ scope, ids: new Set() }));
  const [rectangle, setRectangle] = useState(null);
  const gesture = useRef(null);
  const ignoreClick = useRef(false);
  const ids = selection.scope === scope ? selection.ids : new Set();
  if (selection.scope !== scope) setSelection({ scope, ids });

  function clear() {
    setSelection({ scope, ids: new Set() });
  }

  function changeMode(checked) {
    setBatchMode(checked);
    if (!checked) clear();
  }

  const handleEscape = useEffectEvent((event, cancel) => {
    if (!enabled || !escapeEnabled || event.key !== 'Escape' || event.defaultPrevented ||
      event.isComposing || event.target.closest?.('[role="dialog"], .ant-dropdown, [aria-expanded="true"]') ||
      (!batchMode && !ids.size && !gesture.current?.moved)) return;
    event.preventDefault();
    if (gesture.current?.moved) ignoreClick.current = true;
    cancel();
    changeMode(false);
  });

  useEffect(() => {
    let frame = 0;
    const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

    function draw(allowScroll = true) {
      frame = 0;
      const drag = gesture.current;
      if (!drag?.moved) return;
      const { container, x, y } = drag;
      const { left, top } = container.getBoundingClientRect();
      const right = left + container.clientWidth;
      const bottom = top + container.clientHeight;
      const oldScroll = container.scrollTop;
      if (allowScroll && y !== drag.startY) {
        if (y < top + 24) container.scrollTop -= Math.min(20, top + 24 - y);
        if (y > bottom - 24) container.scrollTop += Math.min(20, y - bottom + 24);
      }
      const anchorY = top + drag.contentY - container.scrollTop;
      const currentX = clamp(x, left, right);
      const currentY = clamp(y, top, bottom);
      const box = {
        left: Math.min(drag.startX, currentX), right: Math.max(drag.startX, currentX),
        top: Math.min(anchorY, currentY), bottom: Math.max(anchorY, currentY),
      };
      const visibleTop = clamp(box.top, top, bottom);
      setRectangle({ left: box.left, top: visibleTop, width: box.right - box.left,
        height: clamp(box.bottom, top, bottom) - visibleTop });

      const next = new Set(drag.ids);
      container.querySelectorAll('[data-selection-id]').forEach((card) => {
        const bounds = card.getBoundingClientRect();
        if (bounds.left < box.right && bounds.right > box.left && bounds.top < box.bottom && bounds.bottom > box.top) {
          next.add(card.dataset.selectionId);
        }
      });
      setSelection((previous) => previous.scope === scope && previous.ids.size === next.size &&
        [...next].every((id) => previous.ids.has(id)) ? previous : { scope, ids: next });
      if (container.scrollTop !== oldScroll) schedule();
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(() => draw());
    }

    function move(event) {
      const drag = gesture.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      if (!drag.moved && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) >= 5) {
        drag.moved = true;
        setBatchMode(true);
      }
      if (drag.moved) schedule();
    }

    function cancel() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (gesture.current) delete gesture.current.container.dataset.dragSelecting;
      gesture.current = null;
      setRectangle(null);
    }

    function finish(event) {
      const drag = gesture.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (drag.moved) {
        ignoreClick.current = true;
        if (frame) cancelAnimationFrame(frame);
        draw(false);
      }
      cancel();
    }

    const escape = (event) => handleEscape(event, cancel);
    window.addEventListener('keydown', escape);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    return () => {
      cancel();
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
    };
  }, [scope, enabled]);

  return {
    ids,
    batchMode,
    clear,
    rectangle,
    dragEvents: {
      onPointerDown(event) {
        ignoreClick.current = false;
        if (!enabled || event.button !== 0 || (!event.ctrlKey && !event.metaKey) ||
          event.target.closest('button:not(.asset-cover), a, input, textarea, select')) return;
        const container = event.currentTarget;
        const { left, top } = container.getBoundingClientRect();
        const { clientX: x, clientY: y, pointerId } = event;
        if (x >= left + container.clientWidth) return;
        container.dataset.dragSelecting = 'true';
        gesture.current = { container, ids, pointerId, x, y, startX: x, startY: y,
          contentY: y - top + container.scrollTop, moved: false };
      },
      onDragStart(event) {
        if (gesture.current) event.preventDefault();
      },
      onClickCapture(event) {
        if (!ignoreClick.current || !event.detail) return;
        ignoreClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
    },
    onChange: changeMode,
    forCard(id) {
      if (!enabled) return undefined;
      const selected = ids.has(id);
      return {
        id,
        batchMode,
        selected,
        indicator: (batchMode || selected) && <span className="selection-mark" aria-hidden="true">
          {selected && <CheckOutlined />}
        </span>,
        toggle(event) {
          if (!batchMode && !event.ctrlKey && !event.metaKey) return false;
          setSelection((previous) => {
            const next = new Set(previous.ids);
            if (!next.delete(id)) next.add(id);
            return { scope, ids: next };
          });
          return true;
        },
      };
    },
  };
}

export function SelectionRectangle({ rectangle }) {
  return rectangle && <span className="selection-rectangle" style={rectangle} aria-hidden="true" />;
}

export function BatchSwitch({ selection }) {
  return <label className="batch-toggle">
    <Switch aria-label="批量选择" size="small" checked={selection.batchMode} onChange={selection.onChange} />
    批量
  </label>;
}

export function favoriteGroupAction(store, label, select, { includeUngrouped = false, disabled = false } = {}) {
  const groups = includeUngrouped ? [{ id: '', name: '未分组' }, ...store.groups] : store.groups;
  if (!groups.length) return null;
  return {
    key: 'favorite-group',
    label,
    icon: <FolderOutlined aria-hidden="true" />,
    disabled: store.busy || disabled,
    children: groups.map(({ id, name }) => ({ key: 'group:' + id, label: name, onClick: () => select(id) })),
  };
}

export function useBatchActions(store, selected, page) {
  const download = useAssetDownload();
  const ids = selected.map(({ id }) => id);
  const favorite = page === 'favorites';
  const cart = page === 'cart';
  const noFiles = !selected.some(({ asset }) => asset.kind !== 'folder');
  const groupAction = favoriteGroupAction(store, favorite ? '批量移动到分组' : '批量收藏到分组',
    (groupId) => favorite ? store.groupFavorites(ids, groupId) : store.addSelected(selected, { groupId }),
    { includeUngrouped: favorite, disabled: noFiles });
  const items = [];
  if (!favorite) {
    items.push({
      key: 'favorite', label: '批量收藏', icon: <HeartOutlined aria-hidden="true" />,
      disabled: store.busy || noFiles, onClick: () => store.addSelected(selected),
    });
  }
  items.push({
    key: 'download', label: '批量下载', icon: <DownloadOutlined aria-hidden="true" />,
    disabled: !ids.length, onClick: () => download(selected),
  });
  if (!cart) {
    const cartId = store.activeCart?.id;
    items.push({
      key: 'cart', label: '批量加车', icon: <ShoppingCartOutlined aria-hidden="true" />,
      disabled: store.busy || !cartId || !ids.length, onClick: () => store.addSelected(selected, { cartId }),
    });
  }
  if (groupAction) items.push(groupAction);
  const otherCarts = store.carts.filter(({ id }) => id !== store.activeCart?.id);
  if (otherCarts.length) {
    items.push({
      key: 'other-carts', label: '批量添加到其他购物车', icon: <ShoppingCartOutlined aria-hidden="true" />,
      disabled: store.busy || !ids.length,
      children: otherCarts.map(({ id, name }) => ({
        key: 'cart:' + id, label: name, onClick: () => store.addSelected(selected, { cartId: id }),
      })),
    });
  }
  if (favorite || cart) {
    items.push({
      key: 'remove', label: favorite ? '批量取消收藏' : '批量移出购物车', icon: <DeleteOutlined aria-hidden="true" />,
      danger: true, disabled: store.busy || !ids.length,
      onClick: () => favorite ? store.removeFavorites(ids) : store.removeCartItems(ids),
    });
  }
  return items;
}

export function BatchActions({ count, actions, clear, showGroup = false }) {
  return <Flex className="batch-controls" align="center" wrap gap={8}>
    <Typography.Text className="batch-count" aria-live="polite">已选 {count} 项</Typography.Text>
    {actions.map(({ key, label, icon, disabled, danger, onClick, children }) => {
      if (key === 'favorite-group' && showGroup) {
        return <Dropdown key={key} trigger={['click']} menu={{ items: children }} disabled={disabled}>
          <Button size="small" icon={icon} disabled={disabled}>{label}</Button>
        </Dropdown>;
      }
      return children ? null : (
        <Button key={key} size="small" type={key === 'cart' ? 'primary' : 'default'} icon={icon}
          danger={danger} disabled={disabled} onClick={onClick}>{label}</Button>
      );
    })}
    <Button size="small" type="text" disabled={!count} onClick={clear}>清除选择</Button>
  </Flex>;
}
