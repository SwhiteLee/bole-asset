import { useEffect, useRef, useState } from 'react';
import { FolderOpenOutlined } from '@ant-design/icons';
import { Card, Flex, Typography } from 'antd';
import { requestJson } from './api';
import AssetThumbnail from './AssetThumbnail';
import { ItemMenu, useItemActions } from './ItemActions';

export default function FolderCard({ folder, library, onOpen, onSequence, canMergeSequence, selection, batchItems }) {
  const cover = useRef(null);
  const [entries, setEntries] = useState([]);
  const actions = useItemActions(folder, library, { sequenceControls: Boolean(onSequence), canMergeSequence, batchItems });
  const { id: libraryId, key: libraryKey } = library;

  useEffect(() => {
    const controller = new AbortController();
    let retry;
    async function load(attempt = 0) {
      try {
        const result = await requestJson('folder-cover', {
          params: { path: folder.path, libraryId, library: libraryKey, ...(onSequence && { sequence: '1' }) },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setEntries(result.items);
        if (onSequence && result.sequence) onSequence(folder.id, result.sequence);
      } catch (error) {
        if (!controller.signal.aborted && error.code === 'preview_busy' && !attempt) {
          retry = setTimeout(() => load(1), 700);
        }
      }
    }

    const observer = new IntersectionObserver((records) => {
      if (records.some((record) => record.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, { rootMargin: '160px' });
    observer.observe(cover.current);
    return () => {
      observer.disconnect();
      controller.abort();
      clearTimeout(retry);
    };
  }, [folder.id, folder.path, libraryId, libraryKey, onSequence]);

  return (
    <ItemMenu items={actions.items}>
      <Card className="asset-card folder-asset-card" variant="borderless" size="small"
        data-selection-id={selection?.id} data-selecting={selection?.batchMode} data-selected={selection?.selected}
        onClick={(event) => { if (!event.target.closest('button')) selection?.toggle(event); }}
        cover={<button ref={cover} type="button" className="asset-cover folder-cover"
          aria-label={(selection?.batchMode ? '选择' : '打开') + folder.name}
          aria-pressed={selection?.batchMode || selection?.selected ? selection.selected : undefined}
          onClick={(event) => { if (!selection?.toggle(event)) onOpen(folder.path); }}>
          {entries.length > 0 ? <span className="folder-mosaic" aria-hidden="true">
            {Array.from({ length: 4 }, (_, index) => {
              const asset = entries[index];
              return <span key={asset?.id ?? index} className="folder-tile">
                {asset && <AssetThumbnail asset={asset} library={library} tile />}
              </span>;
            })}
          </span> : <FolderOpenOutlined className="folder-cover-icon" aria-hidden="true" />}
          {selection?.indicator}
        </button>}>
        {actions.buttons}
        <Flex className="asset-caption" align="start" justify="space-between" gap={8}>
          <Typography.Text className="asset-name" strong title={folder.name}>{folder.name}</Typography.Text>
          <Typography.Text type="secondary" className="asset-format">文件夹</Typography.Text>
        </Flex>
      </Card>
    </ItemMenu>
  );
}
