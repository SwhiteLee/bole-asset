import { useState } from 'react';
import {
  CopyOutlined, DownloadOutlined, FolderOpenOutlined, HeartFilled, HeartOutlined, PictureOutlined, ShoppingCartOutlined,
} from '@ant-design/icons';
import { App, Button, ConfigProvider, Dropdown } from 'antd';
import { useAssetDownload } from './AssetDownload';
import { favoriteGroupAction } from './BatchSelection';
import { collectionId, useCollections } from './collections';
import { mightBeSequence, useSequenceManifest } from './MediaPlayback';
import { platformAddress, sharePlatform } from './shareAddress';

export function useAddressItems(library, path, folder) {
  const { message } = App.useApp();
  const platform = sharePlatform();
  const network = library?.networkLocation;
  return [
    { key: 'copy', icon: <CopyOutlined aria-hidden="true" />, label: '复制地址', onClick: async () => {
      if (!network) {
        message.info('此共享盘尚未设置访问地址');
        return;
      }
      const address = platformAddress(network, path, platform);
      try {
        await navigator.clipboard.writeText(address);
        message.success('已复制地址');
      } catch {
        message.error('无法写入剪贴板，请检查浏览器权限');
      }
    } },
    ...(platform === 'mac' && network ? [{
      key: 'finder', icon: <FolderOpenOutlined aria-hidden="true" />,
      label: <a href={platformAddress(network, folder ? path : path.split('/').slice(0, -1).join('/'), platform)}>在 Finder 中打开文件夹</a>,
    }] : []),
  ];
}

export function sequenceFolderMenuItem(collections, library, path, enabled, { framePath, onMerged } = {}) {
  if (!collections.canEdit || !library) return null;
  return {
    key: 'sequence-folder',
    label: enabled ? '合并序列帧' : '解除序列帧',
    icon: enabled ? <PictureOutlined aria-hidden="true" /> : <FolderOpenOutlined aria-hidden="true" />,
    disabled: collections.busy,
    onClick: async () => {
      if (await collections.setSequenceFolder(library, path, enabled, framePath)) onMerged?.(path, library.id);
    },
  };
}

export function useItemActions(asset, fallbackLibrary, {
  sequenceControls = false, canMergeSequence = false, collectionPage, batchItems, onMerged,
} = {}) {
  const collections = useCollections();
  const download = useAssetDownload();
  const library = collections.library(asset.library ?? fallbackLibrary);
  const folder = asset.kind === 'folder';
  const addressItems = useAddressItems(library, asset.path, folder);
  const id = library ? collectionId(asset, library) : '';
  const favorite = collections.favoriteIds.has(id);
  const inCart = collections.cartIds.has(id);
  const favoriteText = favorite ? '取消收藏' : '添加收藏';
  const cartText = inCart ? '移出购物车' : '添加到购物车';
  const favoriteIcon = favorite ? <HeartFilled aria-hidden="true" /> : <HeartOutlined aria-hidden="true" />;
  const cartIcon = <ShoppingCartOutlined aria-hidden="true" />;
  const toggleFavorite = () => collections.toggleFavorite(asset, library);
  const toggleCart = () => collections.toggleCart(asset, library);
  const canEdit = Boolean(collections.canEdit && library);
  const otherCarts = collections.carts.filter((cart) => cart.id !== collections.activeCart?.id);
  const sequencePath = folder ? asset.path : asset.path.slice(0, Math.max(0, asset.path.lastIndexOf('/')));
  const unmerged = collections.isSequenceFolderUnmerged(library, sequencePath);
  const [menuOpen, setMenuOpen] = useState(false);
  const checkFrame = sequenceControls && canEdit && !batchItems && !folder &&
    !asset.frameCount && mightBeSequence(asset, true);
  const manifest = useSequenceManifest(asset, fallbackLibrary, Boolean(checkFrame && menuOpen));
  const canToggleSequence = folder ? canMergeSequence || unmerged : asset.frameCount && !asset.sequenceDisabled && !unmerged;
  let sequenceAction = null;
  if (sequenceControls && canToggleSequence) {
    sequenceAction = sequenceFolderMenuItem(collections, library, sequencePath, folder);
  } else if (checkFrame && manifest?.result) {
    sequenceAction = sequenceFolderMenuItem(collections, library, sequencePath, true, { framePath: asset.path, onMerged });
  } else if (checkFrame && menuOpen && !manifest) {
    sequenceAction = { key: 'sequence-check', label: '正在检查序列帧…', disabled: true };
  }
  const inFavoritesPage = collectionPage === 'favorites';
  const groupAction = !folder && canEdit && favoriteGroupAction(collections,
    inFavoritesPage ? '移动到分组' : '收藏到分组',
    (groupId) => inFavoritesPage ? collections.groupFavorite(id, groupId)
      : collections.addSelected([{ asset, library }], { groupId }),
    { includeUngrouped: inFavoritesPage });
  const downloadItem = () => download([{ asset, library }]);
  const items = [
    ...(library ? [{
      key: 'download', label: '下载', icon: <DownloadOutlined aria-hidden="true" />, onClick: downloadItem,
    }] : []),
    ...(!folder && canEdit ? [{
      key: 'favorite', label: favoriteText, icon: favoriteIcon, onClick: toggleFavorite, disabled: collections.busy,
    }] : []),
    ...(groupAction ? [groupAction] : []),
    ...(canEdit ? [{
      key: 'cart', label: cartText, icon: cartIcon, onClick: toggleCart, disabled: collections.busy,
    }] : []),
    ...(canEdit && otherCarts.length ? [{
      key: 'other-carts', label: '添加到其他购物车', icon: <ShoppingCartOutlined aria-hidden="true" />,
      children: otherCarts.map((cart) => ({
        key: 'cart:' + cart.id,
        label: cart.name,
        disabled: collections.busy || collections.inCart(cart.id, id),
        onClick: () => collections.addToCart(cart.id, asset, library),
      })),
    }] : []),
    ...(sequenceAction ? [sequenceAction] : []),
    ...(library ? [{ type: 'divider' }] : []),
    ...addressItems,
  ];
  const buttons = library && <ConfigProvider wave={{ disabled: true }}>
    <div className="item-actions">
      <Button className="item-download-button" type="text" title="下载" aria-label={'下载' + asset.name}
        icon={<DownloadOutlined aria-hidden="true" />} onClick={downloadItem} />
      {canEdit && !folder && <Button className="favorite-button"
        type="text" aria-label={(favorite ? '取消收藏' : '收藏') + asset.name} aria-pressed={favorite}
        icon={favoriteIcon} title={favoriteText} aria-disabled={collections.busy || undefined}
        onClick={collections.busy ? undefined : toggleFavorite} />}
      {canEdit && <Button className="item-cart-button" type="text"
        aria-label={cartText + asset.name} aria-pressed={inCart} icon={cartIcon} title={cartText}
        aria-disabled={collections.busy || undefined} onClick={collections.busy ? undefined : toggleCart} />}
    </div>
  </ConfigProvider>;
  return { items: batchItems ?? items, buttons, onOpenChange: setMenuOpen };
}

export function ItemMenu({ items, onOpenChange, children }) {
  return <Dropdown trigger={['contextMenu']} menu={{ items }} onOpenChange={onOpenChange}>
    <div className="item-menu">{children}</div>
  </Dropdown>;
}
