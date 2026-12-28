import { useMemo, useState } from 'react';
import { FolderOutlined, PictureOutlined } from '@ant-design/icons';
import { Radio, Tree, TreeSelect } from 'antd';
import { ancestorsOf, navigationTree } from './libraryNavigation';
import PermissionEmailInput, { emailPattern } from './PermissionEmailInput';

const defaultKey = 'default';
const scopePrefix = 'scope:';
const departmentPrefix = 'department:';
const emailPrefix = 'email:';

function buildRoster(people, sources) {
  const tree = [];
  const nodes = new Map();
  const names = new Map();
  for (const person of people) {
    const placements = person.placements ?? [];
    const primary = placements.find(({ department }) => department.length) ?? placements[0];
    for (const placement of placements) {
      const { source, department } = placement;
      let parent = nodes.get(source);
      if (!parent) {
        parent = { value: 'source:' + source, title: sources[source] ?? source, children: [], checkable: false, selectable: false };
        nodes.set(source, parent);
        tree.push(parent);
      }
      let path = source;
      for (const name of department) {
        path += '/' + name;
        let branch = nodes.get(path);
        if (!branch) {
          const selectionLabel = (sources[source] ?? source) + ' / ' + path.slice(source.length + 1).replaceAll('/', ' / ');
          branch = { value: departmentPrefix + path, title: name, selectionLabel, children: [] };
          nodes.set(path, branch);
          parent.children.push(branch);
          names.set(branch.value, branch.selectionLabel);
        }
        parent = branch;
      }
      if (placement === primary) {
        const value = emailPrefix + person.email;
        const title = person.name === person.email ? person.email : person.name + ' · ' + person.email;
        parent.children.push({ value, title, selectionLabel: title });
        names.set(value, title);
      }
    }
  }

  const collator = new Intl.Collator('zh-CN');
  function sortBranch(branch) {
    branch.sort((first, second) => Number(Boolean(second.children)) - Number(Boolean(first.children)) ||
      collator.compare(first.title, second.title));
    for (const node of branch) {
      if (node.children) sortBranch(node.children);
    }
  }
  sortBranch(tree);
  return { tree, names };
}

function ViewerPicker({ value, people, sources, loading, disabled, onChange }) {
  const [search, setSearch] = useState('');
  const { tree, names } = useMemo(() => buildRoster(people ?? [], sources), [people, sources]);
  const selected = [
    ...value.viewers.map((email) => ({ value: emailPrefix + email, label: names.get(emailPrefix + email) ?? email })),
    ...value.departments.map((key) => ({
      value: departmentPrefix + key,
      label: names.get(departmentPrefix + key) ?? key,
    })),
  ];
  const email = search.trim().toLowerCase();
  const candidate = emailPrefix + email;
  const addEmail = emailPattern.test(email) && !names.has(candidate) && !value.viewers.includes(email);
  return (
    <div className="permission-field">
      <label htmlFor="library-viewers">可查看的同事</label>
      <TreeSelect
        className="viewer-select"
        id="library-viewers"
        aria-label="可查看的同事"
        treeData={addEmail ? [...tree, { value: candidate, title: '添加 ' + email }] : tree}
        value={selected}
        treeNodeLabelProp="selectionLabel"
        treeCheckable
        treeCheckStrictly
        allowClear
        maxTagCount={4}
        listHeight={350}
        loading={loading}
        disabled={disabled}
        placeholder="搜索姓名、部门或输入公司邮箱"
        treeDefaultExpandedKeys={Object.keys(sources).map((source) => 'source:' + source)}
        showSearch={{
          searchValue: search,
          onSearch: setSearch,
          filterTreeNode: (input, node) => node.title.toLowerCase().includes(input.trim().toLowerCase()),
        }}
        onChange={(next) => {
          const viewers = [];
          const departments = [];
          for (const { value: key } of next) {
            if (key.startsWith(emailPrefix)) viewers.push(key.slice(emailPrefix.length));
            if (key.startsWith(departmentPrefix)) departments.push(key.slice(departmentPrefix.length));
          }
          setSearch('');
          onChange({ viewers: viewers.sort(), departments: departments.sort() });
        }}
      />
      <PermissionEmailInput label="手动添加可查看同事的邮箱" emails={value.viewers} disabled={disabled}
        onAdd={(email) => onChange({ ...value, viewers: [...value.viewers, email].sort() })} />
    </div>
  );
}

export default function ViewPermissions({ navigation, viewers, access, people, loading, sources, disabled, onChange }) {
  const [target, setTarget] = useState(defaultKey);
  const item = target.startsWith(scopePrefix) ? navigation.find((node) => node.id === target.slice(scopePrefix.length)) : null;
  const isDefault = !item;
  const defaultRule = { viewers, departments: access.departments };
  const ancestorId = item && ancestorsOf(navigation, item.id).reverse().find((id) => Object.hasOwn(access.rules, id));
  const inherited = ancestorId ? access.rules[ancestorId] : defaultRule;
  const sourceName = ancestorId ? navigation.find(({ id }) => id === ancestorId)?.label : '默认查看权限';
  const override = item && Object.hasOwn(access.rules, item.id) ? access.rules[item.id] : null;
  const rule = isDefault ? defaultRule : override ?? inherited;

  function changeRule(next) {
    if (isDefault) {
      onChange({ viewers: next.viewers, viewAccess: { ...access, departments: next.departments } });
      return;
    }
    const rules = next ? { ...access.rules, [item.id]: next } : { ...access.rules };
    if (!next) delete rules[item.id];
    onChange({ viewAccess: { ...access, rules } });
  }

  const items = navigationTree(navigation, (node, children) => ({
    key: scopePrefix + node.id,
    title: node.label,
    icon: node.type === 'category' ? <FolderOutlined /> : <PictureOutlined />,
    children,
  }));
  return (
    <div className="library-editor-grid view-permissions-grid">
      <div className="library-editor-nav">
        <div className="library-editor-nav-heading"><h2>授权范围</h2></div>
        <Tree aria-label="权限范围" className="library-editor-tree" blockNode showIcon defaultExpandAll
          selectedKeys={[isDefault ? defaultKey : target]}
          onSelect={([key]) => { if (key) setTarget(key); }}
          treeData={[{ key: defaultKey, title: '默认查看权限', children: items }]} />
      </div>
      <section className="view-permission-panel" aria-label="查看权限">
        <h2>{item?.label ?? '默认查看权限'}</h2>
        {isDefault ? <p className="settings-help">用于没有单独设置权限的分类和素材库。</p> : <>
          <Radio.Group aria-label="授权方式" value={override ? 'custom' : 'inherit'} disabled={disabled}
            options={[
              { value: 'inherit', label: '继承上级权限' },
              { value: 'custom', label: '单独设置' },
            ]}
            onChange={({ target: option }) => changeRule(option.value === 'custom' ? inherited : null)} />
          <p className="settings-help">
            {override ? (item.type === 'category' ? '这份名单用于继承本分类权限的下级。' : '这份名单用于当前素材库。')
              : '当前使用「' + sourceName + '」的名单。'}
          </p>
        </>}
        <ViewerPicker key={item?.id ?? defaultKey} value={rule} people={people} sources={sources} loading={loading}
          disabled={disabled || (!isDefault && !override)} onChange={changeRule} />
        {(isDefault || override) && <p className="settings-help view-permission-help">
          {rule.viewers.length || rule.departments.length ? '选中部门会授权给该部门及下级部门的同事。' : '名单为空时，只有应用发布者和管理员可以查看。'}
        </p>}
      </section>
    </div>
  );
}
