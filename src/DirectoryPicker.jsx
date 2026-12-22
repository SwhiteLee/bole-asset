import { useEffect, useRef, useState } from 'react';
import { FolderOpenOutlined } from '@ant-design/icons';
import { Alert, Breadcrumb, Button, Empty, Modal, Pagination, Select, Spin } from 'antd';
import { requestJson } from './api';

export const directoryStatuses = {
  available: { label: '目录可用', color: 'success' },
  not_found: { label: '目录已移动或删除', color: 'warning', message: '找不到这个文件夹，请选其他目录。' },
  share_unapproved: { label: 'Share 未获批', color: 'warning', message: '这个 Share 素材库还没获得读取批准。' },
  share_unavailable: { label: 'Share 暂时无法读取', color: 'error', message: '暂时连不上共享盘，请稍后重试。' },
  unknown_share: { label: 'Share 已移除', color: 'error', message: '这个 Share 已从应用的申请列表移除。' },
  invalid_path: { label: '目录路径无效', color: 'error', message: '目录路径无效，请重新选择。' },
};
const mountLabels = { available: '已接入', unavailable: '暂时无法读取', unapproved: '待批准' };

export default function DirectoryPicker({ source, mounts, onChoose, onCancel }) {
  const options = mounts?.items ?? [];
  const [share, setShare] = useState(() => options.find((item) => item.id === source.share && item.status === 'available')?.id
    ?? options.find((item) => item.status === 'available')?.id);
  const [folder, setFolder] = useState(() => share === source.share ? source.directory ?? '' : '');
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState(null);
  const listRef = useRef(null);
  const breadcrumbRef = useRef(null);
  const key = JSON.stringify([share, folder, page]);
  const current = loaded?.key === key ? loaded : null;
  const listing = current?.result;
  const parts = folder ? folder.split('/') : [];
  const mount = options.find((item) => item.id === share);

  useEffect(() => {
    listRef.current?.scrollTo(0, 0);
    if (!share) return;
    const controller = new AbortController();
    requestJson('settings/folders', { params: { share, folder, page }, signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setLoaded({ key, result }); })
      .catch((error) => {
        if (!controller.signal.aborted) setLoaded({ key, error: error.code ?? 'share_unavailable' });
      });
    return () => controller.abort();
  }, [share, folder, page, key]);

  useEffect(() => {
    const element = breadcrumbRef.current;
    if (element) element.scrollLeft = element.scrollWidth;
  }, [share, folder]);

  function browse(path) {
    setFolder(path);
    setPage(1);
    setLoaded(null);
  }

  return (
    <Modal
      open centered title="选择素材目录" className="directory-dialog" width={680}
      okText="选用当前文件夹" okButtonProps={{ disabled: !listing }}
      onOk={() => { if (listing) onChoose({ share, directory: folder }); }}
      onCancel={onCancel}
    >
      <div className="directory-picker">
        <div className="directory-picker-share">
          <label htmlFor="picker-share">共享盘</label>
          <Select
            id="picker-share" value={share} placeholder="选择已获批的 Share" options={options.map((item) => ({
              value: item.id, label: item.name + ' · ' + mountLabels[item.status], disabled: item.status !== 'available',
            }))}
            onChange={(next) => { setShare(next); browse(''); }}
          />
        </div>
        <div className="directory-picker-path" ref={breadcrumbRef}>
          {share && <Breadcrumb className="folder-path" items={[mount?.name ?? share, ...parts].map((part, index) => ({
            title: index === parts.length ? part : (
              <button type="button" onClick={() => browse(parts.slice(0, index).join('/'))}>{part}</button>
            ),
          }))} />}
        </div>
        <div className="directory-picker-content" ref={listRef} aria-busy={Boolean(share && !current)}>
          {!share && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={mounts?.error ?? '暂时没有可读取的 Share'} />}
          {share && !current && <div className="loading" role="status"><Spin /> 正在读取目录</div>}
          {current?.error && <Alert type="warning" showIcon
            title={(directoryStatuses[current.error] ?? directoryStatuses.share_unavailable).message} />}
          {listing?.limited && <Alert type="info" showIcon title="目录条目较多，本次只读取了前 2,000 项。" />}
          {listing?.items.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有子文件夹" />}
          {listing?.items.map((entry) => (
            <Button key={entry.id} block icon={<FolderOpenOutlined />} className="directory-row"
              onClick={() => browse(entry.path)}
            >
              {entry.name}
            </Button>
          ))}
        </div>
        <div className="directory-picker-pages">
          {listing && listing.total > listing.pageSize && (
            <Pagination size="small" current={page} pageSize={listing.pageSize} total={listing.total}
              onChange={setPage} showSizeChanger={false} />
          )}
        </div>
      </div>
    </Modal>
  );
}
