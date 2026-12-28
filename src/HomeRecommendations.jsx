import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LeftOutlined, ReloadOutlined, RightOutlined, ArrowRightOutlined } from '@ant-design/icons';
import { Button, Carousel, Empty, Flex, Spin } from 'antd';
import { apiUrl, requestJson } from './api';
import { assetParams } from './MediaPlayback';
import { libraryAssetHref } from './libraryNavigation';
import HomeSlogan, { sloganShade } from './HomeSlogan';
import useCarouselPlayback from './useCarouselPlayback';

const thumbnailColumns = { small: 5, medium: 4, large: 3 };
const minimumSloganHeight = 300;
const featuredInterval = 6500;
const recommendationInterval = 13000;
const firstResultsPollInterval = 500;
const firstResultsPollLimit = 4;
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';
const recommendationKey = ({ id, library }) => library.id + ':' + id;

function fillRecommendations(previous, incoming, otherSection, failed, limit) {
  const used = new Set(otherSection.map(recommendationKey));
  const result = [];
  for (const asset of [...previous, ...incoming]) {
    if (result.length === limit) break;
    const key = recommendationKey(asset);
    if (used.has(key) || failed.has(key)) continue;
    used.add(key);
    result.push(asset);
  }
  return result;
}

function Recommendation({ asset, featured = false, priority = false, onMissing }) {
  const [retry, setRetry] = useState(0);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onError = () => {
    if (retry < 4) {
      timer.current = setTimeout(() => setRetry((value) => value + 1), 900 * (retry + 1));
    } else {
      onMissing(asset);
    }
  };
  return <a className={featured ? 'home-feature' : 'home-tile'}
    href={libraryAssetHref(asset.library.id, asset.path)} title={asset.name}>
    <img className={featured ? 'home-feature-image' : 'home-tile-image'}
      data-preserve-alpha={!featured && asset.preserveAlpha ? true : undefined}
      src={apiUrl('preview', assetParams(asset, asset.library, { size: featured ? 'feature' : 'thumb', retry }))}
      loading={priority ? 'eager' : 'lazy'} alt="" onError={onError} />
    <span className={featured ? 'home-feature-caption' : 'home-tile-caption'}>
      <span className="home-asset-library">{asset.library.name}</span>
      <strong className="home-asset-name">{asset.name}</strong>
      <ArrowRightOutlined className="home-asset-arrow" aria-hidden="true" />
    </span>
  </a>;
}

