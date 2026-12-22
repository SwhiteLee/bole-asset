import { useEffect, useState } from 'react';
import { apiUrl, stageSettingsFile } from './api';

const imageAccept = 'image/png,image/jpeg,image/webp,image/gif';
const imageFormats = 'PNG、JPG、WebP、GIF';
export const brandingSlots = {
  logo: { label: '明亮版 Logo', maxBytes: 2 * 1024 * 1024, size: '2 MB', accept: imageAccept, formats: imageFormats },
  darkLogo: { label: '黑暗版 Logo', maxBytes: 2 * 1024 * 1024, size: '2 MB', accept: imageAccept, formats: imageFormats },
  background: {
    label: '导航背景', maxBytes: 10 * 1024 * 1024, size: '10 MB',
    accept: imageAccept + ',video/mp4,video/webm', formats: imageFormats + '、MP4、WebM',
  },
};

export function brandingFileKind(slot, name) {
  if (/\.(png|jpe?g|webp|gif)$/i.test(name)) return 'image';
  if (slot === 'background' && /\.(mp4|webm)$/i.test(name)) return 'video';
  return null;
}
const effects = ['shadeColor', 'shadeOpacity', 'gradientColor', 'gradientOpacity', 'gradientAngle', 'blur'];

export function sameBranding(first, second) {
  return Object.keys(brandingSlots).every((slot) => {
    const a = first[slot];
    const b = second[slot];
    return a?.file || b?.file ? a?.file === b?.file : a?.id === b?.id;
  }) && effects.every((key) => first[key] === second[key]);
}

export async function prepareBranding(draft) {
  const branding = { ...draft };
  const brandingUploads = {};
  for (const slot of Object.keys(brandingSlots)) {
    const asset = draft[slot];
    if (!asset?.file) continue;
    brandingUploads[slot] = await stageSettingsFile(asset.file, asset.uploadId, 'branding');
    branding[slot] = null;
  }
  return { branding, brandingUploads };
}

export function useBrandingUrl(slot, asset) {
  const file = asset?.file;
  const [local, setLocal] = useState(null);
  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setLocal({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (file) return local?.file === file ? local.url : null;
  return asset?.id ? apiUrl('branding', { slot, id: asset.id }) : null;
}

function sampleTone(media) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pixels = canvas.getContext('2d');
  if (!pixels) return null;
  pixels.fillStyle = '#fff';
  pixels.fillRect(0, 0, 1, 1);
  pixels.drawImage(media, 0, 0, 1, 1);
  return Array.from(pixels.getImageData(0, 0, 1, 1).data).slice(0, 3);
}

export function useBackgroundTone(url, asset) {
  const [sample, setSample] = useState(null);
  const unsaved = Boolean(asset?.file);
  const video = asset?.kind === 'video';

  useEffect(() => {
    if (!unsaved || !url || video) return undefined;
    const image = new Image();
    image.onload = () => setSample({ url, tone: sampleTone(image) });
    image.src = url;
    return () => { image.onload = null; };
  }, [url, unsaved, video]);

  return {
    tone: asset?.tone ?? (sample?.url === url ? sample.tone : null),
    onVideoReady: unsaved && video ? ({ currentTarget }) => setSample({ url, tone: sampleTone(currentTarget) }) : undefined,
  };
}

export function isDarkBackground(tone, options, baseColor) {
  const channels = (color) => color.slice(1).match(/../g).map((value) => Number.parseInt(value, 16));
  function blend(base, color, opacity) {
    const overlay = channels(color);
    return base.map((value, index) => value * (1 - opacity) + overlay[index] * opacity);
  }
  const shaded = blend(tone ?? channels(baseColor), options.shadeColor, options.shadeOpacity / 100);
  const averageGradientOpacity = 0.39 * (options.gradientOpacity / 100);
  const [red, green, blue] = blend(shaded, options.gradientColor, averageGradientOpacity);
  return 0.299 * red + 0.587 * green + 0.114 * blue < 132;
}
