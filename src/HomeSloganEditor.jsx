import { useState } from 'react';
import { DeleteOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, ColorPicker, Input, InputNumber, Modal, Select, Slider, Upload } from 'antd';
import HomeSlogan, { sloganShade } from './HomeSlogan';
import { createSlogan, FONT_ACCEPT, fontFileError, MAX_SLOGAN_FONTS, MAX_SLOGAN_LENGTH, MAX_SLOGANS } from './homeSlogans';

const presets = [
  { value: 'serif', label: '衬线' },
  { value: 'sans', label: '无衬线' },
];
const weights = [
  { value: 400, label: '常规' },
  { value: 600, label: '中粗' },
  { value: 700, label: '粗体' },
];

export default function HomeSloganEditor({ settings: { slogans, fonts }, disabled, onChange }) {
  const [activeId, setActiveId] = useState(null);
  const [uploadNotice, setUploadNotice] = useState('');
  const [managingFonts, setManagingFonts] = useState(false);
  const slogan = slogans.find(({ id }) => id === activeId) ?? slogans[0];
  const font = fonts.find(({ id }) => id === slogan?.font?.id);
  const fontOptions = [...presets, ...fonts.map(({ id, name }) => ({ value: id, label: name }))];

  function edit(changes) {
    onChange({ fonts, slogans: slogans.map((item) => item.id === slogan.id ? { ...item, ...changes } : item) });
  }

  function add() {
    const next = createSlogan();
    setActiveId(next.id);
    onChange({ fonts, slogans: [...slogans, next] });
  }

  function fontSettings(selection) {
    return selection
      ? { fontFamily: 'upload', font: { id: selection.id, name: selection.name } }
      : { fontFamily: 'serif', font: null };
  }

  function upload(file, batch) {
    if (file.uid !== batch[0].uid) return Upload.LIST_IGNORE;
    const added = [];
    const skipped = [];
    for (const candidate of batch) {
      const error = fontFileError(candidate);
      if (error) {
        skipped.push('「' + candidate.name + '」' + (error === 'slogan_font_size' ? '超过 12 MB' : '格式无效'));
      } else if (fonts.length + added.length < MAX_SLOGAN_FONTS) {
        added.push({ id: crypto.randomUUID(), name: candidate.name, file: candidate });
      } else {
        skipped.push('「' + candidate.name + '」超出字体库容量');
      }
    }
    setUploadNotice(skipped.join('、'));
    if (added.length) {
      onChange({
        fonts: [...fonts, ...added],
        slogans: slogans.map((item) => item.id === slogan?.id ? { ...item, ...fontSettings(added[0]) } : item),
      });
    }
    return Upload.LIST_IGNORE;
  }

  function removeFont(id) {
    onChange({
      fonts: fonts.filter((item) => item.id !== id),
      slogans: slogans.map((item) => item.font?.id === id ? { ...item, ...fontSettings() } : item),
    });
  }

  const fontControls = <>
    <div className="slogan-font-upload">
      <Upload multiple accept={FONT_ACCEPT} showUploadList={false} disabled={disabled} beforeUpload={upload}>
        <Button size="small" icon={<UploadOutlined />} disabled={disabled}>上传字体</Button>
      </Upload>
      {fonts.length > 0 && <Button type="text" size="small" disabled={disabled}
        onClick={() => setManagingFonts(true)}>管理字体 ({fonts.length})</Button>}
      <span className="settings-help">可多选 WOFF2、WOFF、TTF、OTF，单个最大 12 MB</span>
    </div>
    {uploadNotice && <Alert type="warning" showIcon title="有字体未能加入"
      description={uploadNotice} closable onClose={() => setUploadNotice('')} />}
  </>;

  return (
    <section className="appearance-slogans" aria-labelledby="appearance-slogans-title">
      <div className="slogan-editor-heading">
        <h2 id="appearance-slogans-title">首页宣传语</h2>
        <Button size="small" icon={<PlusOutlined />} disabled={disabled || slogans.length >= MAX_SLOGANS}
          onClick={add}>添加宣传语</Button>
      </div>
      <p className="settings-help slogan-editor-help">每次进入首页随机显示一条。删除全部宣传语后，首页不显示文字。</p>
      {slogan && <>
        <div className="slogan-editor-selection">
          <Select aria-label="选择要编辑的宣传语" disabled={disabled} value={slogan.id}
            onChange={setActiveId} options={slogans.map(({ id, text }, index) => ({
              value: id, label: text.trim().split('\n')[0] || '新宣传语 ' + (index + 1),
            }))} />
          <Button type="text" icon={<DeleteOutlined />} disabled={disabled}
            onClick={() => onChange({ fonts, slogans: slogans.filter(({ id }) => id !== slogan.id) })}>删除</Button>
        </div>
        <div className="slogan-editor-grid">
          <div className="slogan-editor-fields">
            <label htmlFor="slogan-text">宣传语</label>
            <Input.TextArea id="slogan-text" rows={4} disabled={disabled} value={slogan.text}
              placeholder="输入宣传语，回车换行" count={{ show: true, max: MAX_SLOGAN_LENGTH, strategy: (text) => Array.from(text).length }}
              onChange={(event) => edit({ text: event.target.value })} />
            <div className="slogan-format-grid">
              <div className="slogan-font-field">
                <label htmlFor="slogan-font">字体</label>
                <Select id="slogan-font" className="slogan-font-select" disabled={disabled} value={slogan.font?.id ?? slogan.fontFamily}
                  options={fontOptions}
                  labelRender={({ label }) => <span className="slogan-font-name" title={label}>{label}</span>}
                  onChange={(id) => {
                    const selection = fonts.find((item) => item.id === id);
                    edit(selection ? fontSettings(selection) : { fontFamily: id, font: null });
                  }} />
              </div>
              <div>
                <label htmlFor="slogan-size">字号</label>
                <InputNumber id="slogan-size" min={18} max={72} precision={0} suffix="px" disabled={disabled}
                  value={slogan.size} onChange={(size) => { if (size !== null) edit({ size }); }} />
              </div>
              <div>
                <label htmlFor="slogan-weight">字重</label>
                <Select id="slogan-weight" disabled={disabled} options={weights} value={slogan.weight}
                  onChange={(weight) => edit({ weight })} />
              </div>
              <div>
                <label htmlFor="slogan-color">文字颜色</label>
                <ColorPicker id="slogan-color" disabled={disabled} showText disabledAlpha format="hex"
                  value={slogan.color} onChange={(color) => edit({ color: color.toHexString() })} />
              </div>
              <Checkbox checked={slogan.italic} disabled={disabled}
                onChange={(event) => edit({ italic: event.target.checked })}>斜体</Checkbox>
            </div>
            {fontControls}
          </div>
          <div className="slogan-editor-preview">
            <label htmlFor="slogan-shade-width">走马灯横向压暗范围</label>
            <div className="appearance-number">
              <Slider ariaLabelForHandle="走马灯横向压暗范围" max={100}
                value={slogan.shadeWidth} disabled={disabled} tooltip={{ formatter: (value) => value + '%' }}
                onChange={(shadeWidth) => edit({ shadeWidth })} />
              <InputNumber id="slogan-shade-width" min={0} max={100} precision={0} suffix="%" disabled={disabled}
                value={slogan.shadeWidth} onChange={(shadeWidth) => { if (shadeWidth !== null) edit({ shadeWidth }); }} />
            </div>
            <div className="slogan-preview home-slogan-stage" aria-label="宣传语效果预览" style={sloganShade(slogan)}>
              <HomeSlogan slogan={{ ...slogan, font }} preview />
            </div>
            <p className="settings-help">范围按走马灯宽度计算，0% 关闭横向压暗。文字支持最多 4 行。</p>
          </div>
        </div>
      </>}
      {!slogan && fontControls}
      <Modal open={managingFonts} centered title="管理字体" footer={null} onCancel={() => setManagingFonts(false)}>
        <p className="settings-help">移除字体后，正在使用该字体的宣传语会恢复为衬线。点击外观的「保存」后生效。</p>
        {fonts.length ? <ul className="slogan-font-list">
          {fonts.map(({ id, name }) => <li key={id}>
            <span title={name}>{name}</span>
            <Button type="text" size="small" disabled={disabled} icon={<DeleteOutlined />}
              aria-label={'移除 ' + name} onClick={() => removeFont(id)} />
          </li>)}
        </ul> : <p className="settings-help">还没有上传字体。</p>}
      </Modal>
    </section>
  );
}
