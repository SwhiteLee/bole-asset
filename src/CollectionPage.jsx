import { useLayoutEffect, useRef, useState } from 'react';
import { DeleteOutlined, DownloadOutlined, EditOutlined, FolderOutlined, PlusOutlined, ShoppingCartOutlined } from '@ant-design/icons';
import { Alert, App, Button, Dropdown, Empty, Flex, Input, Layout, Masonry, Menu, Modal, Popconfirm, Select, Spin, Tabs, Typography } from 'antd';
import { apiUrl } from './api';
import AssetCard from './AssetCard';
import AssetPreview from './AssetPreview';
import { BatchActions, BatchSwitch, SelectionRectangle, useBatchActions, useBatchSelection } from './BatchSelection';
import { assetKinds, collectionKind, useCollections } from './collections';
import FolderCard from './FolderCard';
import { libraryHref } from './libraryNavigation';
import SiteHeader from './SiteHeader';
import ThumbnailSizeSlider from './ThumbnailSizeSlider';

const downloadTarget = 'bole-cart-download';
const downloadErrors = {
  access_denied: '购物车中有素材已失去查看权限，请刷新后重试。',
  library_changed: '购物车中有素材的目录已更换，请刷新后重试。',
  not_found: '部分素材已移动或删除，请从购物车移除后重试。',
  sequence_unavailable: '部分序列帧已移动或删除，请重新添加。',
  download_busy: '正在处理其他打包，请稍后重试。',
  download_unavailable: '打包失败，请稍后重试。',
  cart_missing: '这个购物车已被删除，请刷新后选择其他购物车。',
  cart_items_changed: '所选素材已变化，请刷新购物车后重试。',
  invalid_cart: '当前购物车没有可下载的素材。',
};