export default function HomeRecommendations({ slogans, settings }) {
  const featuredLimit = settings?.featured ?? 6;
  const recommendedLimit = settings?.recommended ?? 24;
  const hidden = featuredLimit === 0 && recommendedLimit === 0;
  const tileSize = settings?.tileSize ?? 'medium';
  const columns = thumbnailColumns[tileSize];
  const visibleCount = settings?.visibleCount ?? 8;
  const [board, setBoard] = useState({ featured: [], items: [], pending: true });
  const [sloganSeed] = useState(Math.random);
  const [showHeroSlogan, setShowHeroSlogan] = useState(false);
  const failed = useRef(new Set());
  const [retry, setRetry] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(() => window.matchMedia(reducedMotionQuery).matches);
  const featuredSlides = useRef(null);
  const thumbnailSlides = useRef(null);
  const hero = useRef(null);
  const recommendations = useRef(null);

  useEffect(() => {
    const preference = window.matchMedia(reducedMotionQuery);
    const sync = () => setReduceMotion(preference.matches);
    preference.addEventListener('change', sync);
    sync();
    return () => preference.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (hidden) return undefined;
    const controller = new AbortController();
    const deadline = Date.now() + 45000;
    let timer;
    let poll = 0;
    let featured = [];
    let items = [];
    async function load() {
      try {
        const next = await requestJson('recommendations', { signal: controller.signal });
        if (controller.signal.aborted) return;
        featured = fillRecommendations(featured, next.featured, items, failed.current, featuredLimit);
        items = fillRecommendations(items, next.items, featured, failed.current, recommendedLimit);
        const pending = next.pending && Date.now() < deadline
          && (featured.length < featuredLimit || items.length < recommendedLimit);
        setBoard({ featured, items, pending });
        if (pending) {
          const waitingForFirstResults = !featured.length && !items.length && poll < firstResultsPollLimit;
          poll += 1;
          timer = setTimeout(load, waitingForFirstResults ? firstResultsPollInterval : 1600);
        }
      } catch {
        if (!controller.signal.aborted) setBoard((previous) => ({ ...previous, pending: false, error: true }));
      }
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [retry, hidden, featuredLimit, recommendedLimit]);

  function removeMissing(asset) {
    const key = recommendationKey(asset);
    if (failed.current.has(key)) return;
    failed.current.add(key);
    const show = (entry) => recommendationKey(entry) !== key;
    setBoard((previous) => ({ ...previous, featured: previous.featured.filter(show), items: previous.items.filter(show) }));
  }

  const { featured, items } = board;
  const hasFeatured = !hidden && featured.length > 0;
  useLayoutEffect(() => {
    const stage = hero.current;
    if (!stage) return undefined;
    const updateVisibility = () => setShowHeroSlogan(stage.clientHeight >= minimumSloganHeight);
    updateVisibility();
    const observer = new ResizeObserver(updateVisibility);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [hasFeatured]);

  const groups = [];
  for (let offset = 0; offset < items.length; offset += visibleCount) {
    groups.push(items.slice(offset, offset + visibleCount));
  }

  const restartFeatured = useCarouselPlayback(hero, featuredSlides, !hidden && featured.length > 1 && !reduceMotion, featuredInterval);
  const restartRecommendations = useCarouselPlayback(recommendations, thumbnailSlides, !hidden && groups.length > 1 && !reduceMotion,
    recommendationInterval);
  const slogan = slogans[Math.floor(sloganSeed * slogans.length)];
  if (hidden) return <HomeSlogan slogan={slogan} standalone />;

  if (!featured.length && !items.length) {
    return <>
      <HomeSlogan slogan={slogan} standalone />
      {board.pending ? <div className="home-board-status" role="status">
        <Spin size="small" /> <span>正在准备推荐素材</span>
      </div> : <Empty className="home-board-status" image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={board.error ? '暂时无法读取推荐素材' : '暂无可推荐的素材'}>
        {board.error && <Button onClick={() => {
          failed.current.clear();
          setBoard({ featured: [], items: [], pending: true });
          setRetry((value) => value + 1);
        }}>重试</Button>}
      </Empty>}
    </>;
  }

  const cardsInFirstGroup = groups[0]?.length ?? 0;
  const heroSlogan = showHeroSlogan ? slogan : null;
  return <div className="home-recommendations" data-size={tileSize} data-board={groups.length > 0 || undefined}
    style={{
      '--home-tile-columns': columns,
      '--home-board-rows': Math.ceil(cardsInFirstGroup / columns),
      '--home-board-rows-compact': Math.ceil(cardsInFirstGroup / 2),
    }}>
    {hasFeatured ? <section ref={hero} className="home-hero home-slogan-stage" aria-label="精选素材走马灯"
      style={sloganShade(heroSlogan)}>
      {heroSlogan && <HomeSlogan slogan={heroSlogan} />}
      <Carousel ref={featuredSlides} effect="fade" beforeChange={restartFeatured}
        speed={reduceMotion ? 0 : 460} dots={featured.length > 1}
        lazyLoad="ondemand">
        {featured.map((asset, index) => <div key={recommendationKey(asset)}>
          <Recommendation asset={asset} featured priority={index === 0} onMissing={removeMissing} />
        </div>)}
      </Carousel>
      {featured.length > 1 && <>
        <Button className="home-hero-arrow previous" type="text" shape="circle" aria-label="上一张精选"
          icon={<LeftOutlined aria-hidden="true" />} onClick={() => featuredSlides.current?.prev()} />
        <Button className="home-hero-arrow next" type="text" shape="circle" aria-label="下一张精选"
          icon={<RightOutlined aria-hidden="true" />} onClick={() => featuredSlides.current?.next()} />
      </>}
    </section> : <HomeSlogan slogan={slogan} standalone />}
    {groups.length > 0 && <section ref={recommendations} className="home-board" aria-labelledby="home-board-title">
      <Flex className="home-board-heading" align="center" justify="space-between" gap={12}>
        <h2 id="home-board-title">推荐素材</h2>
        {groups.length > 1 && <Button type="text" size="small" icon={<ReloadOutlined aria-hidden="true" />}
          onClick={() => thumbnailSlides.current?.next()}>换一组</Button>}
      </Flex>
      <Carousel ref={thumbnailSlides} dots={false} beforeChange={restartRecommendations}
        speed={reduceMotion ? 0 : 440} lazyLoad="ondemand">
        {groups.map((group) => <div key={recommendationKey(group[0])}>
          <div className="home-board-grid">
            {group.map((asset) => <Recommendation key={recommendationKey(asset)} asset={asset} onMissing={removeMissing} />)}
          </div>
        </div>)}
      </Carousel>
    </section>}
  </div>;
}
