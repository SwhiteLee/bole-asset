import { useContext } from 'react';
import {
  CheckOutlined, DesktopOutlined, HeartOutlined, MoonOutlined, SettingOutlined, ShoppingCartOutlined,
  SunOutlined, UserOutlined,
} from '@ant-design/icons';
import { Avatar, Badge, Button, Dropdown, Layout } from 'antd';
import { ColorModeContext, DARK_HEADER_COLOR } from './appearance';
import { useCollections } from './collections';
import LibraryMenu from './LibraryMenu';
import { libraryHref } from './libraryNavigation';
import { isDarkBackground, useBackgroundTone, useBrandingUrl } from './headerBranding';

function AccountMenu({ account, canManage, onOpenFavorites, onOpenCart }) {
  const { preference, setPreference } = useContext(ColorModeContext);
  const name = account.name?.trim();
  const initials = name && Array.from(name.replace(/\s+/g, '')).slice(-2).join('');
  const identity = (
    <div className="account-identity">
      {name && <strong>{name}</strong>}
      {account.email && <span>{account.email}</span>}
      {account.build && <span className="account-build">版本 {account.build}</span>}
    </div>
  );
  const modeItems = [
    { key: 'system', label: '跟随系统', icon: <DesktopOutlined aria-hidden="true" /> },
    { key: 'light', label: '明亮模式', icon: <SunOutlined aria-hidden="true" /> },
    { key: 'dark', label: '黑暗模式', icon: <MoonOutlined aria-hidden="true" /> },
  ].map((item) => ({
    ...item,
    role: 'menuitemradio',
    'aria-checked': preference === item.key,
    extra: preference === item.key ? <CheckOutlined aria-hidden="true" /> : undefined,
  }));
  const items = [
    { key: 'favorites', label: '我的收藏', icon: <HeartOutlined />, disabled: !onOpenFavorites },
    { key: 'cart', label: '购物车', icon: <ShoppingCartOutlined aria-hidden="true" />, disabled: !onOpenCart },
    { type: 'divider' },
    ...modeItems,
  ];
  if (canManage) {
    items.push({ type: 'divider' }, {
      key: 'settings', label: <a href="#/settings">设置</a>, icon: <SettingOutlined />,
    });
  }
  return (
    <Dropdown trigger={['click']} placement="bottomRight" menu={{
      items: name || account.email ? [{ key: 'account', type: 'group', label: identity, children: items }] : items,
      onClick: ({ key }) => {
        if (key === 'system' || key === 'light' || key === 'dark') setPreference(key);
        if (key === 'favorites') onOpenFavorites?.();
        if (key === 'cart') onOpenCart?.();
      },
    }}>
      <Button className="account-menu-button" type="text" shape="circle"
        aria-label="账户菜单" aria-haspopup="menu" title={name || '账户菜单'}
        icon={<Avatar className="account-avatar" src={account.avatar || undefined} icon={initials ? undefined : <UserOutlined />}>
          {initials}
        </Avatar>} />
    </Dropdown>
  );
}

function HeaderArtwork({ url, branding, tone, onVideoReady }) {
  const video = branding.background?.kind === 'video';
  const backgroundColor = video ? (tone ? `rgb(${tone.join(', ')})` : DARK_HEADER_COLOR) : undefined;
  return (
    <div className="site-header-artwork" aria-hidden="true">
      {url && <div className="site-header-image" style={{
        backgroundImage: video ? undefined : 'url(' + JSON.stringify(url) + ')',
        backgroundColor,
        '--header-blur': branding.blur + 'px',
      }}>
        {video && <video key={url} className="site-header-video" src={url} autoPlay muted loop playsInline
          onLoadedData={onVideoReady} />}
      </div>}
      <div className="site-header-shade" style={{ backgroundColor: branding.shadeColor, opacity: branding.shadeOpacity / 100 }} />
      <div className="site-header-gradient" style={{
        backgroundImage: `linear-gradient(${branding.gradientAngle}deg, transparent 22%, ${branding.gradientColor})`,
        opacity: branding.gradientOpacity / 100,
      }} />
    </div>
  );
}

export default function SiteHeader({
  navigation, libraryId, onLibrary = (id) => { window.location.hash = libraryHref(id); }, preview,
  account, canManage, collectionPage, returnLibrary, children, branding,
}) {
  const { mode } = useContext(ColorModeContext);
  const collections = useCollections();
  const onOpenFavorites = collections.viewer ? () => { window.location.hash = '#/favorites'; } : undefined;
  const onOpenCart = collections.viewer ? () => { window.location.hash = '#/cart'; } : undefined;
  const toggleCollection = (page, open) => {
    if (collectionPage === page && returnLibrary) window.location.hash = returnLibrary;
    else open?.();
  };
  const lightLogo = useBrandingUrl('logo', branding?.logo);
  const darkLogo = useBrandingUrl('darkLogo', branding?.darkLogo);
  const background = useBrandingUrl('background', branding?.background);
  const { tone, onVideoReady } = useBackgroundTone(background, branding?.background);
  const hasArtwork = Boolean(background) || branding?.shadeOpacity > 0 || branding?.gradientOpacity > 0;
  const darkBase = background ? branding.background?.kind === 'video' : mode === 'dark';
  const baseColor = darkBase ? DARK_HEADER_COLOR : '#ffffff';
  const darkHeader = hasArtwork ? isDarkBackground(tone, branding, baseColor) : mode === 'dark';
  const darkArtwork = hasArtwork && darkHeader;
  const lightArtwork = hasArtwork && !darkHeader && mode === 'dark';
  const logo = darkHeader ? darkLogo ?? lightLogo : lightLogo ?? darkLogo;
  return (
    <Layout.Header className={`site-header gallery-header${darkArtwork ? ' dark-branding' : ''}${lightArtwork ? ' light-branding' : ''}`}>
      {hasArtwork && <HeaderArtwork url={background} branding={branding} tone={tone} onVideoReady={onVideoReady} />}
      <div className="site-header-inner">
        <a className="brand" href="#/" aria-label="BOLE ASSETS">
          {logo ? <img className="brand-logo" src={logo} alt="BOLE ASSETS" /> : 'BOLE ASSETS'}
        </a>
        <LibraryMenu navigation={navigation} libraryId={libraryId} onLibrary={onLibrary} preview={preview} />
        <div className={children ? 'header-actions header-actions-search' : 'header-actions'}>
          {children}
          {account && <div className="account-actions">
            <Button type="text" className="favorites-filter"
              aria-label="我的收藏" title="我的收藏" aria-pressed={collectionPage === 'favorites'} disabled={!onOpenFavorites}
              icon={<HeartOutlined aria-hidden="true" />}
              onClick={() => toggleCollection('favorites', onOpenFavorites)} />
            <Button type="text" className="header-cart" disabled={!onOpenCart} aria-label="购物车" title="购物车"
              aria-pressed={collectionPage === 'cart'} onClick={() => toggleCollection('cart', onOpenCart)}
              icon={<Badge count={collections.cart.length} size="small" offset={[3, 1]}>
                <ShoppingCartOutlined aria-hidden="true" />
              </Badge>} />
            <AccountMenu account={account} canManage={canManage} onOpenFavorites={onOpenFavorites} onOpenCart={onOpenCart} />
          </div>}
        </div>
      </div>
    </Layout.Header>
  );
}
