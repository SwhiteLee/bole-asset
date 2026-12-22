import { useState } from 'react';
import { DeleteOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, ColorPicker, InputNumber, Segmented, Slider, Upload } from 'antd';
import { accentPresets, DEFAULT_ACCENT } from './appearance';
import { brandingFileKind, brandingSlots } from './headerBranding';
import HomeSloganEditor from './HomeSloganEditor';

function AssetUpload({ slot, asset, disabled, onChange }) {
  const [error, setError] = useState('');
  const { label, maxBytes, size, accept, formats } = brandingSlots[slot];
  const isLogo = slot !== 'background';

  function choose(file) {
    const kind = brandingFileKind(slot, file.name);
    if (!kind || !file.size || file.size > maxBytes) {
      setError(!kind ? '支持的格式为 ' + formats + '。' : '请选择有效且不超过 ' + size + ' 的文件。');
    } else {
      setError('');
      onChange({ [slot]: { file, name: file.name, kind, uploadId: crypto.randomUUID() } });
    }
    return Upload.LIST_IGNORE;
  }

  return (
    <div className="appearance-upload">
      <div className="appearance-file" aria-label={label + '文件'}>
        {asset ? <span title={asset.name}>{asset.name}</span> : <span className="settings-help">尚未上传</span>}
      </div>
      <div className="appearance-upload-actions">
        <Upload accept={accept} showUploadList={false} beforeUpload={choose} disabled={disabled}>
          <Button icon={<UploadOutlined aria-hidden="true" />} size={isLogo ? 'small' : undefined} disabled={disabled}>
            {(asset ? '更换' : '上传') + (isLogo ? ' Logo' : '背景')}
          </Button>
        </Upload>
        {asset && <Button type="text" icon={<DeleteOutlined aria-hidden="true" />} size={isLogo ? 'small' : undefined} disabled={disabled}
          onClick={() => { setError(''); onChange({ [slot]: null }); }}>
          {isLogo ? '移除 Logo' : '移除背景'}
        </Button>}
      </div>
      {!isLogo && <p className="settings-help appearance-file-limit">{formats} · 最大 {size}</p>}
      {error && <Alert type="error" showIcon title={error} />}
    </div>
  );
}

function NumberControl({ id, label, unit, min = 0, max, value, disabled, onChange }) {
  return (
    <div className="appearance-effect-row">
      <label htmlFor={id}>{label}</label>
      <div className="appearance-number">
        <Slider ariaLabelForHandle={label + '滑杆'} min={min} max={max} value={value} disabled={disabled}
          tooltip={{ formatter: (number) => number + unit }} onChange={onChange} />
        <InputNumber id={id} min={min} max={max} precision={0} value={value} suffix={unit}
          disabled={disabled} onChange={(next) => { if (next !== null) onChange(next); }} />
      </div>
    </div>
  );
}

function ColorControl({ id, label, value, disabled, onChange }) {
  return (
    <div className="appearance-effect-row">
      <label htmlFor={id}>{label}</label>
      <ColorPicker id={id} aria-label={label} value={value} format="hex" showText disabledAlpha
        disabled={disabled} onChange={(color) => onChange(color.toHexString())} />
    </div>
  );
}

