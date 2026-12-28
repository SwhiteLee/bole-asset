export function apiUrl(endpoint, params = {}) {
  return `./api/${endpoint}?${new URLSearchParams(params)}`;
}

export async function requestJson(endpoint, { params, ...options } = {}) {
  const response = await fetch(apiUrl(endpoint, params), options);
  let result;
  try {
    result = await response.json();
  } catch (error) {
    if (response.ok) throw error;
  }
  if (!response.ok) {
    const code = result?.error ?? { 401: 'login_required', 403: 'access_denied', 413: 'settings_upload_size' }[response.status];
    const error = new Error(code ?? 'HTTP ' + response.status);
    error.code = code;
    throw error;
  }
  return result;
}

const settingsUploadChunkBytes = 512 * 1024;

export async function stageSettingsFile(file, id, purpose) {
  const endpoint = purpose === 'branding' ? 'branding-upload' : 'slogan-font-upload';
  for (let offset = 0; offset < file.size; offset += settingsUploadChunkBytes) {
    const end = Math.min(file.size, offset + settingsUploadChunkBytes);
    try {
      const result = await requestJson('settings/' + endpoint, {
        method: 'POST',
        params: { id, size: file.size, offset },
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file.slice(offset, end),
      });
      if (result?.received !== end) {
        throw Object.assign(new Error('Incomplete upload'), { code: purpose + '_upload_incomplete' });
      }
    } catch (error) {
      error.code ??= purpose + '_upload_unavailable';
      throw error;
    }
  }
  return { name: file.name, uploadId: id };
}
