import { useEffect, useRef, useState } from 'react';
import { Button, Input, Space } from 'antd';
import { requestJson } from './api';
import { directoryStatuses } from './DirectoryPicker';
import { configuredShareLocation, platformAddress, sharePlatform } from './shareAddress';

const addressErrors = {
  invalid_share_address: '请输入 Windows 共享路径或 smb:// 地址。',
  invalid_path: '共享盘地址格式有误。请检查后重试。',
  share_address_unmapped: '没有匹配的共享盘。请先在「共享盘地址」配置并保存对应的挂载根目录。',
  not_found: '找不到这个文件夹，请检查地址。',
};

function addressError(code) {
  return addressErrors[code] ?? directoryStatuses[code]?.message ?? '暂时无法检查这个地址。';
}

export default function ShareAddressInput({ id, root, directory, disabled, onResolve, onPendingChange }) {
  const platform = sharePlatform();
  const example = platform === 'windows' ? '\\\\服务器\\共享名\\文件夹' : 'smb://服务器/共享名/文件夹';
  const currentAddress = platformAddress(configuredShareLocation(root), directory ?? '', platform);
  const [address, setAddress] = useState(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const request = useRef(null);
  const value = address ?? currentAddress;
  const pending = Boolean(value.trim() && value.trim() !== currentAddress);

  useEffect(() => () => request.current?.abort(), []);

  function changeAddress(next) {
    request.current?.abort();
    request.current = null;
    setAddress(next);
    setError('');
    setChecking(false);
    onPendingChange?.(Boolean(next.trim() && next.trim() !== currentAddress));
  }

  async function useAddress(input) {
    const next = input.trim();
    if (!next || disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setChecking(true);
    try {
      const { status, share, directory, label } = await requestJson('settings/share-directory', {
        params: { address: next }, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (status !== 'available') {
        setError(addressError(status));
        return;
      }
      setAddress(null);
      onPendingChange?.(false);
      onResolve({ share, directory }, label);
    } catch (error) {
      if (!controller.signal.aborted) setError(addressError(error.code));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setChecking(false);
      }
    }
  }

  function paste(event) {
    const pasted = event.clipboardData.getData('text/plain').trim();
    const unquoted = pasted.startsWith('"') ? pasted.slice(1) : pasted;
    if (!unquoted.startsWith('\\\\') && !/^smb:\/\//i.test(unquoted)) return;
    event.preventDefault();
    changeAddress(pasted);
    useAddress(pasted);
  }

  return <>
    <label htmlFor={id}>直接输入 Share 地址</label>
    <Space.Compact block>
      <Input id={id} value={value} disabled={disabled} allowClear spellCheck={false}
        status={error ? 'error' : undefined} aria-describedby={error ? id + '-error' : undefined}
        placeholder={example} onPaste={paste} onChange={(event) => changeAddress(event.target.value)}
        onPressEnter={() => { if (pending) useAddress(value); }} />
      <Button loading={checking} disabled={disabled || !pending} onClick={() => useAddress(value)}>使用地址</Button>
    </Space.Compact>
    {error && <span className="library-name-error" id={id + '-error'} role="alert">{error}</span>}
  </>;
}
