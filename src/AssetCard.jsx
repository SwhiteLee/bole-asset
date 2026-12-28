import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ExpandOutlined } from '@ant-design/icons';
import { Card, Flex, Typography } from 'antd';
import AssetHover, { hoverKind } from './AssetHover';
import AssetThumbnail from './AssetThumbnail';
import { assetKinds } from './collections';
import { ItemMenu, useItemActions } from './ItemActions';

export default function AssetCard({
  asset, library, onPreview, onFolder, sequenceControls, selection, collectionPage, batchItems, located,
}) {
  const actions = useItemActions(asset, library, { sequenceControls, collectionPage, batchItems, onMerged: onFolder });
  const [hovering, setHovering] = useState(false);
  const [showPreviewIcon, setShowPreviewIcon] = useState(false);
  const batchMode = Boolean(selection?.batchMode);
  const hoverTimer = useRef(null);
  const kind = hoverKind(asset);

  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  useLayoutEffect(() => { setShowPreviewIcon(false); }, [batchMode]);

  function stopHover() {
    clearTimeout(hoverTimer.current);
    setHovering(false);
  }

  function startHover(event) {
    if (!kind || selection?.batchMode || event.pointerType !== 'mouse') return;
    const delay = kind === 'sequence' && !asset.frameCount ? 320 : 180;
    hoverTimer.current = setTimeout(() => setHovering(true), delay);
  }

  return (
    <ItemMenu items={actions.items} onOpenChange={actions.onOpenChange}>
      <Card className="asset-card" data-asset={asset.id} variant="borderless" size="small"
        data-selection-id={selection?.id} data-selecting={selection?.batchMode} data-selected={selection?.selected}
        data-located={located || undefined}
        onClick={(event) => { if (!event.target.closest('button')) selection?.toggle(event); }}
        onPointerEnter={startHover} onPointerLeave={stopHover} cover={
        <button
          type="button"
          className="asset-cover"
          data-preview-hover={showPreviewIcon}
          onPointerMove={(event) => {
            if (!batchMode && event.pointerType === 'mouse' && (event.movementX || event.movementY)) {
              setShowPreviewIcon(true);
            }
          }}
          onPointerLeave={() => setShowPreviewIcon(false)}
          aria-label={(selection?.batchMode ? '选择' : '预览') + asset.name}
          aria-pressed={selection?.batchMode || selection?.selected ? selection.selected : undefined}
          onClick={(event) => {
            stopHover();
            if (!selection?.toggle(event)) onPreview(asset);
          }}
        >
          <AssetThumbnail key={asset.id} asset={asset} library={library} />
          {hovering && kind && !selection?.batchMode && <AssetHover asset={asset} library={library} kind={kind} />}
          <span className="preview-icon" aria-hidden="true"><ExpandOutlined /></span>
          {selection?.indicator}
        </button>
      }>
        {actions.buttons}
        <Flex className="asset-caption" align="start" justify="space-between" gap={8}>
          <Typography.Text className="asset-name" strong title={asset.name}>{asset.sequenceName || asset.name}</Typography.Text>
          <Typography.Text type="secondary" className="asset-format">
            {asset.frameCount ? `${asset.frameCount} 帧` : asset.extension || assetKinds[asset.kind]}
          </Typography.Text>
        </Flex>
        {asset.library && (
          <button type="button" className="asset-source"
            title={asset.folder ? `${asset.library.name} / ${asset.folder}` : asset.library.name}
            aria-label={`打开${asset.name}所在文件夹`}
            onClick={() => onFolder(asset.folder, asset.library.id)}>
            {asset.folder ? `${asset.library.name} / ${asset.folder.replaceAll('/', ' / ')}` : asset.library.name}
          </button>
        )}
      </Card>
    </ItemMenu>
  );
}
