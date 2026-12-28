export const modelExtensions = new Set(['GLB', 'GLTF', 'FBX']);

export function isModelAsset(asset) {
  return modelExtensions.has(String(asset?.extension ?? '').trim().toUpperCase());
}
