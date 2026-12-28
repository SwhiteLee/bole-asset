import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpenOutlined, FolderOutlined } from '@ant-design/icons';
import { Button, Dropdown, Spin, Tree } from 'antd';
import { sequenceFolderMenuItem, useAddressItems } from './ItemActions';
import { useCollections } from './collections';
import { requestJson } from './api';

const folderPrefix = 'folder:';
const folderKey = (path) => folderPrefix + path;

function pathBranches(folder) {
  const ancestors = new Map();
  let parent = '';
  for (const part of folder ? folder.split('/') : []) {
    ancestors.set(parent, part);
    parent = parent ? parent + '/' + part : part;
  }
  ancestors.set(folder, '');
  return ancestors;
}

export default function FolderTree({ library, folder, selected, onOpen }) {
  const activeBranches = useMemo(() => pathBranches(folder), [folder]);
  const [expanded, setExpanded] = useState(() => [...activeBranches.keys()].map(folderKey));
  const [branches, setBranches] = useState(new Map());
  const pending = useRef(new Map());
  const scrollArea = useRef(null);
  const revealedFolder = useRef(null);
  const [addressPath, setAddressPath] = useState(null);
  const [sequenceCandidate, setSequenceCandidate] = useState(null);
  const collections = useCollections();
  const addressItems = useAddressItems(library, addressPath ?? '', true);
  const { id: libraryId, key: libraryKey } = library;
  const unmerged = addressPath !== null && collections.isSequenceFolderUnmerged(library, addressPath);

  useEffect(() => {
    if (addressPath === null || unmerged || !collections.canEdit) return undefined;
    const controller = new AbortController();
    requestJson('folder-cover', {
      params: { path: addressPath, libraryId, library: libraryKey, sequence: '1' },
      signal: controller.signal,
    }).then((result) => {
      if (!controller.signal.aborted) setSequenceCandidate(result.sequence ? addressPath : null);
    }).catch(() => {});
    return () => controller.abort();
  }, [addressPath, unmerged, libraryId, libraryKey, collections.canEdit]);

  const merge = addressPath !== null && (unmerged || sequenceCandidate === addressPath)
    ? sequenceFolderMenuItem(collections, library, addressPath, true) : null;
  const menuItems = merge ? [merge, { type: 'divider' }, ...addressItems] : addressItems;

  const loadBranch = useCallback(async (path, focus, page = 1) => {
    if (pending.current.has(path)) return;
    const controller = new AbortController();
    pending.current.set(path, controller);
    setBranches((previous) => {
      const branch = previous.get(path);
      return new Map(previous).set(path, { ...branch, state: 'loading' });
    });

    try {
      const listing = await requestJson('folders', {
        params: { libraryId, library: libraryKey, folder: path, page, focus },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setBranches((previous) => {
        const branch = previous.get(path);
        const entries = new Map(page > 1 ? branch?.entries : undefined);
        for (const item of listing.items) entries.set(item.path, item);
        return new Map(previous).set(path, {
          entries,
          focused: listing.focused,
          checkedFocus: focus,
          page,
          more: page * listing.pageSize < listing.total,
          limited: listing.limited,
          state: 'ready',
        });
      });
    } catch {
      if (!controller.signal.aborted) {
        setBranches((previous) => new Map(previous).set(path, {
          ...previous.get(path), state: 'error', retryPage: page,
        }));
      }
    } finally {
      if (pending.current.get(path) === controller) pending.current.delete(path);
    }
  }, [libraryId, libraryKey]);

  useEffect(() => {
    const requests = pending.current;
    return () => {
      for (const controller of requests.values()) controller.abort();
      requests.clear();
    };
  }, []);

  useEffect(() => {
    setExpanded((keys) => [...new Set([...keys, ...[...activeBranches.keys()].map(folderKey)])]);
  }, [activeBranches]);

  useEffect(() => {
    for (const key of expanded) {
      const path = key.slice(folderPrefix.length);
      if (path) {
        const parent = branches.get(path.slice(0, Math.max(0, path.lastIndexOf('/'))));
        if (!parent?.entries?.has(path) && parent?.focused?.path !== path) continue;
      }
      const focus = activeBranches.get(path) ?? '';
      const branch = branches.get(path);
      const focusPath = path ? path + '/' + focus : focus;
      if (!branch || (branch.state === 'ready' && focus && branch.checkedFocus !== focus
        && !branch.entries.has(focusPath))) {
        loadBranch(path, focus, branch?.page);
      }
    }
  }, [activeBranches, expanded, branches, loadBranch]);

  useEffect(() => {
    if (!selected) {
      revealedFolder.current = null;
      return;
    }
    const scroll = scrollArea.current;
    if (!scroll || revealedFolder.current === folder) return;
    const label = scroll.querySelector('.ant-tree-node-selected .folder-tree-label');
    if (label?.dataset.path !== folder) return;

    const viewport = scroll.getBoundingClientRect();
    const row = label.getBoundingClientRect();
    if (row.top < viewport.top) scroll.scrollTop -= viewport.top - row.top;
    if (row.bottom > viewport.bottom) scroll.scrollTop += row.bottom - viewport.bottom;
    revealedFolder.current = folder;
  }, [branches, expanded, folder, selected]);

  function node(path, name) {
    const branch = branches.get(path);
    const focus = activeBranches.get(path) ?? '';
    const children = [...(branch?.entries?.values() ?? [])].map((entry) => node(entry.path, entry.name));
    if (branch?.focused && !branch.entries.has(branch.focused.path)) {
      children.push(node(branch.focused.path, branch.focused.name));
    }

    const action = (title, suffix) => ({
      key: 'action:' + suffix + ':' + path,
      title,
      isLeaf: true,
      selectable: false,
    });
    const branchAction = (label, page) => (
      <Button type="link" size="small" className="folder-tree-action" onClick={(event) => {
        event.stopPropagation();
        loadBranch(path, focus, page);
      }}>{label}</Button>
    );
    if (branch?.state === 'loading') {
      children.push(action(<span role="status" className="folder-tree-status"><Spin size="small" />读取中</span>, 'loading'));
    } else if (branch?.state === 'error') {
      children.push(action(branchAction('读取失败，重试', branch.retryPage), 'retry'));
    } else if (branch?.more) {
      children.push(action(branchAction('加载更多', branch.page + 1), 'more'));
    } else if (branch?.limited) {
      children.push(action(<span className="folder-tree-status">仅检查前 2,000 项</span>, 'limit'));
    }

    return {
      key: folderKey(path),
      title: <span className="folder-tree-label" title={name} data-path={path}>{name}</span>,
      icon: ({ expanded: isOpen }) => isOpen ? <FolderOpenOutlined /> : <FolderOutlined />,
      isLeaf: Boolean(branch?.state === 'ready' && children.length === 0),
      children,
    };
  }

  return (
    <nav className="folder-tree-panel" aria-label="文件夹导航">
      <h2>文件夹</h2>
      <Dropdown trigger={['contextMenu']} menu={{ items: menuItems }} open={addressPath !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAddressPath(null);
            setSequenceCandidate(null);
          }
        }}>
        <div className="folder-tree-scroll" ref={scrollArea} onContextMenuCapture={(event) => {
          const node = event.target.closest('.ant-tree-treenode');
          setSequenceCandidate(null);
          setAddressPath(node?.querySelector('.folder-tree-label')?.dataset.path ?? null);
        }}>
          <Tree
            aria-label="文件夹"
            blockNode
            showIcon
            showLine={{ showLeafIcon: false }}
            virtual={false}
            treeData={[node('', '全部文件')]}
            expandedKeys={expanded}
            selectedKeys={selected ? [folderKey(folder)] : []}
            onExpand={(keys) => setExpanded(keys)}
            onSelect={(_, { node: target }) => onOpen(target.key.slice(folderPrefix.length))}
          />
        </div>
      </Dropdown>
    </nav>
  );
}
