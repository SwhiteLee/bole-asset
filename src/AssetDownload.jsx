import { createContext, useContext, useRef } from 'react';
import { App } from 'antd';
import { apiUrl } from './api';

const AssetDownloadContext = createContext(null);
const downloadTarget = 'bole-asset-download';
const downloadErrors = {
  access_denied: '选中的素材中有你无权查看的内容。',
  library_changed: '素材库目录已更换，请刷新后再下载。',
  not_found: '素材可能已移动或删除，请刷新后再下载。',
  sequence_unavailable: '序列帧已变化，请刷新后再下载。',
  preview_busy: '正在读取其他序列帧，请稍后重试。',
  share_unavailable: '暂时无法读取共享盘，请稍后重试。',
  download_busy: '正在处理其他下载，请稍后重试。',
};

export function useAssetDownload() {
  return useContext(AssetDownloadContext);
}

export function AssetDownloadProvider({ children }) {
  const { message } = App.useApp();
  const form = useRef(null);
  const input = useRef(null);

  function download(items) {
    if (!items.length) return;
    const payload = items.map(({ asset, library }) => ({
      libraryId: library.id,
      library: library.key,
      path: asset.path,
      kind: asset.frameCount && !asset.sequenceDisabled ? 'sequence' : asset.kind,
    }));
    input.current.value = JSON.stringify(payload);
    form.current.requestSubmit();
    if (payload.length > 1 || ['folder', 'sequence'].includes(payload[0].kind)) {
      message.info('正在打包，完成后浏览器会开始下载');
    }
  }

  function handleDownloadFrame(event) {
    const body = event.currentTarget.contentDocument?.body?.innerText?.trim();
    if (!body) return;
    let code;
    try {
      code = JSON.parse(body).error;
    } catch {
      message.error('暂时无法连接到下载服务，请刷新后重试。');
      return;
    }
    message.error(downloadErrors[code] ?? '下载失败，请稍后重试。');
  }

  return <AssetDownloadContext.Provider value={download}>
    {children}
    <form ref={form} action={apiUrl('asset-download')} method="post" target={downloadTarget} hidden>
      <input ref={input} type="hidden" name="items" />
    </form>
    <iframe title="素材下载" name={downloadTarget} hidden onLoad={handleDownloadFrame} />
  </AssetDownloadContext.Provider>;
}
