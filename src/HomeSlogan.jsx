import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiUrl } from './api';

export function sloganShade(slogan) {
  return { '--slogan-shade': (slogan?.shadeWidth ?? 0) + '%' };
}

function useSloganFont(font) {
  const file = font?.file;
  const id = font?.id;
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    if (!file && !id) return undefined;
    let canceled = false;
    let face;
    async function load() {
      const source = file ? await file.arrayBuffer() : 'url(' + JSON.stringify(apiUrl('slogan-font', { id })) + ')';
      face = new FontFace('HomeSloganUpload', source, { weight: '400 700' });
      await face.load();
      if (canceled) return;
      document.fonts.add(face);
      setLoaded({ file, id, family: face.family });
    }
    load().catch(() => { if (!canceled) setLoaded({ file, id, error: true }); });
    return () => {
      canceled = true;
      if (face) document.fonts.delete(face);
    };
  }, [file, id]);
  return loaded?.file === file && loaded?.id === id ? loaded : null;
}

function fitSlogan(heading) {
  const stage = heading.parentElement;
  heading.style.removeProperty('--slogan-fit-size');
  const reserved = Number.parseFloat(getComputedStyle(stage).getPropertyValue('--slogan-caption-space'));
  const available = stage.clientHeight - heading.offsetTop - reserved;
  if (available <= 0 || heading.scrollHeight <= available) return;

  let minimum = 10;
  let maximum = Number.parseFloat(getComputedStyle(heading).fontSize);
  while (maximum - minimum > 1) {
    const size = (minimum + maximum) / 2;
    heading.style.setProperty('--slogan-fit-size', size + 'px');
    if (heading.scrollHeight <= available) minimum = size;
    else maximum = size;
  }
  heading.style.setProperty('--slogan-fit-size', minimum + 'px');
}

export default function HomeSlogan({ slogan, standalone = false, preview = false }) {
  const heading = useRef(null);
  const font = useSloganFont(slogan?.font);
  useLayoutEffect(() => {
    const element = heading.current;
    if (!element || standalone) return undefined;
    fitSlogan(element);
    const observer = new ResizeObserver(() => fitSlogan(element));
    observer.observe(element.parentElement);
    return () => observer.disconnect();
  }, [slogan, font?.family, standalone]);

  if (!slogan) return null;

  const Heading = preview ? 'p' : 'h1';
  const text = slogan.text || (preview ? '在这里预览宣传语' : '');
  const lines = text.split('\n');
  return <>
    <Heading ref={heading} className="home-slogan"
      data-font-family={slogan.fontFamily} data-weight={slogan.weight} data-italic={slogan.italic || undefined} style={{
        '--slogan-font-size': slogan.size + 'px',
        '--slogan-scale': slogan.size / 46,
        '--slogan-lines': lines.length,
        '--slogan-color': standalone && slogan.color === '#ffffff' ? 'var(--text)' : slogan.color,
        '--slogan-font': font?.family,
        fontWeight: slogan.weight,
      }}>
      {lines.map((line, index) => (
        <span key={index} className="home-slogan-line">{line || '\u00a0'}</span>
      ))}
    </Heading>
    {preview && font?.error && <span className="slogan-preview-error" role="status">此字体无法显示，请更换字体文件。</span>}
  </>;
}
