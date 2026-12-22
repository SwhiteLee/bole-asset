import { useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeftOutlined, SaveOutlined } from '@ant-design/icons';
import {
  Alert, Button, Card, Collapse, Input, Layout, Modal, Select, Spin, Tabs, Typography,
} from 'antd';
import { requestJson } from './api';
import AppearanceEditor from './AppearanceEditor';
import { prepareBranding, sameBranding } from './headerBranding';
import { prepareHomeSlogans, sameHomeSlogans, withHomeSloganDraft } from './homeSlogans';
import LibraryTreeEditor from './LibraryTreeEditor';
import PermissionEmailInput from './PermissionEmailInput';
import SiteHeader from './SiteHeader';
import ViewPermissions from './ViewPermissions';
import { navigationNameConflicts, navigationTree } from './libraryNavigation';

const { Content } = Layout;
const sections = { navigation: '素材库与分类', permissions: '权限', accent: '外观' };
const saveLabels = { navigation: '保存素材库与分类', permissions: '保存权限', accent: '保存' };
const fieldsBySection = {
  navigation: ['navigation', 'shareAddresses'],
  permissions: ['viewers', 'viewAccess', 'admins'],
  accent: ['accent', 'branding', 'homeSlogans', 'homeRecommendations'],
};
const fieldLabels = {
  ...sections, shareAddresses: '共享盘地址', viewers: '默认查看名单', viewAccess: '分类和素材库查看权限',
  admins: '管理员名单', branding: '导航外观', homeSlogans: '首页宣传语', homeRecommendations: '首页推荐',
};
const sources = { 'bj-overseas': '北京海外市场', 'cd-overseas': '成都海外市场' };
const messages = {
  access_denied: '此账号暂无素材库设置权限。',
  admin_list_locked: '只有应用发布者可以修改管理员名单。',
  share_unapproved: '素材库权限还没开通。',
  share_unavailable: '暂时连不上共享盘，请稍后重试。',
  not_found: '找不到这个文件夹，请选其他目录。',
  invalid_path: '目录路径无效，请重新选择。',
  unknown_share: '找不到该素材库，请重新选择。',
  invalid_share_address: '共享盘地址无效。请输入 Windows 共享路径或 smb:// 地址。',
  invalid_email: '请检查名单里是否有格式错误的公司邮箱。',
  invalid_view_access: '查看权限格式有误，请重新选择同事或部门。',
  unknown_view_department: '有部门已从通讯录移除或暂时不可用，请重新选择。',
  invalid_accent: '请选择有效的强调色。',
  invalid_branding: '请检查导航外观设置后重试。',
  invalid_branding_image: '这张图片无法读取。请选择有效的 PNG、JPG、WebP 或 GIF，且像素总数不超过 1600 万。',
  invalid_branding_video: '这个视频无法读取。请选择 H.264 编码的 MP4 或 VP8、VP9、AV1 编码的 WebM。',
  branding_video_unavailable: '暂时无法检查视频文件，请稍后重试。',
  branding_upload_size: '文件大小超过限制。每个 Logo 最大 2 MB，导航背景最大 10 MB。',
  invalid_branding_upload: '背景或 Logo 的上传请求有误，请重新保存。',
  branding_upload_chunk_size: '背景或 Logo 的上传被拦截，请重新保存。',
  branding_upload_incomplete: '背景或 Logo 没有传完，请重新保存。',
  branding_upload_busy: '正在上传的文件较多，请稍后重新保存。',
  branding_upload_unavailable: '背景或 Logo 暂时无法上传，请重新保存。',
  invalid_home_slogans: '请检查首页宣传语设置。',
  invalid_slogan_text: '请填写每条宣传语。每条最多 120 字、4 行。',
  invalid_slogan_font: '字体文件无法读取。请选择有效的 WOFF2、WOFF、TTF 或 OTF 文件。',
  slogan_font_unavailable: '原字体已被移除，请重新上传。',
  slogan_font_size: '单个字体文件最大 12 MB。',
  slogan_font_batch_size: '每次保存可上传总计 20 MB 的字体文件，请分次保存。',
  slogan_font_catalog_limit: '首页最多保存 40 个自定义字体。',
  invalid_slogan_upload: '字体上传请求有误，请重新保存。',
  slogan_upload_chunk_size: '字体上传被拦截，请重新保存。',
  slogan_upload_incomplete: '字体没有传完，请重新保存。',
  slogan_upload_busy: '暂存的字体较多，请稍后重新保存。',
  slogan_upload_unavailable: '字体上传暂时失败，请重新保存。',
  login_required: '登录已失效，请重新登录后保存。',
  invalid_recommendation_counts: '走马灯数量可设置为 0 到 12 项，推荐素材数量可设置为 0 到 48 项。',
  invalid_recommendation_size: '请选择有效的推荐素材大小。',
  invalid_recommendation_visible_count: '首页显示卡片数可设置为 1 到 48 张。',
  settings_upload_size: '本次上传的文件过大，请分次保存。',
  invalid_settings: '设置格式有误，请检查后重试。',
  invalid_navigation: '请检查分类和素材库名称，以及它们的所属分类。',
  duplicate_navigation_label: '同一分类下有重名条目，请在导航结构中修改。',
  navigation_copy_source_missing: '复制来源已更改或删除，请调整后重新复制。',
  library_source_required: '请选择每个素材库对应的 Share 目录。',
  settings_changed: '设置已在别处更新。读取最新版后可以继续处理你的修改。',
  settings_unavailable: '暂时无法读取或保存设置。',
};

