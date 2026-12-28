import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { App } from 'antd';
import { requestJson } from './api';
import { isModelAsset } from './modelPreview';
import { vectorFormats } from './vectorPreview';

const CollectionContext = createContext(null);

export const assetKinds = {
  image: '图片', video: '视频', sequence: '序列帧', folder: '文件夹',
  design: '设计文件', audio: '音频', text: '文本', other: '其他',
};

const messages = {
  access_denied: '你没有查看这项素材的权限。',
  collection_read_only: '当前账号为只读，无法修改收藏或购物车。',
  not_found: '这项素材已移动或删除。',
  library_changed: '素材库目录已更换，请刷新后重试。',
  duplicate_collection_name: '已有同名的分组或购物车。',
  invalid_collection_name: '名称不能为空，最多 60 字。',
  cart_missing: '这个购物车已被删除，请重新选择。',
  group_missing: '这个收藏分组已被删除。',
  sequence_unavailable: '这张图片已无法合并为序列帧。',
  favorite_missing: '部分收藏已移除或无法访问。',
};

export function collectionKind(asset) {
  return asset.frameCount ? 'sequence' : asset.kind;
}

export function collectionId(asset, library) {
  return JSON.stringify([library.id, library.key, asset.path]);
}

function readStorage(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function array(value) {
  return Array.isArray(value) ? value : [];
}

function record(asset, library) {
  const { path, kind, sequenceName, frameCount } = asset;
  return { libraryId: library.id, libraryKey: library.key, asset: { path, kind, sequenceName, frameCount } };
}

function ignored(asset, names) {
  return typeof asset?.path !== 'string' || asset.path.split('/').some((part) =>
    part.startsWith('.') || names.includes(part.toLowerCase()));
}

function migrationBatches(viewer, libraries, ignoredShareNames) {
  const marker = 'boleassets:server-import:' + window.location.pathname + ':' + viewer;
  const completed = new Set(array(readStorage(marker)));
  const local = readStorage('boleassets:collections:' + viewer);
  const groups = array(local?.groups);
  const batches = [];
  for (const library of libraries) {
    const scope = JSON.stringify([library.id, library.key]);
    if (completed.has(scope)) continue;
    const matches = (entry) => entry?.libraryId === library.id && entry.libraryKey === library.key &&
      !ignored(entry.asset, ignoredShareNames);
    const favorites = array(local?.favorites).filter(matches);
    const items = array(local?.cart).filter(matches);
    if (!array(local?.imported).includes(library.key)) {
      const oldKey = 'react-antd-asset-gallery:share-favorites:' + library.key + ':' + viewer;
      for (const asset of array(readStorage(oldKey))) {
        if (!ignored(asset, ignoredShareNames) && asset.kind !== 'folder') favorites.push(record(asset, library));
      }
    }
    if (favorites.length || items.length) batches.push({ scope, payload: { action: 'import', groups, favorites, items } });
  }
  if (groups.length && !completed.has('groups')) {
    batches.push({ scope: 'groups', payload: { action: 'import', groups, favorites: [], items: [] } });
  }
  return { marker, batches };
}

async function migrationId(scope, payload) {
  const bytes = new TextEncoder().encode(JSON.stringify([scope, payload]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
}

function change(data, signal) {
  return requestJson('collections', {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
}

function forgetMigration(marker, scope) {
  try {
    const completed = new Set(array(readStorage(marker)));
    completed.add(scope);
    localStorage.setItem(marker, JSON.stringify([...completed]));
  } catch {
    // 服务端会识别相同的导入请求，浏览器无需重复保存记录。
  }
}

export function CollectionsProvider({ viewer, libraries, fileFormats, ignoredShareNames, children }) {
  const { message } = App.useApp();
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(0);
  const byId = useMemo(() => new Map(libraries.map((library) => [library.id, library])), [libraries]);
  const formats = useMemo(() => new Map(fileFormats.map(({ extension, kind }) => [extension, kind])), [fileFormats]);

  const adopt = useCallback((next) => {
    setState((previous) => !previous || next.revision >= previous.revision ? next : previous);
  }, []);

  useEffect(() => {
    if (!viewer) return undefined;
    const controller = new AbortController();
    async function load() {
      try {
        let next = await requestJson('collections', { signal: controller.signal });
        if (next.canEdit) {
          const { marker, batches } = migrationBatches(viewer, libraries, ignoredShareNames);
          for (const { scope, payload } of batches) {
            const operationId = await migrationId(scope, payload);
            next = await change({ ...payload, operationId }, controller.signal);
            forgetMigration(marker, scope);
          }
        }
        if (!controller.signal.aborted) {
          adopt(next);
          setLoadError(false);
        }
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      }
    }
    load();
    window.addEventListener('focus', load);
    return () => {
      controller.abort();
      window.removeEventListener('focus', load);
    };
  }, [adopt, attempt, ignoredShareNames, libraries, viewer]);

  async function mutate(data) {
    if (!state?.canEdit) return false;
    setPending((value) => value + 1);
    try {
      const next = await change({ ...data, operationId: crypto.randomUUID() });
      adopt(next);
      setLoadError(false);
      return true;
    } catch (error) {
      if (error.code === 'cart_missing' || error.code === 'group_missing' || error.code === 'collection_read_only') {
        setAttempt((value) => value + 1);
      }
      message.error(messages[error.code] ?? '暂时无法保存，请稍后重试。');
      return false;
    } finally {
      setPending((value) => value - 1);
    }
  }

  const unmergedSequenceFolders = new Set(state?.unmergedSequenceFolders ?? []);
  const isSequenceFolderUnmerged = (library, path) =>
    Boolean(library && unmergedSequenceFolders.has(collectionId({ path }, library)));

  async function setSequenceFolder(library, path, enabled, framePath) {
    const saved = await mutate({
      action: 'sequence_folder_set', libraryId: library.id, libraryKey: library.key, path, enabled, framePath,
    });
    if (saved) message.success(enabled ? '已合并序列帧' : '已解除序列帧');
    return saved;
  }

  function materialize(items) {
    return items.flatMap((entry) => {
      const library = byId.get(entry.libraryId);
      if (!library || library.key !== entry.libraryKey || ignored(entry.asset, ignoredShareNames)) return [];
      const asset = entry.asset;
      const folder = asset.path.includes('/') ? asset.path.slice(0, asset.path.lastIndexOf('/')) : '';
      return [{
        ...entry, library,
        asset: {
          ...asset, library,
          folder,
          sequenceDisabled: !asset.frameCount && isSequenceFolderUnmerged(library, folder),
          kind: asset.kind === 'folder' ? 'folder' : formats.get(asset.extension) ?? asset.kind,
          preview: asset.preview || asset.extension === 'PSB' || vectorFormats.has(asset.extension) || isModelAsset(asset),
        },
      }];
    });
  }

  const activeCart = state?.carts.find((cart) => cart.id === state.activeCartId);
  const cart = materialize(activeCart?.items ?? []);
  const favoriteIds = new Set((state?.favorites ?? []).map((item) => item.id));
  const cartIds = new Set((activeCart?.items ?? []).map((item) => item.id));
  const withCart = (action, more = {}) => mutate({ action, cartId: activeCart?.id, ...more });

  function toggleFavorite(asset, library) {
    if (!library || asset.kind === 'folder') return;
    const id = collectionId(asset, library);
    return favoriteIds.has(id)
      ? mutate({ action: 'favorite_remove', id })
      : mutate({ action: 'favorite_add', entry: record(asset, library) });
  }

  function toggleCart(asset, library) {
    if (!activeCart || !library) return;
    const id = collectionId(asset, library);
    return cartIds.has(id)
      ? withCart('cart_remove', { id })
      : withCart('cart_add', { entry: record(asset, library) });
  }

  async function addSelected(selected, { cartId, groupId } = {}) {
    const toCart = cartId !== undefined;
    const toGroup = groupId !== undefined;
    const destination = toCart && state?.carts.find((cart) => cart.id === cartId);
    const existing = toCart ? new Set(destination?.items.map(({ id }) => id)) : favoriteIds;
    const entries = selected.flatMap(({ asset, library }) => {
      if (!library) return [];
      const id = collectionId(asset, library);
      if (toCart ? existing.has(id) : asset.kind === 'folder' || (!toGroup && existing.has(id))) return [];
      return [record(asset, library)];
    });
    if (!entries.length) {
      message.info(toCart ? '所选项目已在该购物车' : '所选素材已收藏');
      return false;
    }
    const saved = await (toCart
      ? mutate({ action: 'cart_add_many', cartId, entries })
      : mutate({ action: 'favorite_add_many', groupId, entries }));
    if (saved) message.success(toCart ? '已加入购物车' : toGroup ? '已保存到收藏分组' : '已收藏');
    return saved;
  }

  const value = {
    viewer, loading: Boolean(viewer && !state && !loadError), loadError, busy: pending > 0,
    canEdit: Boolean(state?.canEdit), reload: () => setAttempt((value) => value + 1),
    cart, favorites: materialize(state?.favorites ?? []), groups: state?.groups ?? [],
    activeCart: activeCart && { id: activeCart.id, name: activeCart.name },
    carts: (state?.carts ?? []).map((item) => ({ id: item.id, name: item.name, count: item.items.length })),
    cartUnavailable: (activeCart?.items.length ?? 0) - cart.length,
    favoriteIds, cartIds, toggleFavorite, toggleCart, addSelected,
    isSequenceFolderUnmerged, setSequenceFolder,
    library: (origin) => byId.get(origin?.id)?.key === origin?.key ? byId.get(origin?.id) : origin,
    inCart: (cartId, itemId) => Boolean(state?.carts.find((item) => item.id === cartId)?.items.some(({ id }) => id === itemId)),
    addToCart: (cartId, asset, library) => mutate({ action: 'cart_add', cartId, entry: record(asset, library) }),
    createCart: (name) => mutate({ action: 'cart_create', cartId: crypto.randomUUID(), name }),
    selectCart: (cartId) => mutate({ action: 'cart_select', cartId }),
    renameCart: (cartId, name) => mutate({ action: 'cart_rename', cartId, name }),
    deleteCart: (cartId) => mutate({ action: 'cart_delete', cartId }),
    removeCart: (id) => withCart('cart_remove', { id }),
    clearCart: (cartId = activeCart?.id) => mutate({ action: 'cart_clear', cartId }),
    removeUnavailable: () => withCart('cart_remove_unavailable'),
    addGroup: ({ id, name }) => mutate({ action: 'group_create', id, name }),
    renameGroup: (id, name) => mutate({ action: 'group_rename', id, name }),
    deleteGroup: (id) => mutate({ action: 'group_delete', id }),
    groupFavorite: (id, groupId) => mutate({ action: 'group_move', id, groupId }),
    groupFavorites: (ids, groupId) => mutate({ action: 'group_move_many', ids, groupId }),
    removeFavorites: (ids) => mutate({ action: 'favorite_remove_many', ids }),
    removeCartItems: (ids) => withCart('cart_remove_many', { ids }),
  };

  return <CollectionContext.Provider value={value}>{children}</CollectionContext.Provider>;
}

export function useCollections() {
  return useContext(CollectionContext);
}
