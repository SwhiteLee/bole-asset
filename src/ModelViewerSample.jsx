import { useEffect, useRef, useState } from 'react';
import { Select, Spin, Switch } from 'antd';
import { CodeSandboxOutlined, PauseOutlined, PlayCircleOutlined, StepBackwardOutlined } from '@ant-design/icons';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { assetParams } from './MediaPlayback';
import { readModel, frameModel, releaseObject } from './modelScene';
import { createModes } from './modelViews';
import { orientationGizmo } from './orientationGizmo';

function modelMeshes(root) {
  const meshes = [];
  root.traverse((node) => { if (node.isMesh) meshes.push(node); });
  return meshes;
}

function materialList(material) {
  return Array.isArray(material) ? material : [material];
}

function modelStats(root) {
  let vertices = 0;
  let triangles = 0;
  const materials = new Set();
  const textureSources = new Set();
  const bounds = new THREE.Box3().setFromObject(root);
  const meshes = modelMeshes(root);
  meshes.forEach((mesh) => {
    const position = mesh.geometry?.attributes?.position;
    vertices += position?.count || 0;
    triangles += mesh.geometry?.index ? mesh.geometry.index.count / 3 : (position?.count || 0) / 3;
    materialList(mesh.material).forEach((material) => {
      if (!material) return;
      materials.add(material);
      Object.values(material).forEach((value) => {
        if (value?.isTexture) textureSources.add(value.source || value);
      });
    });
  });
  const size = bounds.isEmpty() ? new THREE.Vector3() : bounds.getSize(new THREE.Vector3());
  return {
    vertices: Math.round(vertices),
    triangles: Math.round(triangles),
    meshes: meshes.length,
    materials: materials.size,
    textures: textureSources.size,
    dimensions: [size.x, size.z, size.y].map((value) => Number(value.toFixed(2))),
  };
}

function StatsPanel({ stats, visible }) {
  if (!stats || !visible) return null;
  return (
    <dl className="model-viewer-stats" aria-label="模型统计信息">
      <div><dt>渲染三角面</dt><dd>{stats.triangles.toLocaleString()}</dd></div>
      <div><dt>渲染顶点</dt><dd>{stats.vertices.toLocaleString()}</dd></div>
      <div><dt>网格</dt><dd>{stats.meshes}</dd></div>
      <div><dt>贴图</dt><dd>{stats.textures ? stats.textures + ' 张' : '纯色'}</dd></div>
      <div><dt>材质</dt><dd>{stats.materials}</dd></div>
      <div><dt>{stats.format} 文件大小</dt><dd>{(stats.size / 1048576).toFixed(2)} MB</dd></div>
      <div className="model-stats-extent"><dt>宽 × 深 × 高</dt><dd>{stats.dimensions.join(' × ')}</dd></div>
    </dl>
  );
}

function AnimationBar({ names, durations, selected, playing, loop, time, onSelect, onToggle, onToggleLoop, onStart, onSeek }) {
  if (!names.length) return null;
  const duration = durations[selected] || 0;
  return (
    <div className="model-animation-bar" role="group" aria-label="动画播放">
      <span className="model-animation-label">动画</span>
      <Select aria-label="选择动画" size="small" className="model-animation-select" value={selected} onChange={onSelect}
        options={names.map((name, index) => ({ value: index, label: name + ' · ' + (durations[index] || 0).toFixed(2) + ' s' }))} />
      <button type="button" aria-label={playing ? '暂停动画' : '播放动画'} title={playing ? '暂停动画' : '播放动画'}
        onClick={onToggle}>{playing ? <PauseOutlined /> : <PlayCircleOutlined />}</button>
      <button type="button" aria-label="回到动画开头" title="回到动画开头" onClick={onStart}><StepBackwardOutlined /></button>
      <button type="button" className={loop ? 'is-active' : ''} aria-pressed={loop} aria-label="循环播放" title="循环播放" onClick={onToggleLoop}>循环</button>
      <input className="model-animation-timeline" type="range" min="0" max={duration || 1} step="0.01"
        value={Math.min(time, duration || 0)} aria-label="动画进度" onChange={(event) => onSeek(Number(event.target.value))} />
      <span className="model-animation-time">{time.toFixed(2)} / {duration.toFixed(2)} s</span>
    </div>
  );
}