function normalizedAddresses(emails) {
  return [...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean))].sort();
}

function retainViewRules(access, navigation) {
  const ids = new Set(navigation.map((item) => item.id));
  return { ...access, rules: Object.fromEntries(Object.entries(access.rules).filter(([id]) => ids.has(id))) };
}

function sameField(field, first, second) {
  if (field === 'accent') return first.accent === second.accent;
  if (field === 'branding') return sameBranding(first.branding, second.branding);
  if (field === 'homeSlogans') return sameHomeSlogans(first.homeSlogans, second.homeSlogans);
  if (field === 'homeRecommendations') {
    return first.homeRecommendations.featured === second.homeRecommendations.featured &&
      first.homeRecommendations.recommended === second.homeRecommendations.recommended &&
      first.homeRecommendations.visibleCount === second.homeRecommendations.visibleCount &&
      first.homeRecommendations.tileSize === second.homeRecommendations.tileSize;
  }
  if (field === 'viewers' || field === 'admins') {
    return JSON.stringify(normalizedAddresses(first[field])) === JSON.stringify(normalizedAddresses(second[field]));
  }
  if (field === 'shareAddresses') {
    const entries = (value) => Object.entries(value).filter(([, address]) => address.trim()).sort();
    return JSON.stringify(entries(first.shareAddresses)) === JSON.stringify(entries(second.shareAddresses));
  }
  if (field === 'viewAccess') {
    const sorted = (values) => [...new Set(values)].sort();
    const ordered = ({ departments, rules }) => [sorted(departments), Object.keys(rules).sort().map((id) =>
      [id, normalizedAddresses(rules[id].viewers), sorted(rules[id].departments)])];
    return JSON.stringify(ordered(first.viewAccess)) === JSON.stringify(ordered(second.viewAccess));
  }
  const treeOrder = (items) => navigationTree(items, ({ id, type, label, share, directory }, children) =>
    [id, type, label, share, directory, children]);
  return JSON.stringify(treeOrder(first.navigation)) === JSON.stringify(treeOrder(second.navigation));
}

function PermissionPicker({ id, label, description, value, options, loading, disabled, canAddManually, onChange }) {
  const selected = value.filter((email) => !options.some((option) => option.value === email))
    .map((email) => ({ value: email, label: email }));
  return (
    <div className="permission-field">
      <label htmlFor={id}>{label}</label>
      <p id={id + '-help'} className="settings-help">{description}</p>
      <Select id={id} aria-describedby={id + '-help'} mode="tags" className="viewer-select"
        tokenSeparators={[',', '，']} options={[...options, ...selected]} value={value}
        loading={loading} disabled={disabled} optionFilterProp="label"
        placeholder={disabled && !value.length ? '尚未添加' : '按姓名或公司邮箱添加'}
        onChange={onChange} />
      {canAddManually && <PermissionEmailInput label="手动添加管理员邮箱" emails={value} disabled={disabled}
        onAdd={(email) => onChange([...value, email])} />}
    </div>
  );
}

