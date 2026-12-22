export function sharePlatform() {
  const platform = navigator.userAgentData?.platform || navigator.platform;
  if (/^win/i.test(platform)) return 'windows';
  if (/^mac/i.test(platform)) return 'mac';
  return 'other';
}

export function platformAddress(location, path, platform) {
  if (!location) return '';
  const parts = [...location.parts, ...path.split('/').filter(Boolean)];
  if (platform === 'windows') return '\\\\' + [location.host, ...parts].join('\\');
  return 'smb://' + location.host + '/' + parts.map(encodeURIComponent).join('/');
}

export function configuredShareLocation(address) {
  if (!address?.startsWith('\\\\')) return null;
  const [host, ...parts] = address.slice(2).split('\\');
  return { host, parts };
}
