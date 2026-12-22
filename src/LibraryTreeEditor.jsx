import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownOutlined, ArrowUpOutlined, CopyOutlined, DeleteOutlined, FolderOpenOutlined, PictureOutlined, PlusOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Dropdown, Empty, Input, Modal, Select, Tag, Tree } from 'antd';
import { requestJson } from './api';
import DirectoryPicker, { directoryStatuses } from './DirectoryPicker';
import ShareAddressInput from './ShareAddressInput';
import { ancestorsOf, copyNavigationBranch, navigationNameConflicts, navigationTree } from './libraryNavigation';

const kindLabels = { category: '分类', library: '素材库' };
function SourceField({ id, source, address, mounts, status, choosing, onChoose, onRefresh, disabled, onResolve, onPendingChange }) {
  const mount = mounts?.items?.find((item) => item.id === source.share);
  const bound = Boolean(source.share && typeof source.directory === 'string');
  const details = directoryStatuses[status];
  return (
    <>
      <label>Share 素材目录</label>
      <div className="directory-setting">
        <div className="directory-setting-path">
          <strong>{bound ? mount?.name ?? source.share : '请选择文件夹'}</strong>
          {bound && <span title={source.directory}>{source.directory || '共享盘根目录'}</span>}
        </div>
        <Button icon={<FolderOpenOutlined aria-hidden="true" />} onClick={onChoose} disabled={disabled || !mounts}>
          {bound ? '更换目录' : '选择目录'}
        </Button>
      </div>
      {bound && onRefresh && <div className="directory-setting-status">
        <Tag color={details?.color}>{details?.label ?? '正在检查目录'}</Tag>
        <Button type="link" size="small" disabled={disabled} onClick={onRefresh}>重新检测</Button>
      </div>}
      <ShareAddressInput key={JSON.stringify([source.id, source.share, source.directory, choosing])}
        id={id} root={address} directory={source.directory} disabled={disabled || choosing}
        onResolve={onResolve} onPendingChange={onPendingChange} />
    </>
  );
}

function ItemFields({ prefix, item, parentOptions, invalid, onChange, disabled }) {
  const kind = kindLabels[item.type];
  return (
    <>
      <label htmlFor={prefix + '-name'}>{kind}名称</label>
      <Input
        id={prefix + '-name'} value={item.label} disabled={disabled} status={invalid ? 'error' : undefined}
        aria-describedby={invalid ? prefix + '-duplicate' : undefined}
        placeholder={item.type === 'category' ? '例如 品牌设计' : '例如 品牌平面素材'}
        onChange={(event) => onChange({ label: event.target.value })}
      />
      {invalid && <span role="alert" className="library-name-error" id={prefix + '-duplicate'}>同一分类下已使用这个名称。</span>}
      <label htmlFor={prefix + '-parent'}>所属分类</label>
      <Select id={prefix + '-parent'} options={parentOptions} value={item.parent ?? ''} disabled={disabled}
        onChange={(parent) => onChange({ parent: parent || null })} />
    </>
  );
}

