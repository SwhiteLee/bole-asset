import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeftOutlined, ArrowRightOutlined, ArrowUpOutlined } from '@ant-design/icons';
import {
  Alert, App as AntApp, Button, ConfigProvider, Empty, Flex, Layout, Masonry,
  Pagination, Progress, Select, Space, Spin, Typography,
} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { requestJson } from './api';
import AssetCard from './AssetCard';
import { AssetDownloadProvider } from './AssetDownload';
import AssetPreview from './AssetPreview';
import { BatchActions, BatchSwitch, SelectionRectangle, useBatchActions, useBatchSelection } from './BatchSelection';
import CollectionPage from './CollectionPage';
import { CollectionsProvider, useCollections } from './collections';
import FolderCard from './FolderCard';
import FolderSidebar from './FolderSidebar';
import GallerySearch from './GallerySearch';
import HomeRecommendations from './HomeRecommendations';
import SettingsPage from './SettingsPage';
import SiteHeader from './SiteHeader';
import ThumbnailSizeSlider from './ThumbnailSizeSlider';
import { DEFAULT_SEARCH_SCOPE, libraryHref, libraryLocation, librarySearchHref } from './libraryNavigation';
import { ColorModeContext, accentPalette, appTheme } from './appearance';
import './styles.css';

const { Content } = Layout;

const thumbnailColumns = {
  small: { xs: 1, sm: 3, lg: 4, xl: 5, xxl: 6 },
  medium: { xs: 1, sm: 2, lg: 3, xl: 4, xxl: 5 },
  large: { xs: 1, sm: 1, lg: 2, xl: 3, xxl: 4 },
};
const thumbnailSizeKey = 'react-antd-asset-gallery:thumbnail-size';
const colorModeKey = 'react-antd-asset-gallery:color-mode-preference';
const systemColorScheme = '(prefers-color-scheme: dark)';

function readColorModePreference() {
  try {
    const saved = localStorage.getItem(colorModeKey);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    // Earlier versions saved light even when the menu had never been used.
    return localStorage.getItem('react-antd-asset-gallery:color-mode') === 'dark' ? 'dark' : 'system';
  } catch {
    return 'system';
  }
}
const categories = { image: '图片', design: '设计文件', video: '视频', audio: '音频', text: '文本', other: '其他' };
const errors = {
  share_unapproved: '素材库还没开通。请在中枢批准此应用读取市场部素材库。',
  share_unavailable: '暂时连不上共享盘，请稍后重试。',
  library_missing: '共享盘已接入，暂时找不到已设置的素材目录。',
  library_changed: '素材目录已更换，请重新载入页面。',
  access_denied: '你的账号暂无查看此素材目录的权限。',
  login_required: '请先用公司账号登录。',
  not_found: '这个文件夹可能已移动或删除。',
};
function fileFormatOptions(formats, selected, allLabel, includeAllKinds = false) {
  const kinds = new Set(formats.map((item) => item.kind));
  const extensions = new Set(formats.map((item) => item.extension));
  if (selected.startsWith('kind:')) kinds.add(selected.slice(5));
  else if (selected !== 'all') extensions.add(selected);
  return [
    { value: 'all', label: allLabel },
    ...Object.entries(categories)
      .filter(([kind]) => includeAllKinds || kinds.has(kind))
      .map(([kind, label]) => ({ value: `kind:${kind}`, label })),
    ...(extensions.size ? [{
      label: '扩展名',
      options: [...extensions].sort().map((value) => ({ value, label: value || '无扩展名' })),
    }] : []),
  ];
}

