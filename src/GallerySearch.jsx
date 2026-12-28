import { useState } from 'react';
import { CloseOutlined, FilterOutlined, FolderOpenOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, Dropdown, Input, Space } from 'antd';
import { DEFAULT_SEARCH_SCOPE, searchScopes } from './libraryNavigation';

function menuOptions(options) {
  return options.map(({ value, label, options: children }) => children
    ? { key: 'group:' + label, type: 'group', label, children: menuOptions(children) }
    : { key: 'value:' + value, label });
}

function SearchFilter({ label, defaultValue, value, options, icon, open, onOpen, onChange }) {
  const active = value !== defaultValue;
  const choices = options.flatMap((option) => option.options ?? [option]);
  const description = label + ' · ' + (choices.find((option) => option.value === value)?.label ?? value);
  return (
    <span className={'search-filter' + (active ? ' search-filter-active' : '')}>
      <Dropdown trigger={['click']} placement="bottomLeft" open={open} onOpenChange={onOpen}
        menu={{
          className: 'search-filter-menu', items: menuOptions(options), selectable: true,
          selectedKeys: ['value:' + value],
          onClick: ({ key }) => {
            onChange(key.slice('value:'.length));
            onOpen(false);
          },
        }}>
        <button type="button" className="search-options-button" aria-label={label} aria-expanded={open}
          aria-haspopup="menu" title={description}>{icon}</button>
      </Dropdown>
      {active && <button type="button" className="search-filter-clear" aria-label={'恢复默认' + label}
        title={'恢复默认' + label} onClick={() => { onChange(defaultValue); onOpen(false); }}>
        <CloseOutlined aria-hidden="true" />
      </button>}
    </span>
  );
}

export default function GallerySearch({
  query, onQuery, scope, onScope, type, onType, types, canSearch, onSearch,
}) {
  const [openFilter, setOpenFilter] = useState(null);
  const show = (filter) => (open) => setOpenFilter((current) => open ? filter : current === filter ? null : current);
  return (
    <form className="gallery-search" role="search" onSubmit={(event) => {
      event.preventDefault();
      if (canSearch) {
        setOpenFilter(null);
        onSearch();
      }
    }}>
      <Space.Compact block>
        <Input className="search-input" allowClear aria-label="搜索素材"
          placeholder="搜索文件名" maxLength={160} value={query}
          onChange={(event) => onQuery(event.target.value)}
          prefix={<span className="search-filters">
            <SearchFilter label="搜索范围" defaultValue={DEFAULT_SEARCH_SCOPE} value={scope} options={searchScopes}
              icon={<FolderOpenOutlined aria-hidden="true" />} open={openFilter === 'scope'} onOpen={show('scope')} onChange={onScope} />
            <SearchFilter label="搜索类型" defaultValue="all" value={type} options={types}
              icon={<FilterOutlined aria-hidden="true" />} open={openFilter === 'type'} onOpen={show('type')} onChange={onType} />
          </span>} />
        <Button className="search-submit" type="primary" htmlType="submit" disabled={!canSearch} aria-label="搜索" title="搜索"
          icon={<SearchOutlined aria-hidden="true" />} />
      </Space.Compact>
    </form>
  );
}
