import { useId, useState } from 'react';
import { Button, Input, Space, Typography } from 'antd';

export const emailPattern = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/;

export default function PermissionEmailInput({ label, emails, disabled, onAdd }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const errorId = useId();

  function add() {
    const email = value.trim().toLowerCase();
    if (disabled || !email) return;
    if (!emailPattern.test(email)) {
      setError('请输入完整的公司邮箱');
      return;
    }
    if (emails.some((current) => current.trim().toLowerCase() === email)) {
      setError('这个邮箱已在当前名单中');
      return;
    }
    onAdd(email);
    setValue('');
    setError('');
  }

  return <div className="permission-email-entry">
    <Space.Compact className="permission-email-input">
      <Input aria-label={label} aria-describedby={error ? errorId : undefined} inputMode="email"
        placeholder="手动输入公司邮箱" disabled={disabled} value={value} status={error ? 'error' : undefined}
        onChange={(event) => { setValue(event.target.value); setError(''); }}
        onPressEnter={add} />
      <Button disabled={disabled || !value.trim()} onClick={add}>添加邮箱</Button>
    </Space.Compact>
    {error && <Typography.Text id={errorId} type="danger" role="alert">{error}</Typography.Text>}
  </div>;
}