export default function SettingsPage({
  account, canManageAdmins, onPreviewAccent, exitGuard,
}) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [active, setActive] = useState('navigation');
  const [creation, setCreation] = useState(null);
  const [people, setPeople] = useState(null);
  const [mounts, setMounts] = useState(null);
  const [mountAttempt, setMountAttempt] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [notification, setNotification] = useState(null);
  const [busy, setBusy] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [conflicts, setConflicts] = useState([]);
  const [exit, setExit] = useState(null);
  const [resetSection, setResetSection] = useState(null);
  const [previewLibrary, setPreviewLibrary] = useState(null);
  const changed = draft ? Object.values(fieldsBySection).flat().filter((field) => !sameField(field, draft, saved)) : [];
  const activeChanges = fieldsBySection[active].filter((field) => changed.includes(field));
  const changedSections = Object.keys(sections).filter((section) =>
    fieldsBySection[section].some((field) => changed.includes(field)));
  const activeConflicts = fieldsBySection[active].filter((field) => conflicts.includes(field));
  const dirty = changed.length > 0 || Boolean(creation);

  useLayoutEffect(() => {
    exitGuard.current = (proceed) => {
      if (!dirty && !busy) return false;
      if (!exit) setExit(() => proceed);
      return true;
    };
    return () => { exitGuard.current = null; };
  }, [busy, dirty, exit, exitGuard]);

  useEffect(() => {
    if (!dirty && !busy) return;
    const handleUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => window.removeEventListener('beforeunload', handleUnload);
  }, [busy, dirty]);

  useEffect(() => {
    const controller = new AbortController();
    requestJson('settings', { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        const result = withHomeSloganDraft(data);
        setSaved(result);
        setDraft(result);
        onPreviewAccent(result.accent);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setNotification({ type: 'error', title: messages[error.code] ?? messages.settings_unavailable });
      });
    requestJson('settings/people', { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setPeople(result); })
      .catch(() => { if (!controller.signal.aborted) setPeople({ unavailable: true, people: [] }); });
    return () => controller.abort();
  }, [attempt, onPreviewAccent]);

  useEffect(() => {
    const controller = new AbortController();
    requestJson('settings/shares', { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setMounts(result); })
      .catch(() => {
        if (!controller.signal.aborted) setMounts((previous) => ({ ...previous, error: '暂时无法检测 Share 状态。' }));
      });
    return () => controller.abort();
  }, [mountAttempt]);

  function edit(changes) {
    setDraft((previous) => ({ ...previous, ...(typeof changes === 'function' ? changes(previous) : changes) }));
    if (!needsRefresh) setNotification(null);
  }

  function editBranding(changes) {
    setDraft((previous) => ({ ...previous, branding: { ...previous.branding, ...changes } }));
    if (!needsRefresh) setNotification(null);
  }

  function selectAccent(accent) {
    edit({ accent });
    onPreviewAccent(accent);
  }

  async function refreshLatest() {
    setBusy(true);
    try {
      const latest = withHomeSloganDraft(await requestJson('settings'));
      const rebased = { ...latest };
      const unresolved = [];
      for (const field of changed) {
        if (sameField(field, draft, latest)) continue;
        rebased[field] = draft[field];
        if (conflicts.includes(field) || !sameField(field, latest, saved)) unresolved.push(field);
      }
      rebased.viewAccess = retainViewRules(rebased.viewAccess, rebased.navigation);
      setSaved(latest);
      setDraft(rebased);
      setConflicts(unresolved);
      setNeedsRefresh(false);
      setNotification(unresolved.length ? {
        type: 'warning', title: unresolved.map((field) => fieldLabels[field]).join('、') + '同时被修改，请在对应页签选择要保留的版本。',
      } : { type: 'info', title: '已载入最新版，你的修改已保留。' });
      onPreviewAccent(rebased.accent);
    } catch (error) {
      setNotification({ type: 'error', title: messages[error.code] ?? messages.settings_unavailable });
    } finally {
      setBusy(false);
    }
  }

  function resolveFields(fields, useLatest) {
    if (useLatest) {
      const replacement = Object.fromEntries(fields.map((field) => [field, saved[field]]));
      edit(replacement);
      if (fields.includes('accent')) onPreviewAccent(saved.accent);
    }
    setConflicts((previous) => previous.filter((field) => !fields.includes(field)));
    setNotification(null);
  }

  async function save(fields) {
    if (!fields.length) return true;
    if (fields.includes('navigation')) {
      let problem;
      if (draft.navigation.some((item) => !item.label.trim())) problem = messages.invalid_navigation;
      else if (navigationNameConflicts(draft.navigation, saved.navigation).size) problem = messages.duplicate_navigation_label;
      if (problem) {
        setActive('navigation');
        setNotification({ type: 'error', title: problem });
        return false;
      }
    }
    setBusy(true);
    setNotification(null);
    try {
      const payload = { ...saved };
      for (const section of fields) payload[section] = draft[section];
      payload.viewers = normalizedAddresses(payload.viewers);
      payload.admins = normalizedAddresses(payload.admins);
      if (fields.includes('branding')) Object.assign(payload, await prepareBranding(draft.branding));
      if (fields.includes('homeSlogans')) Object.assign(payload, await prepareHomeSlogans(draft.homeSlogans));
      else delete payload.homeSlogans;
      const result = withHomeSloganDraft(await requestJson('settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }));
      const remaining = { ...result };
      for (const section of changed) {
        if (!fields.includes(section)) remaining[section] = draft[section];
      }
      if (fields.includes('navigation') && !fields.includes('viewAccess') && changed.includes('viewAccess')) {
        const rules = { ...remaining.viewAccess.rules };
        for (const { id, copyOf } of draft.navigation) {
          if (copyOf && Object.hasOwn(result.viewAccess.rules, id)) rules[id] = result.viewAccess.rules[id];
        }
        remaining.viewAccess = { ...remaining.viewAccess, rules };
      }
      remaining.viewAccess = retainViewRules(remaining.viewAccess, remaining.navigation);
      setSaved(result);
      setDraft(remaining);
      onPreviewAccent(remaining.accent);
      setNotification({ type: 'success', title: '设置已保存' });
      return true;
    } catch (error) {
      setNeedsRefresh(error.code === 'settings_changed');
      const title = error.fileName ? '无法读取字体「' + error.fileName + '」。请在管理字体中移除后重试。'
        : messages[error.code] ?? messages.settings_unavailable;
      setNotification({ type: 'error', title });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const sourceNotice = people?.unavailable ? '暂时无法读取中枢通讯录，可以先填写公司邮箱。'
    : people?.sources?.filter((source) => !source.available)
      .map(({ id }) => (sources[id] ?? id) + '通讯录还没开通').join('，');
  const options = people?.people.map(({ name, email }) => ({ value: email, label: name + ' · ' + email })) ?? [];

  function finishExit() {
    setExit(null);
    exit();
  }

  return (
    <Layout className="app-layout settings-app">
      <SiteHeader
        navigation={draft?.navigation ?? []}
        libraryId={previewLibrary}
        onLibrary={setPreviewLibrary}
        account={account} canManage branding={draft?.branding}
        preview
      />
      <Content className="settings-scroll">
        <div className="main settings-main">
          <Typography.Title level={1}>素材库设置</Typography.Title>
          {notification && (
            <Alert className="settings-notice" showIcon type={notification.type} title={notification.title}
              action={needsRefresh ? <Button size="small" loading={busy} onClick={refreshLatest}>读取最新版</Button> :
                !draft && <Button size="small" onClick={() => {
                  setNotification(null);
                  setAttempt((value) => value + 1);
                }}>重试</Button>}
            />
          )}
          {!draft && !notification && <div className="empty loading" role="status"><Spin /> 正在读取设置</div>}
          {draft && <>
            <Tabs className="settings-tabs" activeKey={active} onChange={setActive} animated={false} items={[
              { key: 'navigation', label: sections.navigation, children: (
                <>
                  <LibraryTreeEditor items={draft.navigation} savedItems={saved.navigation} mounts={mounts} saving={busy}
                    creation={creation} onCreationChange={setCreation} shareAddresses={saved.shareAddresses}
                    onChange={(update) => edit((previous) => ({
                      navigation: typeof update === 'function' ? update(previous.navigation) : update,
                    }))}
                    onRefreshMounts={() => setMountAttempt((value) => value + 1)}
                  />
                  {mounts?.items?.length > 0 && <Collapse className="share-address-settings" items={[{
                    key: 'addresses', label: '共享盘地址', children: <div className="share-address-fields">
                      <p className="settings-help">填写与服务器挂载根目录对应的 SMB 地址，供资源管理器和 Finder 使用。</p>
                      {mounts.items.map(({ id, name }) => <label key={id}>
                        <span>{name}</span>
                        <Input value={draft.shareAddresses[id] ?? ''} disabled={busy}
                          placeholder="smb://服务器/共享名" onChange={(event) => {
                            edit({ shareAddresses: { ...draft.shareAddresses, [id]: event.target.value } });
                          }} />
                      </label>)}
                    </div>,
                  }]} />}
                </>
              ) },
              { key: 'permissions', label: sections.permissions, children: (
                <Card>
                  <ViewPermissions navigation={saved.navigation} viewers={draft.viewers} access={draft.viewAccess}
                    people={people?.people} loading={!people} sources={sources} disabled={busy} onChange={edit} />
                  <div className="permission-admins">
                    <PermissionPicker id="library-admins" label="应用管理员"
                      description={canManageAdmins ? '管理员可查看全部素材库，并管理权限和外观。' : '只有应用发布者可以修改管理员名单。'}
                      value={draft.admins} options={options} loading={!people} disabled={busy || !canManageAdmins}
                      canAddManually={canManageAdmins}
                      onChange={(admins) => edit({ admins })} />
                  </div>
                  {sourceNotice && <Alert className="settings-notice" type="info" showIcon title={sourceNotice} />}
                </Card>
              ) },
              { key: 'accent', label: sections.accent, children: (
                <AppearanceEditor accent={draft.accent} branding={draft.branding} slogans={draft.homeSlogans} disabled={busy}
                  recommendations={draft.homeRecommendations} onRecommendations={(homeRecommendations) => edit({ homeRecommendations })}
                  onAccent={selectAccent} onBranding={editBranding} onSlogans={(homeSlogans) => edit({ homeSlogans })} />
              ) },
            ]} />
            {activeConflicts.map((field) => <Alert key={field} showIcon type="warning" className="settings-notice"
              title={'「' + fieldLabels[field] + '」在别处也有修改'}
              description="使用最新版会丢弃这项本地修改。保留我的修改后，可以再次保存。"
              action={<div className="library-editor-tools">
                <Button size="small" disabled={busy} onClick={() => resolveFields([field], true)}>使用最新版</Button>
                <Button size="small" disabled={busy} onClick={() => resolveFields([field], false)}>保留我的修改</Button>
              </div>}
            />)}
          </>}
          <div className="settings-actions">
            {draft && <>
              {changedSections.length > 0 && <span className="settings-dirty">未保存 {changedSections.map((section) => sections[section]).join('、')}</span>}
              <Button disabled={busy || !activeChanges.length} onClick={() => setResetSection(active)}>重置</Button>
              <Button icon={<SaveOutlined aria-hidden="true" />} type="primary" loading={busy}
                disabled={needsRefresh || !activeChanges.length || Boolean(activeConflicts.length) || (active === 'navigation' && Boolean(creation))}
                onClick={() => save(activeChanges)}>
                {saveLabels[active]}
              </Button>
            </>}
            <Button href="#/" icon={<ArrowLeftOutlined aria-hidden="true" />}>返回首页</Button>
          </div>
        </div>
      </Content>
      {resetSection && <Modal
        open centered title="重置这个页签？" okText="重置" okButtonProps={{ danger: true }}
        onCancel={() => setResetSection(null)} onOk={() => {
          resolveFields(fieldsBySection[resetSection], true);
          setResetSection(null);
        }}
      >
        <p>「{sections[resetSection]}」会恢复为上次载入或保存的设置。</p>
      </Modal>}
      {exit && <Modal open centered title="离开设置？" onCancel={busy ? undefined : () => setExit(null)}
        closable={!busy} mask={{ closable: !busy }} keyboard={!busy} footer={[
          <Button key="stay" disabled={busy} onClick={() => setExit(null)}>继续编辑</Button>,
          <Button key="discard" danger disabled={busy} onClick={finishExit}>放弃修改并离开</Button>,
          <Button key="save" type="primary" loading={busy}
            disabled={Boolean(creation) || needsRefresh || conflicts.length > 0}
            onClick={async () => {
              if (await save(changed)) finishExit();
              else setExit(null);
            }}>保存并离开</Button>,
        ]}>
        {creation ? '请先完成或取消正在新建的条目。' : needsRefresh || conflicts.length ?
          '请先处理设置冲突，再保存修改。' : '你的设置还有未保存的更改。'}
      </Modal>}
    </Layout>
  );
}