export default function LibraryTreeEditor({
  items, savedItems, onChange, creation, onCreationChange, mounts, shareAddresses, saving, onRefreshMounts,
}) {
  const [selectedId, setSelectedId] = useState(items[0]?.id);
  const [expanded, setExpanded] = useState(() => items.filter((item) => item.type === 'category').map((item) => item.id));
  const [picker, setPicker] = useState(null);
  const [removal, setRemoval] = useState(null);
  const [creationAddressPending, setCreationAddressPending] = useState(false);
  const dragId = useRef(null);
  const [dropTarget, setDropTarget] = useState(null);
  const [statuses, setStatuses] = useState({});
  const [check, setCheck] = useState(0);
  const selected = items.find((item) => item.id === selectedId) ?? items[0];
  const byId = new Map(items.map((item) => [item.id, item]));
  const conflicts = navigationNameConflicts(items, savedItems);
  const canDrag = items.length > 1 && !saving;
  const sourceKey = (item) => JSON.stringify([item?.share, item?.directory]);
  const share = selected?.share;
  const folder = selected?.directory;
  const currentKey = sourceKey(selected);
  const siblings = selected ? items.filter((item) => item.parent === selected.parent) : [];
  const position = siblings.findIndex((item) => item.id === selected?.id);
  const childItems = removal ? items.filter((item) => item.parent === removal.id) : [];
  const afterRemoval = removal ? items.filter((item) => item.id !== removal.id).map((item) =>
    item.parent === removal.id ? { ...item, parent: removal.parent } : item) : items;
  const removalConflicts = removal && navigationNameConflicts(afterRemoval, savedItems);

  useEffect(() => {
    if (!share || typeof folder !== 'string') return;
    const controller = new AbortController();
    const update = (status) => {
      if (!controller.signal.aborted) setStatuses((previous) => ({ ...previous, [currentKey]: status }));
    };
    requestJson('settings/directory-status', { params: { share, folder }, signal: controller.signal })
      .then((result) => update(result.status))
      .catch((error) => update(directoryStatuses[error.code] ? error.code : 'share_unavailable'));
    return () => controller.abort();
  }, [share, folder, currentKey, check, selected?.id]);

  function parentOptions(excluded) {
    return [{ value: '', label: '顶级' }, ...items
      .filter((item) => item.type === 'category' && item.id !== excluded && !ancestorsOf(items, item.id).includes(excluded))
      .map((item) => ({
        value: item.id,
        label: [...ancestorsOf(items, item.id), item.id].map((id) => byId.get(id).label || '未命名分类').join(' / '),
      }))];
  }

  function showParent(parent) {
    if (parent) setExpanded((previous) => [...new Set([...previous, parent, ...ancestorsOf(items, parent)])]);
  }

  function closeCreation() {
    setCreationAddressPending(false);
    onCreationChange(null);
  }

  function resolveCreationSource(source, label) {
    onCreationChange((previous) => previous?.id === creation.id
      ? { ...previous, ...source, label: previous.label.trim() ? previous.label : label }
      : previous);
  }

  function startCreation(type) {
    const parent = selected?.type === 'category' ? selected.id : selected?.parent ?? null;
    const source = type === 'library' ? { share: null, directory: null } : {};
    onCreationChange({ id: crypto.randomUUID(), type, parent, label: '', ...source });
  }

  const creationConflict = creation && navigationNameConflicts([...items, creation], savedItems).has(creation.id);
  const creationValid = creation && creation.label.trim() && !creationConflict &&
    (creation.type === 'category' || (!creationAddressPending && creation.share && typeof creation.directory === 'string'));

  function createItem() {
    if (!creationValid) return;
    onChange([...items, { ...creation, label: creation.label.trim() }]);
    showParent(creation.parent);
    setSelectedId(creation.id);
    closeCreation();
  }

  function editItem(id, changes) {
    onChange((previous) => previous.map((item) => item.id === id ? { ...item, ...changes } : item));
    showParent(changes.parent);
  }

  function editSelected(changes) {
    editItem(selected.id, changes);
  }

  function copyItem(item) {
    const copies = copyNavigationBranch(items, item, savedItems);
    const index = items.indexOf(item) + 1;
    onChange([...items.slice(0, index), ...copies, ...items.slice(index)]);
    showParent(item.parent);
    setSelectedId(copies[0].id);
    if (copies.length > 1) setExpanded((previous) => [...previous, copies[0].id]);
  }

  function move(direction) {
    const next = siblings[position + direction];
    if (!next) return;
    const reordered = [...items];
    const from = items.indexOf(selected);
    const to = items.indexOf(next);
    [reordered[from], reordered[to]] = [reordered[to], reordered[from]];
    onChange(reordered);
  }

  function dragPosition(event, target) {
    const id = dragId.current;
    if (!id || id === target.id || ancestorsOf(items, target.id).includes(id)) return null;

    const { top, height } = event.currentTarget.getBoundingClientRect();
    const offset = (event.clientY - top) / height;
    if (target.type === 'category' && offset >= 0.25 && offset <= 0.75) return 'inside';
    return offset < 0.5 ? 'before' : 'after';
  }

  function stopDrag() {
    dragId.current = null;
    setDropTarget(null);
  }

  function dropOn(event, target) {
    event.preventDefault();
    const placement = saving ? null : dragPosition(event, target);
    const moved = byId.get(dragId.current);
    stopDrag();
    if (!placement || !moved) return;

    const parent = placement === 'inside' ? target.id : target.parent;
    const reordered = items.filter((item) => item.id !== moved.id);
    const insertAt = placement === 'inside' ? reordered.length :
      reordered.indexOf(target) + (placement === 'after' ? 1 : 0);
    reordered.splice(insertAt, 0, { ...moved, parent });
    onChange(reordered);
    showParent(parent);
    setSelectedId(moved.id);
  }

  function remove() {
    const original = byId.get(removal.id);
    const neighbors = items.filter((item) => item.parent === original.parent);
    const index = neighbors.indexOf(original);
    onChange(afterRemoval);
    showParent(removal.parent);
    if (selected?.id === original.id) {
      setSelectedId(childItems[0]?.id ?? removal.parent ?? neighbors[index + 1]?.id ?? neighbors[index - 1]?.id);
    }
    setRemoval(null);
  }

  const tree = navigationTree(items, (item, children) => {
    const label = item.label || '未命名' + kindLabels[item.type];
    const status = statuses[sourceKey(item)];
    const Icon = item.type === 'category' ? FolderOpenOutlined : PictureOutlined;
    const menu = {
      items: [
        { key: 'copy', label: '复制', icon: <CopyOutlined aria-hidden="true" /> },
        { key: 'delete', label: '删除', icon: <DeleteOutlined aria-hidden="true" />, danger: true },
      ],
      onClick: ({ key, domEvent }) => {
        domEvent.stopPropagation();
        if (key === 'copy') copyItem(item);
        else if (key === 'delete') setRemoval(item);
      },
    };
    return {
      key: item.id,
      title: <Dropdown trigger={['contextMenu']} disabled={saving} menu={menu}><span
        className="library-tree-node"
        data-drop-position={dropTarget?.id === item.id ? dropTarget.placement : undefined}
        draggable={canDrag}
        onDragStart={(event) => {
          dragId.current = item.id;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', label);
        }}
        onDragOver={(event) => {
          const placement = saving ? null : dragPosition(event, item);
          if (placement) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }
          setDropTarget((previous) => {
            if (!placement) return previous ? null : previous;
            return previous?.id === item.id && previous.placement === placement ? previous : { id: item.id, placement };
          });
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setDropTarget((previous) => previous?.id === item.id ? null : previous);
          }
        }}
        onDrop={(event) => dropOn(event, item)}
        onDragEnd={stopDrag}
      >
        <Icon aria-hidden="true" />
        <span className="library-tree-label" title={label}>{label}</span>
        {conflicts.has(item.id) && <Tag color="error">重名</Tag>}
        {status && status !== 'available' && <Tag color="warning">{directoryStatuses[status]?.label}</Tag>}
      </span></Dropdown>,
      isLeaf: children.length === 0,
      children,
    };
  });

  return (
    <Card className="library-editor-card">
      <div className="library-editor-grid">
        <section className="library-editor-nav" aria-label="导航结构">
          <div className="library-editor-nav-heading">
            <h2>导航结构</h2>
            <div className="library-editor-tools">
              <Button size="small" icon={<PlusOutlined aria-hidden="true" />} disabled={saving}
                onClick={() => startCreation('category')}>分类</Button>
              <Button size="small" icon={<PlusOutlined aria-hidden="true" />} type="primary" disabled={saving}
                onClick={() => startCreation('library')}>素材库</Button>
            </div>
          </div>
          {items.length > 0 && <p className="library-tree-help" id="library-tree-help">
            {items.length > 1 && '拖到条目边缘可排序，拖到分类中间可分组。'}右键可复制或删除。
          </p>}
          <div className="library-editor-tree">
            {tree.length ? <Tree
              aria-label="素材库分类树" aria-describedby="library-tree-help"
              blockNode virtual={false} treeData={tree}
              expandedKeys={expanded} selectedKeys={selected ? [selected.id] : []}
              onExpand={setExpanded}
              onSelect={(_, { node }) => { if (!saving) setSelectedId(node.key); }}
            /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有分类或素材库" />}
          </div>
        </section>
        {selected ? <section className="library-editor-form" aria-label="编辑导航条目">
          <div className="library-editor-form-heading">
            <h2>编辑{kindLabels[selected.type]}</h2>
          </div>
          <ItemFields prefix="library-node" item={selected} parentOptions={parentOptions(selected.id)}
            invalid={conflicts.has(selected.id)} disabled={saving} onChange={editSelected} />
          {selected.type === 'library' && <SourceField
            id="edit-library-address" source={selected} address={shareAddresses[selected.share]}
            mounts={mounts} status={statuses[currentKey]} disabled={saving} choosing={picker?.id === selected.id}
            onChoose={() => setPicker(selected)} onResolve={editSelected}
            onRefresh={() => {
              setStatuses((previous) => ({ ...previous, [currentKey]: null }));
              setCheck((previous) => previous + 1);
              onRefreshMounts();
            }}
          />}
          <div className="library-editor-tools">
            <Button icon={<ArrowUpOutlined aria-hidden="true" />} disabled={saving || position <= 0} onClick={() => move(-1)}>上移</Button>
            <Button icon={<ArrowDownOutlined aria-hidden="true" />} disabled={saving || position >= siblings.length - 1} onClick={() => move(1)}>下移</Button>
            <Button icon={<CopyOutlined aria-hidden="true" />} disabled={saving} onClick={() => copyItem(selected)}>复制</Button>
            <Button danger icon={<DeleteOutlined aria-hidden="true" />} disabled={saving}
              onClick={() => setRemoval(selected)}>删除</Button>
          </div>
        </section> : <div className="library-editor-form">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="新建分类或素材库后可在这里编辑" />
        </div>}
      </div>
      <div className="share-approval">
        <p className="settings-help">{mounts?.error ?? '应用申报的 Share 获批后会显示在目录选择器中。'}</p>
        <Button disabled={saving} onClick={onRefreshMounts}>刷新 Share</Button>
        <Button href="https://mkt.bolegames.com/hub/me" target="_blank" rel="noopener">前往我的发布</Button>
      </div>
      {creation && <Modal
        open centered title={'新建' + kindLabels[creation.type]} okText="添加到导航"
        okButtonProps={{ disabled: !creationValid }} onOk={createItem}
        onCancel={closeCreation} keyboard={!picker} mask={{ closable: false }}
      >
        <div className="library-editor-form">
          <ItemFields prefix="new-node" item={creation} parentOptions={parentOptions(creation.id)}
            invalid={creationConflict} disabled={saving}
            onChange={(changes) => onCreationChange((previous) => ({ ...previous, ...changes }))} />
          {creation.type === 'library' && <SourceField
            id="new-library-address" source={creation} address={shareAddresses[creation.share]}
            mounts={mounts} disabled={saving} choosing={picker?.id === creation.id}
            onChoose={() => { setCreationAddressPending(false); setPicker(creation); }}
            onResolve={resolveCreationSource} onPendingChange={setCreationAddressPending}
          />}
        </div>
      </Modal>}
      {picker && <DirectoryPicker source={picker} mounts={mounts} onCancel={() => setPicker(null)}
        onChoose={(source) => {
          if (picker.id === creation?.id) onCreationChange({ ...creation, ...source });
          else editItem(picker.id, source);
          setPicker(null);
        }} />}
      {removal && <Modal
        open centered title={'删除' + kindLabels[removal.type]} okText="确认删除"
        okButtonProps={{ danger: true, disabled: Boolean(removalConflicts?.size) }}
        onOk={remove} onCancel={() => setRemoval(null)}
      >
        <p>{removal.type === 'library' ? '从导航移除「' + removal.label + '」。共享盘文件会保留。' :
          '从导航移除「' + removal.label + '」。'}</p>
        {childItems.length > 0 && <div className="library-editor-form">
          <p className="settings-help">以下 {childItems.length} 个下级条目会一起移动</p>
          <ul className="library-removal-children">
            {childItems.map((item) => <li key={item.id}>{item.label}</li>)}
          </ul>
          <label htmlFor="library-child-destination">移动到</label>
          <Select id="library-child-destination" value={removal.parent ?? ''} options={parentOptions(removal.id)}
            onChange={(parent) => setRemoval({ ...removal, parent: parent || null })} />
        </div>}
        {Boolean(removalConflicts?.size) && <Alert className="settings-notice" type="error" showIcon
          title="移动后会出现同级重名，请调整名称或选择其他位置。" />}
      </Modal>}
    </Card>
  );
}
