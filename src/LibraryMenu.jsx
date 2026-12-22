import { Children, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckOutlined, DownOutlined, RightOutlined } from '@ant-design/icons';
import { Menu } from 'antd';
import { ancestorsOf, navigationTree } from './libraryNavigation';

function focusRow(columns, level, id) {
  const column = columns.current?.children[level];
  const rows = Array.from(column?.querySelectorAll('button:not(:disabled)') ?? []);
  (id ? rows.find((row) => row.dataset.id === id) : rows[0])?.focus();
}

function LibraryColumns({ id, options, selected, selectedPath, enterPanel, onLibrary, onClose }) {
  const [path, setPath] = useState(selectedPath);
  const columns = useRef(null);
  const nextFocus = useRef(null);
  const levels = [options];
  for (const key of path) {
    const entry = levels.at(-1).find((option) => option.key === key);
    if (!entry?.children?.length) break;
    levels.push(entry.children);
  }

  useLayoutEffect(() => {
    if (!id || enterPanel !== id) return undefined;
    const frame = requestAnimationFrame(() => focusRow(columns, 0));
    return () => cancelAnimationFrame(frame);
  }, [enterPanel, id]);

  useLayoutEffect(() => {
    const level = nextFocus.current;
    if (level === null) return;
    nextFocus.current = null;
    focusRow(columns, level);
  }, [path]);

  function open(entry, level) {
    setPath([...path.slice(0, level), ...(entry.children?.length ? [entry.key] : [])]);
  }

  function handleKey(event, level, entry) {
    const row = event.currentTarget;
    const enabled = Array.from(row.parentElement.querySelectorAll('button:not(:disabled)'));
    const index = enabled.indexOf(row);
    switch (event.key) {
      case 'ArrowDown':
        enabled[(index + 1) % enabled.length]?.focus();
        break;
      case 'ArrowUp':
        enabled[(index + enabled.length - 1) % enabled.length]?.focus();
        break;
      case 'Home':
        enabled[0]?.focus();
        break;
      case 'End':
        enabled.at(-1)?.focus();
        break;
      case 'ArrowRight':
        if (entry.children?.length) {
          nextFocus.current = level + 1;
          open(entry, level);
        }
        break;
      case 'ArrowLeft':
        if (level > 0) {
          focusRow(columns, level - 1, path[level - 1]);
          setPath(path.slice(0, level - 1));
        } else onClose(id);
        break;
      case 'Escape':
        onClose(id);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  return <div className="library-menu-columns" id={id} ref={columns} role="menu" aria-label="素材库分组"
    onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) onClose();
    }}>
    {levels.map((entries, level) => (
      <div className="library-menu-column" key={level ? path[level - 1] : 'root'} role="group">
        {entries.map((entry) => {
          const category = Boolean(entry.children);
          const active = category && path[level] === entry.key;
          return <button type="button" role="menuitem" key={entry.key} data-id={entry.key}
            title={entry.name} disabled={entry.disabled} aria-current={!category && entry.key === selected ? 'page' : undefined}
            aria-expanded={category ? active : undefined} className="library-menu-row"
            onPointerEnter={(event) => { if (event.pointerType !== 'touch') open(entry, level); }}
            onKeyDown={(event) => handleKey(event, level, entry)}
            onClick={() => {
              if (category) open(entry, level);
              else onLibrary(entry.key);
            }}>
            <span className="library-menu-row-name">{entry.name}</span>
            {category ? <RightOutlined aria-hidden="true" /> : entry.key === selected && <CheckOutlined aria-hidden="true" />}
          </button>;
        })}
      </div>
    ))}
  </div>;
}

export default function LibraryMenu({ navigation, libraryId, onLibrary, preview }) {
  const [openKeys, setOpenKeys] = useState([]);
  const [enterPanel, setEnterPanel] = useState('');
  const nav = useRef(null);
  const returnFocus = useRef(null);
  const roots = navigationTree(navigation, (item, children) => {
    const name = item.label || (item.type === 'category' ? '未命名分类' : '未命名素材库');
    if (item.type !== 'category') return { key: item.id, name, label: name };
    const label = item.parent === null
      ? <span className="top-menu-label">{name}<DownOutlined aria-hidden="true" /></span> : name;
    return {
      key: item.id, name, label, title: name, children, disabled: !children.length,
      onTitleClick: () => setOpenKeys([item.id]),
    };
  });
  const byKey = new Map(roots.map((item) => [item.key, item]));
  const selectedPath = libraryId ? ancestorsOf(navigation, libraryId) : [];

  useEffect(() => {
    if (!openKeys.length) return undefined;
    function dismissOutside(event) {
      if (!nav.current?.contains(event.target) && !event.target.closest('.library-menu-columns')) {
        setOpenKeys([]);
        setEnterPanel('');
      }
    }
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [openKeys.length]);

  function close(focusId) {
    setOpenKeys([]);
    setEnterPanel('');
    if (focusId) {
      const trigger = returnFocus.current?.getAttribute('aria-controls') === focusId ? returnFocus.current
        : nav.current?.querySelector('[aria-controls="' + CSS.escape(focusId) + '"]');
      trigger?.focus();
    }
  }

  function select(key) {
    close();
    onLibrary(key);
  }

  if (!roots.length) return null;
  return <nav ref={nav} aria-label={preview ? '素材库导航预览' : '素材库导航'} className="library-top-nav"
    onKeyDownCapture={(event) => {
      if (event.key === 'Escape' && nav.current?.contains(event.target)) close();
      if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
      const trigger = event.target.closest('.ant-menu-submenu-title');
      const id = trigger?.getAttribute('aria-controls');
      if (!id || trigger.getAttribute('aria-disabled') === 'true') return;
      returnFocus.current = trigger;
      setEnterPanel(id);
      document.getElementById(id)?.querySelector('button:not(:disabled)')?.focus();
    }}>
    <Menu mode="horizontal" items={roots} triggerSubMenuAction="hover" subMenuOpenDelay={0.08} subMenuCloseDelay={0.20}
      overflowedIndicator={<span className="top-menu-label">更多<DownOutlined aria-hidden="true" /></span>}
      openKeys={openKeys} onOpenChange={(keys) => {
        setOpenKeys(keys.slice(-1));
        if (!keys.length) setEnterPanel('');
      }}
      selectedKeys={libraryId ? [libraryId] : []} onClick={({ key }) => select(key)}
      popupRender={(node, { item, keys }) => {
        const root = byKey.get(keys[0]);
        // The overflow submenu receives only the top-level items Ant Menu could not fit.
        const options = root?.children ?? Children.map(item.children, (child) => byKey.get(child.props.eventKey)) ?? [];
        const path = root ? (selectedPath[0] === root.key ? selectedPath.slice(1) : [])
          : options.some(({ key }) => key === selectedPath[0]) ? selectedPath : [];
        if (!openKeys.includes(keys[0]) || !options.length) return null;
        return <LibraryColumns id={node.props.children.props.id} options={options} selected={libraryId}
          selectedPath={path} enterPanel={enterPanel} onLibrary={select} onClose={close} />;
      }} />
  </nav>;
}