export default function CollectionPage({
  type, navigation, account, canManage, canView, branding, returnLibrary, columns, sort, setSort, thumbnailSize, setThumbnailSize,
}) {
  const { message, modal } = App.useApp();
  const store = useCollections();
  const cart = type === 'cart';
  const title = cart ? '购物车' : '我的收藏';
  const [filter, setFilter] = useState('all');
  const [editGroup, setEditGroup] = useState(null);
  const [editCart, setEditCart] = useState(null);
  const [search, setSearch] = useState('');
  const [format, setFormat] = useState('all');
  const [preview, setPreview] = useState(null);
  const assetScroll = useRef(null);
  const group = store.groups.find(({ id }) => id === filter);
  const counts = new Map();
  for (const { asset } of store.cart) {
    const kind = collectionKind(asset);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const categoryTabs = [
    { key: 'all', label: '全部 (' + store.cart.length + ')' },
    ...['video', 'image', 'sequence', 'folder', 'design', 'audio', 'text', 'other']
      .filter((key) => counts.has(key))
      .map((key) => ({ key, label: assetKinds[key] + ' (' + counts.get(key) + ')' })),
  ];
  const active = cart
    ? (counts.has(filter) ? filter : 'all')
    : (group || filter === 'ungrouped' ? filter : 'all');
  const groupName = group?.name ?? (active === 'ungrouped' ? '未分组' : '全部收藏');
  const listing = JSON.stringify([active, cart ? store.activeCart?.id : null, search, format, sort]);
  const canSelect = store.canEdit && canView;
  const selection = useBatchSelection(listing, canSelect, !preview && !editCart && !editGroup);
  useLayoutEffect(() => {
    if (assetScroll.current) assetScroll.current.scrollTop = 0;
  }, [listing]);
  const scoped = (cart ? store.cart : store.favorites).filter((item) =>
    active === 'all' || (cart ? collectionKind(item.asset) === active : (item.groupId || 'ungrouped') === active));
  const terms = search.toLowerCase().split(/\s+/);
  const entries = cart ? scoped : scoped.filter(({ asset }) =>
    (format === 'all' || collectionKind(asset) === format) &&
    terms.every((term) => (asset.sequenceName || asset.name).toLowerCase().includes(term))
  ).sort((first, second) => first.asset.name.localeCompare(second.asset.name, 'zh-CN') * (sort === 'desc' ? -1 : 1));
  const selected = canSelect && selection.ids.size ? entries.filter(({ id }) => selection.ids.has(id)) : [];
  const batch = useBatchActions(store, selected, type);
  const batchControls = canSelect && (selection.batchMode || selected.length > 0) &&
    <BatchActions count={selected.length} actions={batch} clear={selection.clear} showGroup={!cart} />;
  const current = preview?.items[preview.index];
  const openFolder = (path, libraryId) => { window.location.hash = libraryHref(libraryId, path ?? ''); };

  function openPreview(asset) {
    const items = entries.filter((item) => item.asset.kind !== 'folder');
    const index = items.findIndex((item) => item.asset === asset);
    if (index !== -1) setPreview({ items, index });
  }

  async function saveGroup() {
    const name = editGroup.name.trim();
    if (!name || store.groups.some((item) => item.id !== editGroup.id && item.name === name)) {
      setEditGroup({ ...editGroup, error: name ? '已有同名分组' : '请输入分组名称' });
      return;
    }
    if (editGroup.id) {
      if (await store.renameGroup(editGroup.id, name)) setEditGroup(null);
    } else {
      const id = crypto.randomUUID();
      if (await store.addGroup({ id, name })) {
        setFilter(id);
        setEditGroup(null);
      }
    }
  }

  function deleteGroup(item) {
    modal.confirm({
      title: '删除「' + item.name + '」？',
      content: '收藏会移到未分组。',
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      async onOk() {
        if (await store.deleteGroup(item.id)) setFilter((previous) => previous === item.id ? 'all' : previous);
      },
    });
  }

  function groupLabel(item) {
    const name = <>
      <FolderOutlined aria-hidden="true" />
      <span className="collection-group-name" title={item.name}>{item.name}</span>
    </>;
    if (!store.canEdit) return <span className="collection-group-row">{name}</span>;
    const edit = () => setEditGroup(item);
    const remove = () => deleteGroup(item);
    return <Dropdown trigger={['contextMenu']} menu={{ items: [
      { key: 'rename', label: '重命名', disabled: store.busy, onClick: edit },
      { key: 'delete', label: '删除分组', danger: true, disabled: store.busy, onClick: remove },
    ] }}>
      <span className="collection-group-row">
        {name}
        <span className="collection-group-actions">
          <Button type="text" size="small" icon={<EditOutlined aria-hidden="true" />}
            title="重命名" aria-label={'重命名分组 ' + item.name} disabled={store.busy}
            onClick={(event) => { event.stopPropagation(); edit(); }} />
          <Button type="text" size="small" icon={<DeleteOutlined aria-hidden="true" />}
            title="删除分组" aria-label={'删除分组 ' + item.name} disabled={store.busy}
            onClick={(event) => { event.stopPropagation(); remove(); }} />
        </span>
      </span>
    </Dropdown>;
  }

  async function saveCart() {
    const name = editCart.name.trim();
    if (!name || store.carts.some((item) => item.id !== editCart.id && item.name === name)) {
      setEditCart({ ...editCart, error: name ? '已有同名购物车' : '请输入购物车名称' });
      return;
    }
    const saved = editCart.id ? await store.renameCart(editCart.id, name) : await store.createCart(name);
    if (saved) {
      if (!editCart.id) setFilter('all');
      setEditCart(null);
    }
  }

  function deleteCart(item) {
    modal.confirm({
      title: '删除「' + item.name + '」？',
      okText: '删除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      async onOk() {
        if (await store.deleteCart(item.id) && item.id === store.activeCart?.id) setFilter('all');
      },
    });
  }

  function editCartTabs(target, action) {
    if (!store.canEdit || store.busy) return;
    if (action === 'add') {
      setEditCart({ name: '' });
    } else {
      const item = store.carts.find(({ id }) => id === target);
      if (item) deleteCart(item);
    }
  }

  function cartLabel(item) {
    const renameTitle = '重命名「' + item.name + '」';
    const label = <span className="cart-tab-label">
      <span className="cart-tab-icon" title={'切换到「' + item.name + '」'}>
        <ShoppingCartOutlined aria-hidden="true" />
      </span>
      {store.canEdit ? <button className="cart-tab-name" type="button" title={renameTitle}
        tabIndex={item.id === store.activeCart?.id ? 0 : -1} disabled={store.busy}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
        }}
        onClick={(event) => { event.stopPropagation(); setEditCart(item); }}>{item.name}</button>
        : <span className="cart-tab-name" title={item.name}>{item.name}</span>}
    </span>;
    if (!store.canEdit) return label;
    return <Dropdown trigger={['contextMenu']} menu={{ items: [
      { key: 'rename', label: '重命名', disabled: store.busy, onClick: () => setEditCart(item) },
      { key: 'delete', label: '删除', danger: true, disabled: store.busy, onClick: () => deleteCart(item) },
    ] }}>{label}</Dropdown>;
  }

  function handleDownloadFrame(event) {
    const body = event.currentTarget.contentDocument?.body?.innerText?.trim();
    if (!body) return;
    try {
      const response = JSON.parse(body);
      if (response.error) message.error(downloadErrors[response.error] ?? '打包失败，请稍后重试。');
    } catch {
      message.error('暂时无法连接到下载服务，请刷新后重试。');
    }
  }

  return (
    <Layout className="app-layout collection-app">
      <SiteHeader navigation={navigation} account={account} canManage={canManage} branding={branding}
        collectionPage={type} returnLibrary={returnLibrary} />
      <Layout.Content className="main collection-content">
        <Flex className="collection-heading" gap={12} align="center" justify="space-between">
          <Typography.Title level={1}>{title}</Typography.Title>
          {!cart && canView && <Input.Search className="collection-search" aria-label="搜索收藏" placeholder="搜索收藏"
            allowClear onSearch={(value) => setSearch(value.trim())} />}
          {cart && canView && <Flex className="cart-controls" gap={8} align="center" wrap="wrap">
            {Boolean(store.cart.length || store.cartUnavailable) && <Popconfirm
              title={'清空「' + store.activeCart?.name + '」？'} okText="清空" cancelText="取消"
              onConfirm={() => store.clearCart()}>
              <Button disabled={!store.canEdit || store.busy}>清空当前购物车</Button>
            </Popconfirm>}
            <form action={apiUrl('cart-download')} method="post" target={downloadTarget}
              onSubmit={() => message.info('正在打包，完成后浏览器会开始下载')}>
              <input type="hidden" name="cartId" value={store.activeCart?.id ?? ''} />
              {selected.length > 0 && <input type="hidden" name="selectedIds"
                value={JSON.stringify(selected.map(({ id }) => id))} />}
              <Button type="primary" htmlType="submit" disabled={!store.cart.length || store.busy}
                icon={<DownloadOutlined aria-hidden="true" />}>{selected.length ? '打包下载已选' : '打包下载全部'}</Button>
            </form>
            <iframe title="购物车下载" name={downloadTarget} hidden onLoad={handleDownloadFrame} />
          </Flex>}
        </Flex>
        {store.loadError && canView && <Alert className="directory-notice" type="error" showIcon
          title="暂时无法同步收藏和购物车。"
          action={<Button size="small" onClick={store.reload}>重试</Button>} />}
        {store.loading && canView && <div className="collection-empty loading" role="status"><Spin />正在读取账号记录</div>}
        {!canView ? <Alert type="warning" showIcon title="你的账号暂无查看素材库的权限。" /> : !store.loading && <>
          {cart && store.cartUnavailable > 0 && <Alert className="directory-notice" type="info" showIcon
            title={store.cartUnavailable + ' 项已失去访问权限或所在素材库已更换。'}
            action={<Button size="small" disabled={!store.canEdit || store.busy} onClick={store.removeUnavailable}>移除不可用项</Button>} />}
          {cart && <>
            <Tabs className="collection-tabs cart-switch-tabs" type="editable-card" size="small" activeKey={store.activeCart?.id}
              locale={{ addAriaLabel: '添加购物车', removeAriaLabel: '删除购物车' }}
              hideAdd={!store.canEdit} onEdit={editCartTabs}
              addIcon={<span className="cart-add-label"><PlusOutlined aria-hidden="true" />添加购物车</span>}
              onChange={async (id) => { if (!store.busy && await store.selectCart(id)) setFilter('all'); }}
              items={store.carts.map((item) => ({
                key: item.id, label: cartLabel(item), closable: store.canEdit,
                disabled: item.id !== store.activeCart?.id && !store.canEdit,
              }))} />
            <Flex className="collection-filter-row cart-filter-row" gap={16} align="center">
              <Tabs className="collection-tabs cart-category-tabs" activeKey={active} onChange={setFilter} items={categoryTabs} />
              {canSelect && <Flex className="cart-batch-controls" gap={10} align="center">
                <BatchSwitch selection={selection} />
                {batchControls}
              </Flex>}
            </Flex>
          </>}
          <div className={cart ? 'collection-items' : 'collection-items collection-favorites'}>
            {!cart && <aside className="collection-groups">
              <Flex align="center" justify="space-between">
                <h2>分组</h2>
                <Button size="small" type="text" icon={<PlusOutlined aria-hidden="true" />} disabled={!store.canEdit || store.busy}
                  onClick={() => setEditGroup({ name: '' })}>新建分组</Button>
              </Flex>
              <Menu aria-label="收藏分组" mode="inline" selectedKeys={[active]} onClick={({ key }) => setFilter(key)}
                items={[
                  { key: 'all', label: '全部收藏' },
                  { key: 'ungrouped', label: '未分组' },
                  ...store.groups.map((item) => ({
                    key: item.id, label: groupLabel(item), title: item.name, 'aria-label': item.name,
                    className: 'custom-collection-group',
                  })),
                ]} />
            </aside>}
            <section className="collection-results" aria-label={title}>
              {!cart && <Flex className="collection-filter-row" align="center" justify="space-between" gap={10} wrap>
                <Flex className="collection-group-heading" align="center" gap={12} wrap>
                  <h2 title={groupName}>{groupName}</h2>
                  {batchControls}
                </Flex>
                <Flex className="favorite-filters" align="center" gap={8}>
                  {canSelect && <BatchSwitch selection={selection} />}
                  <Select aria-label="文件类型" className="format-filter" value={format} onChange={setFormat}
                    options={[{ value: 'all', label: '全部类型' },
                      ...Object.entries(assetKinds).filter(([value]) => value !== 'folder').map(([value, label]) => ({ value, label })),
                    ]} />
                  <ThumbnailSizeSlider value={thumbnailSize} onChange={setThumbnailSize} />
                  <Select aria-label="排序" className="sort" value={sort} onChange={setSort}
                    options={[{ value: 'asc', label: '名称升序' }, { value: 'desc', label: '名称降序' }]} />
                </Flex>
              </Flex>}
              <section className="collection-assets" aria-label="素材列表" tabIndex={0} ref={assetScroll}
                {...selection.dragEvents}>
                <SelectionRectangle rectangle={selection.rectangle} />
                {entries.length ? <Masonry columns={columns} gutter={[16, 22]} items={entries.map((item) => ({ key: item.id, data: item }))}
                  itemRender={({ data: { id, library, asset } }) => {
                    const cardSelection = selection.forCard(id);
                    const batchItems = cardSelection?.selected ? batch : undefined;
                    return <div className="collection-card">
                      {asset.kind === 'folder'
                        ? <FolderCard folder={asset} library={library} onOpen={(path) => openFolder(path, library.id)}
                          selection={cardSelection} batchItems={batchItems} />
                        : <AssetCard asset={asset} library={library} onPreview={openPreview} onFolder={openFolder}
                          sequenceControls collectionPage={type} selection={cardSelection} batchItems={batchItems} />}
                      {cart && <Button className="collection-remove" type="text" size="small" icon={<DeleteOutlined aria-hidden="true" />}
                        aria-label={'移除' + asset.name} disabled={!store.canEdit || store.busy}
                        onClick={() => store.removeCart(id)}>移除</Button>}
                    </div>;
                  }} />
                : <Empty className="collection-empty" image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={cart ? '购物车里还没有素材' : (search || format !== 'all' ? '没有符合条件的收藏' : '这个分组还没有收藏')} />}
              </section>
            </section>
          </div>
        </>}
      </Layout.Content>
      <AssetPreview asset={current?.asset} library={current?.library} position={(preview?.index ?? -1) + 1}
        total={preview?.items.length ?? 0} category={current && assetKinds[collectionKind(current.asset)]}
        onClose={() => setPreview(null)} canPrevious={Boolean(preview && preview.index > 0)}
        canNext={Boolean(preview && preview.index + 1 < preview.items.length)}
        onMove={(step) => setPreview({ ...preview, index: preview.index + step })} />
      {editCart && <Modal open centered title={editCart.id ? '重命名购物车' : '新建购物车'} okText="保存" cancelText="取消"
        confirmLoading={store.busy} onCancel={() => setEditCart(null)} onOk={saveCart}>
        <Input aria-label="购物车名称" autoFocus maxLength={60} value={editCart.name}
          status={editCart.error ? 'error' : undefined} onPressEnter={saveCart}
          onChange={(event) => setEditCart({ ...editCart, name: event.target.value, error: '' })} />
        {editCart.error && <Typography.Text type="danger">{editCart.error}</Typography.Text>}
      </Modal>}
      {editGroup && <Modal open centered title={editGroup.id ? '重命名分组' : '新建分组'} okText="保存" cancelText="取消"
        confirmLoading={store.busy}
        onCancel={() => setEditGroup(null)} onOk={saveGroup}>
        <Input aria-label="分组名称" autoFocus maxLength={60} value={editGroup.name}
          status={editGroup.error ? 'error' : undefined} onPressEnter={saveGroup}
          onChange={(event) => setEditGroup({ ...editGroup, name: event.target.value, error: '' })} />
        {editGroup.error && <Typography.Text type="danger">{editGroup.error}</Typography.Text>}
      </Modal>}
    </Layout>
  );
}
