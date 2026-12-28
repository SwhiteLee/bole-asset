export function navigationTree(items, render) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.parent)) groups.set(item.parent, []);
    groups.get(item.parent).push(item);
  }

  function branch(parent) {
    return (groups.get(parent) ?? []).map((item) => render(item, branch(item.id)));
  }

  return branch(null);
}

export function ancestorsOf(items, id) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const ancestors = [];
  let item = byId.get(id);
  while (item?.parent) {
    ancestors.unshift(item.parent);
    item = byId.get(item.parent);
  }
  return ancestors;
}

export function libraryHref(id, folder = '', favorites = false) {
  const query = new URLSearchParams();
  if (folder) query.set('folder', folder);
  if (favorites) query.set('favorites', '1');
  return `#/library/${id}${query.size ? '?' + query : ''}`;
}

export const DEFAULT_SEARCH_SCOPE = 'descendants';
export const searchScopes = [
  { value: 'descendants', label: '当前页面下' },
  { value: 'library', label: '当前素材库' },
  { value: 'all', label: '全部素材库' },
];

export function librarySearchHref(id, folder, { query, scope, format }) {
  const params = new URLSearchParams({ scope });
  if (folder) params.set('folder', folder);
  if (query) params.set('q', query);
  if (format !== 'all') params.set('type', format);
  return `#/library/${id}?${params}`;
}

export function libraryAssetHref(id, path) {
  const divider = path.lastIndexOf('/');
  const folder = divider >= 0 ? path.slice(0, divider) : '';
  const href = libraryHref(id, folder);
  const search = new URLSearchParams({ asset: path.slice(divider + 1) });
  return href + (folder ? '&' : '?') + search;
}

export function libraryLocation(hash) {
  const [path, query] = hash.split('?', 2);
  const libraryId = /^#\/library\/([a-zA-Z0-9_-]+)$/.exec(path)?.[1];
  const params = new URLSearchParams(query);
  const folder = libraryId ? params.get('folder') ?? '' : '';
  const focusAsset = libraryId ? params.get('asset') ?? '' : '';
  const favorites = Boolean(libraryId && params.get('favorites') === '1');
  const queryText = (params.get('q') ?? '').trim().slice(0, 160);
  const format = params.get('type') ?? 'all';
  const scope = searchScopes.some(({ value }) => value === params.get('scope')) ? params.get('scope') : DEFAULT_SEARCH_SCOPE;
  const search = libraryId && !favorites && !focusAsset && (queryText || format !== 'all')
    ? { query: queryText, format, scope } : null;
  return { libraryId, folder, focusAsset, favorites, search };
}

function normalizedName(label) {
  return label.normalize('NFKC').trim().toLowerCase();
}

export function copyNavigationBranch(items, source, savedItems) {
  const children = new Map();
  for (const item of items) {
    if (!children.has(item.parent)) children.set(item.parent, []);
    children.get(item.parent).push(item);
  }
  const saved = new Set(savedItems.map(({ id }) => id));
  const copies = [];

  function copy(item, parent, names, root = false) {
    const base = item.label.trim() || (item.type === 'category' ? '分类' : '素材库');
    let label = root ? base + '（副本）' : base;
    let suffix = 2;
    while (names.has(normalizedName(label))) {
      label = base + '（副本 ' + suffix++ + '）';
    }
    names.add(normalizedName(label));
    const id = crypto.randomUUID();
    const copyOf = item.copyOf ?? (saved.has(item.id) ? item.id : undefined);
    copies.push({ ...item, id, parent, label, ...(copyOf && { copyOf }) });

    const childNames = new Set();
    for (const child of children.get(item.id) ?? []) copy(child, id, childNames);
  }

  const siblingNames = new Set(children.get(source.parent).map(({ label }) => normalizedName(label)));
  copy(source, source.parent, siblingNames, true);
  return copies;
}

export function navigationNameConflicts(items, previous) {
  function groupByName(source) {
    const groups = new Map();
    for (const item of source) {
      const name = normalizedName(item.label);
      if (!name) continue;
      const key = JSON.stringify([item.parent, name]);
      if (!groups.has(key)) groups.set(key, new Set());
      groups.get(key).add(item.id);
    }
    return groups;
  }

  const existing = groupByName(previous);
  const conflicts = new Set();
  for (const [key, ids] of groupByName(items)) {
    if (ids.size > 1 && [...ids].some((id) => !existing.get(key)?.has(id))) {
      for (const id of ids) conflicts.add(id);
    }
  }
  return conflicts;
}
