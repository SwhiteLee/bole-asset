import { stageSettingsFile } from './api';

export const MAX_SLOGANS = 20;
export const MAX_SLOGAN_LENGTH = 120;
export const MAX_SLOGAN_LINES = 4;
export const MAX_SLOGAN_FONTS = 40;
export const MAX_FONT_BYTES = 12 * 1024 * 1024;
const MAX_FONT_UPLOAD_BYTES = 20 * 1024 * 1024;
export const FONT_ACCEPT = '.woff2,.woff,.ttf,.otf';
const fontSuffix = /\.(woff2|woff|ttf|otf)$/i;

export function createSlogan() {
  return {
    id: crypto.randomUUID(), text: '', fontFamily: 'serif', font: null,
    size: 46, color: '#ffffff', weight: 600, italic: false, shadeWidth: 70,
  };
}

export function withHomeSloganDraft({ homeSlogans, homeSloganFonts, ...settings }) {
  const fonts = homeSloganFonts ?? [...new Map(
    homeSlogans.filter(({ font }) => font).map(({ font }) => [font.id, font]),
  ).values()];
  return { ...settings, homeSlogans: { slogans: homeSlogans, fonts } };
}

export function sameHomeSlogans(first, second) {
  if (first.fonts.length !== second.fonts.length || first.fonts.some((font, index) => {
    const saved = second.fonts[index];
    return font.id !== saved.id || font.name !== saved.name || font.file !== saved.file;
  })) return false;
  const fields = ['id', 'text', 'fontFamily', 'size', 'color', 'weight', 'italic', 'shadeWidth'];
  return first.slogans.length === second.slogans.length && first.slogans.every((slogan, index) => {
    const saved = second.slogans[index];
    return fields.every((field) => slogan[field] === saved[field]) &&
      slogan.font?.id === saved.font?.id;
  });
}

export function fontFileError(file) {
  if (!fontSuffix.test(file.name) || !file.size) return 'invalid_slogan_font';
  if (file.size > MAX_FONT_BYTES) return 'slogan_font_size';
  return null;
}

export async function prepareHomeSlogans({ slogans, fonts }) {
  const files = fonts.filter(({ file }) => file);
  if (files.reduce((size, { file }) => size + file.size, 0) > MAX_FONT_UPLOAD_BYTES) {
    throw Object.assign(new Error('slogan_font_batch_size'), { code: 'slogan_font_batch_size' });
  }
  for (const { text } of slogans) {
    const trimmed = text.trim();
    if (!trimmed || Array.from(trimmed).length > MAX_SLOGAN_LENGTH || trimmed.split('\n').length > MAX_SLOGAN_LINES) {
      throw Object.assign(new Error('invalid_slogan_text'), { code: 'invalid_slogan_text' });
    }
  }

  for (const { name, file } of files) {
    try {
      const face = new FontFace('SloganUploadCheck', await file.arrayBuffer());
      await face.load();
    } catch {
      throw Object.assign(new Error('invalid_slogan_font'), { code: 'invalid_slogan_font', fileName: name });
    }
  }
  const sloganFontUploads = {};
  for (const { id, file } of files) {
    sloganFontUploads[id] = await stageSettingsFile(file, id, 'slogan');
  }
  return {
    homeSlogans: slogans,
    homeSloganFonts: fonts.map(({ id, name }) => ({ id, name })),
    sloganFontUploads,
  };
}
