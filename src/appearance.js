import { theme } from 'antd';
import { createContext } from 'react';

export const ColorModeContext = createContext(null);
export const DARK_HEADER_COLOR = '#1b1c1e';
export const DEFAULT_ACCENT = '#3249dc';

export const accentPresets = [
  ['蓝色', DEFAULT_ACCENT],
  ['红色', '#c92232'],
  ['绿色', '#166a53'],
  ['紫色', '#703fc4'],
  ['橙色', '#e4a12e'],
  ['黑色', '#202530'],
];

function channels(color) {
  return color.slice(1).match(/../g).map((channel) => Number.parseInt(channel, 16));
}

function mix(rgb, target, fraction) {
  return '#' + rgb.map((channel) =>
    Math.round(channel * (1 - fraction) + target * fraction).toString(16).padStart(2, '0')).join('');
}

function relativeLuminance(rgb) {
  const [red, green, blue] = rgb.map((channel) => {
    const ratio = channel / 255;
    return ratio <= 0.04045 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function brightenForDarkMode(color) {
  const rgb = channels(color);
  const minLuminance = 0.32;
  if (relativeLuminance(rgb) >= minLuminance) return color;

  let low = 0;
  let high = 1;
  for (let step = 0; step < 8; step++) {
    const fraction = (low + high) / 2;
    if (relativeLuminance(channels(mix(rgb, 255, fraction))) < minLuminance) low = fraction;
    else high = fraction;
  }
  return mix(rgb, 255, high);
}

export function accentPalette(value, mode) {
  const preferred = /^#[0-9a-f]{6}$/i.test(value ?? '') ? value : DEFAULT_ACCENT;
  const dark = mode === 'dark';
  const accent = dark ? brightenForDarkMode(preferred) : preferred;
  const rgb = channels(accent);
  const luminance = relativeLuminance(rgb);
  const white = luminance <= 0.179;
  const soft = dark ? mix(rgb, 28, 0.86) : mix(rgb, 255, 0.92);
  const ink = dark ? mix(rgb, 255, 0.14) : (luminance <= 0.125 ? accent : '#17202e');
  return {
    accent, soft,
    onAccent: white ? '#ffffff' : '#000000',
    ink,
    hover: mix(rgb, white ? 0 : 255, 0.12),
    active: dark ? mix(rgb, 0, 0.08) : mix(rgb, white ? 0 : 255, 0.22),
  };
}

function darkAlgorithm(seed, mapToken) {
  return { ...theme.darkAlgorithm(seed, mapToken), colorPrimary: seed.colorPrimary };
}

export function appTheme(palette, mode) {
  const dark = mode === 'dark';
  const container = dark ? DARK_HEADER_COLOR : '#ffffff';
  return {
    algorithm: dark ? darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: palette.accent,
      colorPrimaryHover: palette.hover,
      colorPrimaryActive: palette.active,
      colorPrimaryBg: palette.soft,
      colorLink: palette.ink,
      colorText: dark ? '#ededf0' : '#252522',
      colorTextSecondary: dark ? '#a9aaaf' : '#656460',
      colorTextPlaceholder: dark ? '#919299' : '#74726c',
      colorBorder: dark ? '#434449' : '#e3e1dc',
      colorBorderSecondary: dark ? '#323337' : '#eeece8',
      colorBgLayout: dark ? '#151618' : '#fdfcfb',
      colorBgContainer: container,
      borderRadius: 6,
      borderRadiusSM: 4,
      borderRadiusLG: 8,
      controlHeight: 36,
      controlHeightSM: 28,
      controlHeightLG: 40,
      boxShadowSecondary: dark ? '0 6px 20px rgba(0, 0, 0, .38)' : '0 6px 20px rgba(20, 25, 38, .09)',
      fontFamily: 'Geist, Inter, "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif',
    },
    components: {
      Layout: { headerBg: container, headerHeight: 64, headerPadding: 0 },
      Button: { primaryColor: palette.onAccent, defaultShadow: 'none', primaryShadow: 'none', dangerShadow: 'none' },
      Card: { headerHeight: 50, headerPadding: 20, bodyPadding: 20 },
      Modal: { titleFontSize: 16 },
      Tabs: { inkBarColor: palette.ink, itemSelectedColor: palette.ink, itemHoverColor: palette.ink },
      Select: { optionHeight: 34, optionSelectedBg: palette.soft, optionSelectedColor: palette.ink },
      Tree: { nodeSelectedBg: palette.soft, nodeSelectedColor: palette.ink, titleHeight: 32 },
      Menu: {
        itemSelectedColor: palette.ink,
        itemSelectedBg: palette.soft,
        horizontalItemSelectedColor: palette.ink,
        horizontalItemSelectedBg: 'transparent',
        horizontalItemHoverBg: 'transparent',
        itemHoverColor: palette.ink,
        itemHeight: 34,
        itemBorderRadius: 4,
        subMenuItemBorderRadius: 6,
        horizontalItemBorderRadius: 4,
      },
    },
  };
}