function SearchProgress({ scope, result, onStop }) {
  const totalLibraries = result?.libraryCount ?? 0;
  const completedLibraries = totalLibraries - (result?.indexing ?? 0);
  const showLibraryProgress = scope === 'all' && totalLibraries > 1;
  const messages = {
    descendants: '正在搜索当前文件夹及子文件夹',
    library: '正在搜索当前素材库',
    all: '正在搜索全部素材库',
  };
  return (
    <Flex className="search-progress" align="center" justify="space-between" gap={16}>
      <div className="search-progress-body" role="status">
        <Flex align="center" gap={8}>
          <Typography.Text strong>{messages[scope]}</Typography.Text>
          {showLibraryProgress ? (
            <Typography.Text type="secondary">{completedLibraries} / {totalLibraries} 个素材库已处理</Typography.Text>
          ) : result?.indexedFiles > 0 && (
            <Typography.Text type="secondary">索引已读取 {result.indexedFiles.toLocaleString('zh-CN')} 个文件名</Typography.Text>
          )}
        </Flex>
        {showLibraryProgress ? <Progress size="small" showInfo={false}
          aria-label="素材库搜索进度" strokeColor="var(--accent)" percent={(100 * completedLibraries) / totalLibraries} />
          : <div className="search-progress-track" role="progressbar" aria-label="素材库搜索进行中">
            <span aria-hidden="true" />
          </div>}
      </div>
      <Button size="small" onClick={onStop}>停止搜索</Button>
    </Flex>
  );
}

function recalledSearchPage(location) {
  const saved = window.history.state?.boleAssetsSearchPage;
  return saved?.location === location ? saved.page : 1;
}