export default function AppearanceEditor({
  accent, branding, slogans, recommendations, disabled, onAccent, onBranding, onSlogans, onRecommendations,
}) {
  return (
    <Card className="appearance-editor">
      <div className="appearance-identity">
        <section aria-labelledby="appearance-accent-title">
          <h2 id="appearance-accent-title">强调色</h2>
          <div className="appearance-controls">
            <div className="accent-swatches" role="group" aria-label="预设强调色">
              {accentPresets.map(([name, color]) => (
                <button key={color} type="button" className="accent-swatch"
                  title={name} aria-label={name} aria-pressed={accent === color}
                  disabled={disabled} style={{ '--swatch': color }} onClick={() => onAccent(color)} />
              ))}
            </div>
            <ColorPicker id="accent-picker" aria-label="自选强调色" value={accent} format="hex"
              showText disabledAlpha disabled={disabled} onChange={(color) => onAccent(color.toHexString())}
            />
            <Button disabled={disabled || accent === DEFAULT_ACCENT} onClick={() => onAccent(DEFAULT_ACCENT)}>
              恢复默认
            </Button>
          </div>
        </section>
        <section aria-labelledby="appearance-logo-title">
          <h2 id="appearance-logo-title">BOLE ASSETS Logo</h2>
          {['logo', 'darkLogo'].map((slot) => (
            <div key={slot} className="appearance-logo-row" role="group" aria-label={brandingSlots[slot].label}>
              <h3>{brandingSlots[slot].label}</h3>
              <AssetUpload slot={slot} asset={branding[slot]} disabled={disabled} onChange={onBranding} />
            </div>
          ))}
          <p className="settings-help appearance-logo-formats">{brandingSlots.logo.formats} · 每版最大 {brandingSlots.logo.size}</p>
        </section>
      </div>
      <section className="appearance-background" aria-labelledby="appearance-background-title">
        <h2 id="appearance-background-title">导航栏背景</h2>
        <AssetUpload slot="background" asset={branding.background} disabled={disabled} onChange={onBranding} />
        <div className="appearance-effects">
          <section aria-label="压暗与模糊">
            <h3>压暗与模糊</h3>
            <ColorControl id="header-shade-color" label="压暗颜色" value={branding.shadeColor} disabled={disabled}
              onChange={(shadeColor) => onBranding({ shadeColor })} />
            <NumberControl id="header-shade-opacity" label="压暗不透明度" unit="%" max={100} value={branding.shadeOpacity}
              disabled={disabled} onChange={(shadeOpacity) => onBranding({ shadeOpacity })} />
            <NumberControl id="header-blur" label="毛玻璃模糊" unit="px" max={32} value={branding.blur}
              disabled={disabled} onChange={(blur) => onBranding({ blur })} />
          </section>
          <section aria-label="线性渐变">
            <h3>线性渐变</h3>
            <ColorControl id="header-gradient-color" label="渐变颜色" value={branding.gradientColor} disabled={disabled}
              onChange={(gradientColor) => onBranding({ gradientColor })} />
            <NumberControl id="header-gradient-opacity" label="渐变不透明度" unit="%" max={100} value={branding.gradientOpacity}
              disabled={disabled} onChange={(gradientOpacity) => onBranding({ gradientOpacity })} />
            <NumberControl id="header-gradient-angle" label="渐变角度" unit="°" max={360} value={branding.gradientAngle}
              disabled={disabled} onChange={(gradientAngle) => onBranding({ gradientAngle })} />
          </section>
        </div>
      </section>
      <section className="appearance-background" aria-labelledby="appearance-recommendations-title">
        <h2 id="appearance-recommendations-title">首页推荐</h2>
        <div className="appearance-effects appearance-recommendations">
          <NumberControl id="home-featured-count" label="走马灯数量" max={12} unit="项" value={recommendations.featured}
            disabled={disabled} onChange={(featured) => onRecommendations({ ...recommendations, featured })} />
          <NumberControl id="home-recommended-count" label="推荐素材总数" max={48} unit="项" value={recommendations.recommended}
            disabled={disabled} onChange={(recommended) => onRecommendations({ ...recommendations, recommended })} />
          <NumberControl id="home-visible-count" label="首页显示卡片数" min={1} max={48} unit="张" value={recommendations.visibleCount}
            disabled={disabled} onChange={(visibleCount) => onRecommendations({ ...recommendations, visibleCount })} />
          <div className="appearance-effect-row">
            <span id="home-recommendation-size">推荐素材大小</span>
            <Segmented aria-labelledby="home-recommendation-size" value={recommendations.tileSize} disabled={disabled}
              options={[{ label: '小', value: 'small' }, { label: '中', value: 'medium' }, { label: '大', value: 'large' }]}
              onChange={(tileSize) => onRecommendations({ ...recommendations, tileSize })} />
          </div>
        </div>
        <p className="settings-help recommendation-count-help">显示卡片数控制每组同时铺多少张。推荐素材总数设为 0 可隐藏推荐区。</p>
      </section>
      <HomeSloganEditor settings={slogans} disabled={disabled} onChange={onSlogans} />
    </Card>
  );
}
