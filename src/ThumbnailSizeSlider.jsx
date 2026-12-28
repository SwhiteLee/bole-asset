import { Slider } from 'antd';

const sizes = ['small', 'medium', 'large'];
const labels = ['小缩略图', '中缩略图', '大缩略图'];
const labelAt = (index) => labels[index];

export default function ThumbnailSizeSlider({ value, onChange }) {
  return <div className="thumbnail-size-control">
    <span>缩略图</span>
    <Slider className="thumbnail-size-slider" min={0} max={sizes.length - 1} step={1} dots
      value={sizes.indexOf(value)} onChange={(index) => onChange(sizes[index])}
      ariaLabelForHandle="缩略图大小" ariaValueTextFormatterForHandle={labelAt}
      tooltip={{ formatter: labelAt }} />
  </div>;
}