function ThreeModelViewer({ asset, library, compact = false, controls = false, autoRotate = false,
  loadingText = '' }) {
  const mount = useRef(null);
  const animationRef = useRef(null);
  const applyViewRef = useRef(null);
  const uvCanvasRef = useRef(null);
  const wireframeRestoreRef = useRef(false);
  const [state, setState] = useState({
    loading: true, error: '', stats: null, mode: 'material', textures: true,
    wireframe: false, bounds: false, statsVisible: true, names: [], durations: [],
    selected: 0, playing: false, loop: true, time: 0,
  });
  const { path, library: libraryKey, libraryId } = assetParams(asset, library);
  useEffect(() => {
    const container = mount.current;
    const controller = new AbortController();
    const { signal } = controller;
    let renderer, orbit, observer, gizmo, modes, scene, object, animation, frame;
    function dispose() {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      orbit?.dispose();
      gizmo?.dispose();
      modes?.dispose();
      animation?.mixer?.stopAllAction();
      animation?.mixer?.uncacheRoot(object);
      releaseObject(scene || object);
      renderer?.domElement.remove();
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer = scene = object = animation = modes = orbit = gizmo = null;
      animationRef.current = applyViewRef.current = null;
    }
    async function start() {
      const model = await readModel({ path, library: libraryKey, libraryId }, signal);
      object = model.object;
      if (signal.aborted) { releaseObject(object); return; }
      const clips = model.clips.filter((clip) => Number.isFinite(clip.duration) && clip.duration > 0 && clip.tracks?.length);
      animation = {
        mixer: clips.length ? new THREE.AnimationMixer(object) : null,
        names: clips.map((clip, index) => clip.name?.trim() || '动画 ' + (index + 1)),
        durations: clips.map((clip) => clip.duration), selected: 0, playing: !!clips.length, loop: true, time: 0,
      };
      animation.actions = clips.map((clip) => animation.mixer.clipAction(clip));
      animation.actions[0]?.play();
      animation.mixer?.update(0);
      animationRef.current = animation;
      const stats = controls ? { ...modelStats(object), size: model.size, format: asset.extension } : null;
      const layout = frameModel(object, 1, controls);
      scene = layout.scene;
      const { camera, extent, fit } = layout;
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact ? 1.5 : 2));
      container.appendChild(renderer.domElement);
      orbit = new OrbitControls(camera, renderer.domElement);
      orbit.enabled = controls;
      orbit.autoRotate = autoRotate;
      orbit.autoRotateSpeed = -3.6;
      orbit.minDistance = extent * .16;
      orbit.maxDistance = extent * 9;
      let view = 'angle';
      let dirty = true;
      const select = (next) => {
        view = next;
        orbit.target.set(0, 0, 0);
        fit(view);
        orbit.update();
        dirty = true;
      };
      orbit.addEventListener('start', () => { view = null; });
      orbit.addEventListener('change', () => { dirty = true; });
      function resize() {
        const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        if (view && !autoRotate) select(view);
        else if (view) { fit(view); view = null; }
        dirty = true;
      }
      resize();
      observer = new ResizeObserver(resize);
      observer.observe(container);
      if (controls) {
        gizmo = orientationGizmo(container, camera, select, (dx, dy) => {
          view = null;
          const offset = camera.position.clone().sub(orbit.target);
          const spherical = new THREE.Spherical().setFromVector3(offset);
          spherical.theta -= dx * .014;
          spherical.phi -= dy * .014;
          spherical.makeSafe();
          camera.position.copy(orbit.target).add(offset.setFromSpherical(spherical));
          orbit.update();
          dirty = true;
        });
        modes = createModes(object, scene, layout.grid, renderer, uvCanvasRef.current);
        applyViewRef.current = (settings) => {
          modes.show(settings);
          dirty = true;
          setState((previous) => ({ ...previous, ...settings }));
        };
      }
      let last = performance.now(), lastUi = 0;
      function render(now) {
        if (signal.aborted || !renderer) return;
        const delta = Math.min(.1, (now - last) / 1000);
        last = now;
        if (animation.playing) {
          animation.mixer.update(delta);
          const action = animation.actions[animation.selected];
          animation.time = action.time;
          if (!animation.loop && action.time >= animation.durations[animation.selected]) {
            action.paused = true;
            animation.playing = false;
          }
          if (controls && (now - lastUi > 75 || !animation.playing)) {
            lastUi = now;
            const { time, playing } = animation;
            setState((previous) => ({ ...previous, time, playing }));
          }
          dirty = true;
        }
        if (autoRotate) orbit.update(delta);
        if (dirty) {
          modes?.update();
          renderer.render(scene, camera);
          gizmo?.update(view);
          dirty = false;
        }
        frame = requestAnimationFrame(render);
      }
      animation.invalidate = () => { dirty = true; };
      render(last);
      setState((previous) => ({ ...previous, loading: false, stats, missing: model.missing,
        names: animation.names, durations: animation.durations, playing: animation.playing }));
    }
    start().catch((error) => {
      if (signal.aborted) return;
      dispose();
      const message = /WebGL/i.test(error.message) ? '当前浏览器无法启动 WebGL。'
        : /403/.test(error.message) ? '当前账号没有查看权限。'
        : '无法读取模型，请检查模型文件及其依赖资源。';
      setState((previous) => ({ ...previous, loading: false, error: message }));
    });
    return () => { controller.abort(); dispose(); };
  }, [path, libraryKey, libraryId, controls, compact, autoRotate, asset.extension]);
  function selectAnimation(index) {
    const current = animationRef.current;
    if (!current?.actions[index]) return;
    current.actions.forEach((action, actionIndex) => actionIndex === index ? action.reset().play() : action.stop());
    current.actions[index].setLoop(current.loop ? THREE.LoopRepeat : THREE.LoopOnce, current.loop ? Infinity : 1);
    current.actions[index].clampWhenFinished = !current.loop;
    current.actions[index].paused = !current.playing;
    current.mixer.update(0);
    current.invalidate();
    current.selected = index;
    current.time = 0;
    setState((previous) => ({ ...previous, selected: index, time: 0 }));
  }

  function toggleAnimation() {
    const current = animationRef.current;
    if (!current?.actions.length) return;
    const action = current.actions[current.selected];
    if (!current.loop && current.time >= current.durations[current.selected]) {
      action.reset().play();
      current.time = 0;
    }
    current.playing = !current.playing;
    action.paused = !current.playing;
    setState((previous) => ({ ...previous, playing: current.playing }));
  }

  function toggleLoop() {
    const current = animationRef.current;
    if (!current?.actions.length) return;
    current.loop = !current.loop;
    const action = current.actions[current.selected];
    action.setLoop(current.loop ? THREE.LoopRepeat : THREE.LoopOnce, current.loop ? Infinity : 1);
    action.clampWhenFinished = !current.loop;
    if (current.loop && current.time >= current.durations[current.selected]) {
      action.reset().play();
      current.time = 0;
      action.paused = false;
      current.playing = true;
    }
    setState((previous) => ({ ...previous, loop: current.loop, playing: current.playing }));
  }

  function seekAnimation(value) {
    const current = animationRef.current;
    if (!current?.actions.length) return;
    const action = current.actions[current.selected];
    action.time = value;
    action.paused = true;
    current.playing = false;
    current.time = value;
    current.mixer?.update(0);
    current.invalidate();
    setState((previous) => ({ ...previous, time: value, playing: false }));
  }

  function resetAnimation() { seekAnimation(0); }

  function selectMode(mode) {
    if (mode === 'wire' && state.mode !== 'wire') wireframeRestoreRef.current = state.wireframe;
    const wireframe = mode === 'wire' ? true : state.mode === 'wire' ? wireframeRestoreRef.current : state.wireframe;
    applyViewRef.current?.({ mode, textures: state.textures, wireframe, bounds: state.bounds });
  }

  function toggleView(field) {
    applyViewRef.current?.({
      mode: state.mode,
      textures: field === 'textures' ? !state.textures : state.textures,
      wireframe: field === 'wireframe' ? !state.wireframe : state.wireframe,
      bounds: field === 'bounds' ? !state.bounds : state.bounds,
    });
  }

  const content = <div className="model-viewer-canvas" ref={mount} />;

  return <div data-preview-surface="" data-mode={state.mode}
    data-status={state.loading ? 'loading' : state.error ? 'error' : 'ready'}
    className={compact ? 'model-viewer model-viewer-compact' : 'model-viewer'}>
    {!compact && controls && <div style={{pointerEvents: state.loading || state.error ? 'none' : undefined}} className="model-viewer-tools" role="group" aria-label="显示模式与辅助线">
      <div className="model-viewer-segmented" role="group" aria-label="显示模式">
        {['material', 'white', 'normals', 'wire', 'uv'].map((mode) => (
          <button key={mode} type="button" aria-pressed={state.mode === mode} className={state.mode === mode ? 'is-active' : ''} onClick={() => selectMode(mode)}>
            {{ material: '材质', white: '白模', normals: '法线', wire: '仅线框', uv: 'UV' }[mode]}
          </button>
        ))}
      </div>
      <label className="model-viewer-toggle">贴图 <Switch size="small" checked={state.textures} onChange={() => toggleView('textures')} /></label>
      <label className="model-viewer-toggle">线框 <Switch size="small" checked={state.mode === 'wire' || state.wireframe}
        disabled={state.mode === 'wire'} onChange={() => toggleView('wireframe')} /></label>
      <label className="model-viewer-toggle">包围盒 <Switch size="small" checked={state.bounds} onChange={() => toggleView('bounds')} /></label>
      <label className="model-viewer-toggle">统计 <Switch size="small" checked={state.statsVisible}
        onChange={() => setState((previous) => ({ ...previous, statsVisible: !previous.statsVisible }))} /></label>
    </div>}
    <div className="model-viewer-stage">
      {content}
      {!compact && controls && <canvas ref={uvCanvasRef} className="model-uv-canvas" aria-label="UV 展开图" />}
      {!compact && controls && <StatsPanel stats={state.stats} visible={state.statsVisible} />}
       {!compact && state.missing && <div className="model-dependency-note">部分外部贴图未能读取</div>}
      {state.loading && (compact
        ? loadingText ? <div className="model-viewer-loading">{loadingText}</div> : <div className="model-viewer-placeholder"><CodeSandboxOutlined aria-hidden="true" /></div>
        : <div className="model-viewer-status"><Spin size="small" /> 正在读取 3D 模型</div>)}
      {state.error && (compact
        ? <div className="model-viewer-placeholder model-viewer-placeholder-error"><CodeSandboxOutlined aria-hidden="true" /></div>
        : <div className="model-viewer-status model-viewer-error">{state.error}</div>)}
    </div>
    {!compact && controls && <AnimationBar names={state.names} durations={state.durations} selected={state.selected}
      playing={state.playing} loop={state.loop} time={state.time} onSelect={selectAnimation} onToggle={toggleAnimation}
      onToggleLoop={toggleLoop} onStart={resetAnimation} onSeek={seekAnimation} />}
  </div>;
}

export default function ModelViewer(props) {
  return <ThreeModelViewer {...props} />;
}

