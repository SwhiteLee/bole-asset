import { useEffect, useRef, useState } from 'react';
import {
  BgColorsOutlined, CodeOutlined, DatabaseOutlined, EditOutlined, FileExcelOutlined, FileGifOutlined,
  FileImageOutlined, FileMarkdownOutlined, FileOutlined, FilePdfOutlined, FilePptOutlined,
  FileTextOutlined, FileWordOutlined, FileZipOutlined, GroupOutlined, PlaySquareOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import { Skeleton } from 'antd';
import { apiUrl } from './api';
import AudioWave from './AudioWave';
import { assetParams } from './MediaPlayback';
import ModelThumbnail from './ModelThumbnail';
import { isModelAsset } from './modelPreview';
import { usePostscriptPreview } from './vectorPreview';

const iconsByFormat = {
  AEP: PlaySquareOutlined, AEPX: PlaySquareOutlined,
  AI: BgColorsOutlined, EPS: BgColorsOutlined, EPSF: BgColorsOutlined, EPSI: BgColorsOutlined, SVG: BgColorsOutlined,
  PSD: GroupOutlined, PSB: GroupOutlined, FIG: EditOutlined, SKETCH: EditOutlined,
  PDF: FilePdfOutlined, GIF: FileGifOutlined, MD: FileMarkdownOutlined,
  DOC: FileWordOutlined, DOCX: FileWordOutlined, RTF: FileWordOutlined,
  XLS: FileExcelOutlined, XLSX: FileExcelOutlined, CSV: FileExcelOutlined, TSV: FileExcelOutlined,
  PPT: FilePptOutlined, PPTX: FilePptOutlined,
  ZIP: FileZipOutlined, RAR: FileZipOutlined, '7Z': FileZipOutlined, TAR: FileZipOutlined,
  GZ: FileZipOutlined, DB: DatabaseOutlined, SQLITE: DatabaseOutlined,
  JSON: CodeOutlined, XML: CodeOutlined, JS: CodeOutlined, HTML: CodeOutlined,
};
const iconsByKind = {
  image: FileImageOutlined, design: GroupOutlined, video: VideoCameraOutlined,
  text: FileTextOutlined,
};

export default function AssetThumbnail({ asset, library, tile = false }) {
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState(null);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const retryTimer = useRef(null);
  const [retryCount, setRetryCount] = useState(0);
  const fallback = usePostscriptPreview(asset, library, tile ? 240 : 500, failed);

  useEffect(() => {
    setFailed(false);
    setFallbackFailed(false);
    setRetryCount(0);
    setRatio(null);
    return () => clearTimeout(retryTimer.current);
  }, [asset.id, library?.id, tile]);

  if (isModelAsset(asset)) {
    return <ModelThumbnail asset={asset} library={library} />;
  }

  if (asset.kind === 'audio') {
    return <span className="file-placeholder"><AudioWave /></span>;
  }
  if ((failed && !fallback.pending && (!fallback.source || fallbackFailed)) || (!asset.preview && asset.kind !== 'video')) {
    const Icon = iconsByFormat[asset.extension] ?? iconsByKind[asset.kind] ?? FileOutlined;
    return <span className="file-placeholder"><Icon aria-hidden="true" /></span>;
  }
  return (
    <span className={ratio ? 'thumbnail-frame is-loaded' : 'thumbnail-frame'}
      style={tile ? undefined : { aspectRatio: ratio ?? 1 }}>
      {!ratio && !tile && <Skeleton.Image active className="thumbnail-loading" aria-hidden="true" />}
      {!fallback.pending && <img
        className="share-image"
        src={fallback.source ?? apiUrl('preview', assetParams(asset, library, { ...(tile ? { size: 'tile' } : {}), thumbRetry: retryCount }))}
        alt={tile ? '' : asset.name}
        loading="lazy"
        onLoad={({ currentTarget }) => {
          clearTimeout(retryTimer.current);
          const aspect = currentTarget.naturalWidth / currentTarget.naturalHeight;
          setRatio(Math.min(1.8, Math.max(.72, aspect)));
        }}
        onError={() => {
          setRatio(null);
          if (fallback.source) {
            setFallbackFailed(true);
          } else if (retryCount < (asset.kind === 'video' ? 8 : 3)) {
            const delay = asset.kind === 'video' ? 900 * (retryCount + 1) : 700 * (retryCount + 1);
            clearTimeout(retryTimer.current);
            retryTimer.current = window.setTimeout(() => setRetryCount((count) => count + 1), delay);
          } else {
            setFailed(true);
          }
        }}
      />}
    </span>
  );
}