function Gallery({
  library, folder, focusAsset, activeSearch, navigation, account, canManage, canView, fileFormats, branding,
  sort, setSort, thumbnailSize, setThumbnailSize, reloadSession, folderSteps,
}) {
  const collections = useCollections();
  const rootName = library?.name ?? '素材目录';
  const libraryKey = library?.key ?? '';
  const libraryId = library?.id ?? '';
  const noLibrary = canView && !library;
  const locationKey = JSON.stringify([libraryId, folder, focusAsset, activeSearch]);
  const [query, setQuery] = useState(activeSearch?.query ?? '');
  const [scope, setScope] = useState(activeSearch?.scope ?? DEFAULT_SEARCH_SCOPE);
  const [searchType, setSearchType] = useState(activeSearch?.format ?? 'all');
  const [stopped, setStopped] = useState(false);
  const [format, setFormat] = useState('all');
  const [page, setPage] = useState(() => recalledSearchPage(locationKey));
  const [folderPage, setFolderPage] = useState(1);
  const [lastLocation, setLastLocation] = useState(locationKey);
  const [focusName, setFocusName] = useState(focusAsset);
  const [locatedId, setLocatedId] = useState(null);
  const assetScroll = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [request, setRequest] = useState(null);
  const [folderFormats, setFolderFormats] = useState(null);
  const [folderSequences, setFolderSequences] = useState(null);
  const cancelRead = useRef(null);
  const [preview, setPreview] = useState(null);
  const previewRequest = useRef(null);
  const previewAsset = preview?.items[preview.index];

  const activeScope = activeSearch?.scope;
  const activeQuery = activeSearch?.query ?? '';
  const activeFormat = activeSearch?.format ?? format;
  const showFolders = !activeSearch;
  const groupSequences = !collections.isSequenceFolderUnmerged(library, folder);
  const listing = useMemo(() => {
    const params = { q: activeQuery, format: activeFormat, sort, library: libraryKey, libraryId };
    return activeScope
      ? { endpoint: 'search', params: { ...params, scope: activeScope, ...(activeScope === 'descendants' && { folder }) } }
      : { endpoint: 'browse', params: { ...params, folder, includeFolders: '0', groupSequences: groupSequences ? '1' : '0' } };
  }, [activeQuery, activeFormat, activeScope, sort, libraryKey, libraryId, folder, groupSequences]);
  const waitingForFocus = Boolean(focusName && collections.loading);
  const requestKey = JSON.stringify([locationKey, activeFormat, sort, page, folderPage, attempt, groupSequences, focusName]);
  const canSelect = collections.canEdit && canView;
  const selection = useBatchSelection(requestKey, canSelect, !previewAsset);
  const current = request?.key === requestKey ? request : null;
  const found = current?.result;

  const addFolderSequence = useCallback((folderId, sequence) => {
    setFolderSequences((previous) => {
      const sequences = new Map(previous && previous.listing === found ? previous.sequences : []);
      sequences.set(folderId, { ...sequence, library, folderCardId: folderId });
      return { listing: found, sequences };
    });
  }, [found, library]);

  useLayoutEffect(() => {
    if (assetScroll.current) assetScroll.current.scrollTop = 0;
  }, [requestKey]);
  const searching = Boolean(activeSearch && canView && !stopped && (!current || found?.indexing > 0));
  const canSearch = Boolean(query.trim() || searchType !== 'all');

  useEffect(() => {
    if (!canView || noLibrary || stopped || waitingForFocus) return undefined;
    const controller = new AbortController();
    let timer;
    function cancel() {
      controller.abort();
      clearTimeout(timer);
    }
    cancelRead.current = cancel;

    async function load() {
      try {
        const result = await requestJson(listing.endpoint, {
          params: { ...listing.params, page, ...(showFolders && { includeFolders: '1', folderPage }),
            ...(focusName && { focus: focusName }) },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (focusName) {
          setFocusName('');
          if (result.focused) {
            setPage(result.focused.page);
            setLocatedId(result.focused.id);
          }
          return;
        }
        const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
        if (!result.indexing && page > lastPage) {
          setPage(lastPage);
          return;
        }
        const lastFolderPage = Math.max(1, Math.ceil((result.folderTotal ?? 0) / result.pageSize));
        if (showFolders && folderPage > lastFolderPage) {
          setFolderPage(lastFolderPage);
          return;
        }
        if (showFolders) setFolderFormats({ folder, formats: result.formats });
        setRequest({ key: requestKey, result });
        if (result.indexing) timer = setTimeout(load, 1800);
      } catch (error) {
        if (!controller.signal.aborted) setRequest({ key: requestKey, error: error.code ?? 'share_unavailable' });
      }
    }

    load();
    return () => {
      cancel();
      if (cancelRead.current === cancel) cancelRead.current = null;
    };
  }, [canView, noLibrary, stopped, page, folderPage, folder, requestKey, listing, showFolders, waitingForFocus, focusName]);

  useEffect(() => {
    if (!locatedId || !found) return undefined;
    const frame = requestAnimationFrame(() => {
      assetScroll.current?.querySelector('[data-located="true"]')?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [locatedId, found]);

  const previewOpen = Boolean(preview);
  useEffect(() => {
    if (!previewOpen) return undefined;
    return () => {
      previewRequest.current?.abort();
      previewRequest.current = null;
    };
  }, [previewOpen]);

  const origin = (asset) => asset.library ?? library;
  const asVisibleFile = (asset) => {
    const directory = asset.folder ?? asset.path.slice(0, Math.max(0, asset.path.lastIndexOf('/')));
    return collections.isSequenceFolderUnmerged(origin(asset), directory)
      ? { ...asset, sequenceDisabled: true }
      : asset;
  };
  function submitSearch() {
    if (!canSearch) return;
    cancelRead.current?.();
    const target = librarySearchHref(libraryId, folder, { query: query.trim(), scope, format: searchType });
    if (window.location.hash === target) {
      selectPage(1);
      setStopped(false);
      setAttempt((value) => value + 1);
    } else {
      window.location.hash = target;
    }
  }

  function selectPage(nextPage) {
    setPage(nextPage);
    if (!activeSearch) return;
    const history = window.history;
    history.replaceState({ ...history.state, boleAssetsSearchPage: { location: locationKey, page: nextPage } }, '');
  }

  function stopSearch() {
    cancelRead.current?.();
    setStopped(true);
  }

  function browseFolder() {
    cancelRead.current?.();
    window.location.hash = libraryHref(libraryId, folder);
  }

  function clearFilters() {
    if (activeSearch) {
      browseFolder();
      return;
    }
    setQuery('');
    setSearchType('all');
    setFormat('all');
    setStopped(false);
    setPage(1);
  }

  function resetFolderView(nextFocus = '') {
    selection.clear();
    setFocusName(nextFocus);
    setLocatedId(null);
    setFolderPage(1);
    setPreview(null);
    setQuery(activeSearch?.query ?? '');
    setScope(activeSearch?.scope ?? DEFAULT_SEARCH_SCOPE);
    setSearchType(activeSearch?.format ?? 'all');
    setFormat('all');
    setStopped(false);
    setPage(recalledSearchPage(locationKey));
  }

  if (lastLocation !== locationKey) {
    setLastLocation(locationKey);
    resetFolderView(focusAsset);
  }

  function openFolder(nextFolder, nextLibrary = libraryId) {
    if (nextLibrary === libraryId && nextFolder === folder && !focusAsset && !activeSearch) {
      resetFolderView();
      return;
    }
    window.location.hash = libraryHref(nextLibrary, nextFolder);
  }

  const hasFilters = Boolean(activeSearch || format !== 'all');
  const files = (found?.items ?? []).map(asVisibleFile);
  const folders = showFolders ? found?.folders ?? [] : [];
  const sequences = folderSequences && folderSequences.listing === found ? folderSequences.sequences : null;
  const groupedFolders = new Map(collections.loading ? [] : [...(sequences ?? [])].filter(([, sequence]) =>
    !collections.isSequenceFolderUnmerged(library, sequence.folder)));
  const folderCards = folders.flatMap((entry) => {
    const sequence = groupedFolders.get(entry.id);
    if (!sequence) return [entry];
    return format === 'all' || format === sequence.extension || format === `kind:${sequence.kind}` ? [sequence] : [];
  });
  const cards = [...folderCards, ...files];
  const cardKey = (asset) => JSON.stringify([origin(asset).id, asset.folderCardId ?? asset.id]);
  const selectedAssets = canSelect && selection.ids.size
    ? cards.filter((asset) => selection.ids.has(cardKey(asset))).map((asset) => ({
      asset, id: cardKey(asset), library: origin(asset),
    })) : [];
  const batch = useBatchActions(collections, selectedAssets, 'gallery');
  const formats = [
    ...(folderFormats?.folder === folder ? folderFormats.formats : []),
    ...groupedFolders.values(),
  ];
  const formatOptions = fileFormatOptions(formats, format, '全部格式');
  const searchFormats = [...fileFormats, ...formats, ...(activeSearch ? found?.formats ?? [] : [])];
  const searchTypeOptions = fileFormatOptions(searchFormats, searchType, '全部类型', true);
  const displayedSequences = folderCards.filter((entry) => entry.folderCardId).length;
  const total = stopped ? files.length : found ? found.total + displayedSequences : undefined;
  const folderTotal = Math.max(0, (found?.folderTotal ?? 0) - groupedFolders.size);
  const error = canView ? current?.error : 'access_denied';
  const previewPosition = preview ? preview.offset + preview.index + 1 : 0;

  function openPreview(asset) {
    const items = asset.folderCardId ? cards.filter((entry) => entry.kind !== 'folder') : files;
    const index = items.indexOf(asset);
    if (index === -1) return;
    const paged = !asset.folderCardId && found && !stopped && !searching;
    setPreview({
      items, index, page, pageSize: paged ? found.pageSize : items.length,
      total: paged ? found.total : items.length, offset: paged ? (page - 1) * found.pageSize : 0,
      listing: paged ? listing : null,
    });
  }

  function closePreview() {
    previewRequest.current?.abort();
    previewRequest.current = null;
    setPreview(null);
  }

  async function movePreview(step) {
    if (!preview || previewRequest.current) return;
    const next = preview.index + step;
    if (preview.items[next]) {
      setPreview({ ...preview, index: next, navigationError: false });
      return;
    }
    if (!preview.listing || previewPosition + step < 1 || previewPosition + step > preview.total) return;
    const controller = new AbortController();
    previewRequest.current = controller;
    const targetPage = preview.page + step;
    setPreview({ ...preview, navigating: true, navigationError: false });
    try {
      const { endpoint, params } = preview.listing;
      const result = await requestJson(endpoint, {
        params: { ...params, page: targetPage }, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!result.items.length) throw new Error('Preview page is empty');
      setPreview({
        ...preview, navigating: false, items: result.items.map(asVisibleFile),
        index: step > 0 ? 0 : result.items.length - 1, page: targetPage,
        offset: (targetPage - 1) * result.pageSize, total: result.total,
      });
    } catch {
      if (!controller.signal.aborted) setPreview({ ...preview, navigating: false, navigationError: true });
    } finally {
      if (previewRequest.current === controller) previewRequest.current = null;
    }
  }

  return (
    <Layout className="app-layout gallery-app">
      <SiteHeader navigation={navigation} libraryId={libraryId} account={account} canManage={canManage} branding={branding}
        onLibrary={(id) => openFolder('', id)}
      >
        {canView && !noLibrary && <GallerySearch
          query={query} onQuery={setQuery} scope={scope} onScope={setScope} type={searchType} onType={setSearchType}
          types={searchTypeOptions} canSearch={canSearch} onSearch={submitSearch}
        />}
      </SiteHeader>

      {noLibrary ? <Content className="main gallery-content">
        <div className="empty"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂未配置素材库">
          {canManage && <Button type="primary" href="#/settings">设置素材库</Button>}
        </Empty></div>
      </Content> : <Content className="main gallery-content">
        <Layout className="gallery-layout" hasSider={Boolean(library)}>
          {library && <FolderSidebar library={library} folder={folder}
            selected={!activeSearch || activeScope === DEFAULT_SEARCH_SCOPE} onOpen={openFolder} />}
          <section className="gallery-assets" ref={assetScroll} tabIndex={0} aria-labelledby="gallery-title"
            {...selection.dragEvents}>
            <SelectionRectangle rectangle={selection.rectangle} />
            <Flex className="gallery-heading" align="center" justify="space-between" gap={12}>
              <Typography.Title level={1} id="gallery-title">
                <button type="button" className="gallery-root-link" title="返回素材库根目录"
                  onClick={() => openFolder('', libraryId)}>{rootName}</button>
              </Typography.Title>
              {canView && <Flex className="gallery-history" align="center" gap={6}>
                <Button type="text" aria-label="上一级" title="上一级" icon={<ArrowUpOutlined aria-hidden="true" />}
                  disabled={!folder} onClick={() => openFolder(folder.split('/').slice(0, -1).join('/'))} />
                <Button type="text" aria-label="后退" title="后退" icon={<ArrowLeftOutlined aria-hidden="true" />}
                  disabled={folderSteps.back === null} onClick={() => window.history.go(folderSteps.back)} />
                <Button type="text" aria-label="前进" title="前进" icon={<ArrowRightOutlined aria-hidden="true" />}
                  disabled={folderSteps.forward === null} onClick={() => window.history.go(folderSteps.forward)} />
              </Flex>}
            </Flex>

            {canView && <Flex className="gallery-toolbar" align="center" justify="space-between" wrap gap={12}>
              <Flex className="gallery-toolbar-start" align="center" wrap gap={12}>
                <Typography.Text type="secondary" className="result-count" aria-live="polite">
                  {activeSearch && !searching && !stopped && '搜索结果 · '}
                  {showFolders && folderTotal > 0 && `${folderTotal} 个文件夹 · `}
                  {total !== undefined && `${total} 个素材`}
                </Typography.Text>
                {activeSearch && !searching && <Button type="text" size="small" onClick={browseFolder}>
                  返回目录
                </Button>}
                {canSelect && (selection.batchMode || selectedAssets.length > 0) && <BatchActions
                  count={selectedAssets.length} actions={batch} clear={selection.clear} />}
              </Flex>
              <Flex className="gallery-controls" align="center" gap={8}>
                {canSelect && <BatchSwitch selection={selection} />}
                <ThumbnailSizeSlider value={thumbnailSize} onChange={setThumbnailSize} />
                {!activeSearch && <Select aria-label="文件格式" virtual={false} className="format-filter" value={format}
                  options={formatOptions} popupMatchSelectWidth={false}
                  onChange={(value) => { setLocatedId(null); setFormat(value); setPage(1); }} />}
                <Select aria-label="排序" virtual={false} className="sort" value={sort}
                  disabled={searching || stopped}
                  onChange={(value) => { setLocatedId(null); setSort(value); selectPage(1); setFolderPage(1); }}
                  options={[
                    { value: 'asc', label: '名称升序' },
                    { value: 'desc', label: '名称降序' },
                  ]}
                />
              </Flex>
            </Flex>}

            {searching && <SearchProgress scope={activeScope} result={found} onStop={stopSearch} />}
            {stopped && <Alert className="directory-notice" type="info" showIcon
              title={files.length ? '已停止搜索，保留已返回的结果。' : '已停止搜索。'} />}
            {!activeSearch && !current && canView && <div className="empty loading" role="status">
              <Spin /> 正在读取素材
            </div>}
            {error === 'access_denied' && (
              <div className="empty gallery-state">
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={
                  <div className="state-copy">
                    <strong>{errors.access_denied}</strong>
                    <span>请联系素材库发布者开通查看权限。</span>
                  </div>
                }>
                  <Button onClick={reloadSession}>重新检查权限</Button>
                </Empty>
              </div>
            )}
            {error && error !== 'access_denied' && (
              <Alert showIcon type="warning"
                title={errors[error] ?? '读取素材失败，请稍后重试。'}
                action={<Button size="small" onClick={error === 'library_changed' ? reloadSession : () => setAttempt((value) => value + 1)}>
                  {activeSearch ? '重新搜索' : '重试'}
                </Button>}
              />
            )}
            {found?.limited && (
              <Alert className="directory-notice" type="info" showIcon title="目录条目较多，本次只读取了前 2,000 项。" />
            )}
            {found?.incomplete > 0 && (
              <Alert className="directory-notice" type="warning" showIcon
                title={activeScope !== 'all' ? '此素材库有目录暂时无法读取，搜索结果可能不全。' :
                  `${found.incomplete} 个素材库有目录暂时无法读取，搜索结果可能不全。`} />
            )}
            {found && !searching && !stopped && cards.length === 0 && (
              <div className="empty">
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={hasFilters ? '没有找到符合条件的素材' : '此文件夹暂无素材'}>
                  {hasFilters && <Button onClick={clearFilters}>清除筛选</Button>}
                </Empty>
              </div>
            )}
            {cards.length > 0 && (
              <Masonry
                columns={thumbnailColumns[thumbnailSize]}
                gutter={[16, 22]}
                fresh
                items={cards.map((asset) => ({ key: cardKey(asset), data: asset }))}
                itemRender={({ data: asset, key }) => {
                  const cardSelection = selection.forCard(key);
                  const batchItems = cardSelection?.selected ? batch : undefined;
                  return asset.kind === 'folder' ? (
                    <FolderCard folder={asset} library={library} onOpen={openFolder} onSequence={addFolderSequence}
                      canMergeSequence={sequences?.has(asset.id)} selection={cardSelection} batchItems={batchItems} />
                  ) : (
                    <AssetCard asset={asset} library={library} onPreview={openPreview} onFolder={openFolder}
                      sequenceControls selection={cardSelection} batchItems={batchItems} located={asset.id === locatedId} />
                  );
                }}
              />
            )}
            {found && !searching && !stopped &&
              (found.total > found.pageSize || (showFolders && found.folderTotal > found.pageSize)) && (
              <div className="gallery-page-controls">
                {showFolders && found.folderTotal > found.pageSize && (
                  <div className="gallery-pagination">
                    <span>文件夹</span>
                    <Pagination aria-label="文件夹分页" current={folderPage} pageSize={found.pageSize}
                      total={found.folderTotal} onChange={setFolderPage} showSizeChanger={false} />
                  </div>
                )}
                {found.total > found.pageSize && (
                  <div className="gallery-pagination">
                    {showFolders && found.folderTotal > found.pageSize && <span>素材</span>}
                    <Pagination className="asset-pagination" aria-label="素材分页" current={page} pageSize={found.pageSize}
                      total={found.total} onChange={(value) => { setLocatedId(null); selectPage(value); }} showSizeChanger={false} />
                  </div>
                )}
              </div>
            )}
          </section>
        </Layout>
      </Content>}

      <AssetPreview asset={previewAsset} library={library} position={previewPosition} total={preview?.total ?? 0}
        category={previewAsset?.frameCount ? '序列帧' : categories[previewAsset?.kind]}
        onClose={closePreview} onMove={movePreview} canPrevious={previewPosition > 1}
        canNext={Boolean(preview && previewPosition < preview.total)} navigating={preview?.navigating}
        navigationError={preview?.navigationError} />
    </Layout>
  );
}

function HomePage({ navigation, account, canManage, canView, branding, homeSlogans, homeRecommendations }) {
  return (
    <Layout className="app-layout home-app">
      <SiteHeader navigation={navigation} account={account} canManage={canManage} branding={branding} />
      <Content className="home-scroll">
        <div className="main home-content">
          {canView ? <HomeRecommendations slogans={homeSlogans} settings={homeRecommendations} />
            : <Alert showIcon type="warning" title={errors.access_denied} />}
        </div>
      </Content>
    </Layout>
  );
}

function App() {
  const [route, setRoute] = useState(window.location.hash);
  const currentRoute = useRef(window.location.hash);
  const lastLibraryRoute = useRef(null);
  const [folderSteps, setFolderSteps] = useState({ back: null, forward: null });
  const settingsExitGuard = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(null);
  const [previewAccent, setPreviewAccent] = useState(null);
  const [preference, setPreference] = useState(readColorModePreference);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(systemColorScheme).matches);
  const mode = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
  const [sort, setSort] = useState('asc');
  const [thumbnailSize, setThumbnailSize] = useState(() => {
    try {
      const saved = localStorage.getItem(thumbnailSizeKey);
      return Object.hasOwn(thumbnailColumns, saved) ? saved : 'medium';
    } catch {
      return 'medium';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(thumbnailSizeKey, thumbnailSize);
    } catch {
      // 当前页面仍可切换缩略图大小。
    }
  }, [thumbnailSize]);
  const { libraryId, folder, focusAsset, favorites, search } = useMemo(() => libraryLocation(route), [route]);
  const collectionPage = route === '#/cart' ? 'cart' : (route === '#/favorites' || favorites ? 'favorites' : null);
  const settingsRoute = route === '#/settings';
  const key = JSON.stringify([settingsRoute, libraryId, attempt]);
  const current = loaded?.key === key ? loaded : null;
  const reloadSession = () => setAttempt((value) => value + 1);

  useEffect(() => {
    const history = window.history;
    const mark = (position) => history.replaceState({ ...history.state, boleAssetsPosition: position }, '');
    let position = history.state?.boleAssetsPosition ?? 0;
    let restoring = false;
    let resumeAfterRestore = null;
    let allowedPosition = null;
    const folderPositions = new Map();
    const recordFolder = (hash) => {
      const { libraryId, favorites } = libraryLocation(hash);
      if (!libraryId || favorites) return;
      folderPositions.set(position, hash);
      lastLibraryRoute.current = hash;
      let back = null;
      let forward = null;
      for (const [visited, destination] of folderPositions) {
        if (destination === hash) continue;
        const step = visited - position;
        if (step < 0 && (back === null || step > back)) back = step;
        if (step > 0 && (forward === null || step < forward)) forward = step;
      }
      setFolderSteps({ back, forward });
    };
    mark(position);
    recordFolder(currentRoute.current);

    const changeRoute = () => {
      const next = window.location.hash;
      const nextPosition = history.state?.boleAssetsPosition ?? position + 1;
      if (history.state?.boleAssetsPosition === undefined) {
        for (const visited of folderPositions.keys()) if (visited >= nextPosition) folderPositions.delete(visited);
        mark(nextPosition);
      }
      if (restoring) {
        if (nextPosition === position && next === currentRoute.current) {
          restoring = false;
          resumeAfterRestore?.();
          resumeAfterRestore = null;
        }
        return;
      }
      const step = nextPosition - position;
      if (next !== currentRoute.current && step && nextPosition !== allowedPosition &&
        settingsExitGuard.current?.(() => {
          const resume = () => {
            allowedPosition = nextPosition;
            history.go(step);
          };
          if (restoring) resumeAfterRestore = resume;
          else resume();
        })) {
        // Restore the settings entry without replacing the destination in browser history.
        restoring = true;
        history.go(-step);
        return;
      }
      allowedPosition = null;
      position = nextPosition;
      recordFolder(next);
      if (next === currentRoute.current) return;
      currentRoute.current = next;
      setPreviewAccent(null);
      setRoute(next);
    };
    window.addEventListener('hashchange', changeRoute);
    return () => window.removeEventListener('hashchange', changeRoute);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const params = libraryId ? { libraryId, view: 'library' } : { view: 'navigation' };
    requestJson('session', { params, signal: controller.signal })
      .then((session) => {
        if (controller.signal.aborted) return;
        if (import.meta.env.VITE_BA_BUILD && session.build !== import.meta.env.VITE_BA_BUILD) {
          setLoaded({ key, error: '前后端版本不一致，请刷新页面后重试。' });
          return;
        }
        setLoaded({ key, session });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setLoaded({ key, error: errors[error.code] ?? '暂时无法读取应用权限。' });
      });
    return () => controller.abort();
  }, [key, settingsRoute, libraryId, attempt]);

  const accent = previewAccent ?? loaded?.session?.accent;
  const palette = useMemo(() => accentPalette(accent, mode), [accent, mode]);
  const theme = useMemo(() => appTheme(palette, mode), [palette, mode]);
  const colorMode = useMemo(() => ({ mode, preference, setPreference }), [mode, preference]);

  useEffect(() => {
    const media = window.matchMedia(systemColorScheme);
    const syncMode = () => setSystemDark(media.matches);
    media.addEventListener('change', syncMode);
    syncMode();
    return () => media.removeEventListener('change', syncMode);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(colorModeKey, preference);
    } catch {
      // 当前页面仍可切换明亮和黑暗模式。
    }
  }, [preference]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.colorMode = mode;
    const { style } = root;
    style.setProperty('--accent', palette.accent);
    style.setProperty('--accent-text', palette.onAccent);
    style.setProperty('--accent-ink', palette.ink);
    style.setProperty('--accent-soft', palette.soft);
  }, [palette, mode]);

  function page() {
    if (!current) {
      return <main className="main"><div className="empty loading" role="status"><Spin /> 正在读取权限</div></main>;
    }
    if (current.error) {
      return <main className="main"><Alert showIcon type="warning" title={current.error}
        action={<Button size="small" onClick={reloadSession}>重试</Button>} /></main>;
    }

    const {
      library, navigation, account, canManage, canManageAdmins, canView, branding, homeSlogans = [], homeRecommendations, fileFormats = [],
    } = current.session;
    if (collectionPage) {
      const availableLibraries = current.session.libraries ?? [];
      const previous = lastLibraryRoute.current ?? '';
      const previousId = libraryLocation(previous).libraryId;
      const returnLibrary = availableLibraries.some(({ id }) => id === previousId)
        ? previous : availableLibraries.length ? libraryHref(availableLibraries[0].id) : '#/';
      return <CollectionPage key={collectionPage} type={collectionPage} navigation={navigation} account={account} canManage={canManage}
        canView={canView} branding={branding} returnLibrary={returnLibrary} columns={thumbnailColumns[thumbnailSize]}
        sort={sort} setSort={setSort} thumbnailSize={thumbnailSize} setThumbnailSize={setThumbnailSize} />;
    }
    if (settingsRoute) {
      return canManage ? <SettingsPage
        account={account} canManageAdmins={canManageAdmins}
        onPreviewAccent={setPreviewAccent} exitGuard={settingsExitGuard} /> : (
        <main className="main"><Alert showIcon type="warning" title="此账号暂无素材库设置权限。"
          action={<Button href="#/">返回首页</Button>} /></main>
      );
    }
    if (!libraryId || library?.id !== libraryId) {
      return <HomePage navigation={navigation} account={account} canManage={canManage} canView={canView && !libraryId}
        branding={branding} homeSlogans={homeSlogans} homeRecommendations={homeRecommendations} />;
    }
    return <Gallery key={JSON.stringify([key, library?.key])} library={library} folder={folder} focusAsset={focusAsset}
      activeSearch={search}
      navigation={navigation} account={account} canManage={canManage} canView={canView} fileFormats={fileFormats}
      branding={branding}
      sort={sort} setSort={setSort}
      thumbnailSize={thumbnailSize} setThumbnailSize={setThumbnailSize} reloadSession={reloadSession} folderSteps={folderSteps} />;
  }

  const session = loaded?.session;
  return (
    <ColorModeContext.Provider value={colorMode}>
      <ConfigProvider locale={zhCN} theme={theme} button={{ autoInsertSpace: false }}>
        <AntApp component={false}>
          <AssetDownloadProvider>
            <CollectionsProvider key={session?.viewer ?? 'guest'} viewer={session?.viewer}
              libraries={session?.libraries ?? []} fileFormats={session?.fileFormats ?? []}
              ignoredShareNames={session?.ignoredShareNames ?? []}>
              {page()}
            </CollectionsProvider>
          </AssetDownloadProvider>
        </AntApp>
      </ConfigProvider>
    </ColorModeContext.Provider>
  );
}

createRoot(document.getElementById('root')).render(<App />);
