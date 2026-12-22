import { useEffect, useRef, useState } from 'react';
import { Select, Spin } from 'antd';
import { BoxPlotOutlined } from '@ant-design/icons';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { apiUrl } from './api';
import { assetParams } from './MediaPlayback';

function fitCamera(camera, model, controls) {
  const bounds = new THREE.Box3().setFromObject(model);
  if (bounds.isEmpty()) return;
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 0.1);
  model.position.sub(center);
  camera.position.set(radius * 1.7, radius * 1.05, radius * 1.7);
  camera.near = Math.max(radius / 1000, 0.001);
  camera.far = Math.max(radius * 100, 1000);
  camera.lookAt(0, 0, 0);
  controls.target.set(0, 0, 0);
  controls.maxDistance = radius * 8;
  controls.minDistance = radius * .25;
  controls.update();
}

function createAnimationState(root, clips, play) {
  if (!clips.length) return { mixer: null, actions: [], names: [] };
  if (!play) return { mixer: null, actions: [], names: clips.map((clip, index) => clip.name || `动画 ${index + 1}`) };
  const mixer = new THREE.AnimationMixer(root);
  const actions = clips.map((clip) => mixer.clipAction(clip));
  actions[0].play();
  return { mixer, actions, names: clips.map((clip, index) => clip.name || `动画 ${index + 1}`) };
}

function modelStats(root) {
  let vertices = 0;
  let triangles = 0;
  const materials = new Set();
  root.traverse((node) => {
    if (!node.isMesh) return;
    const position = node.geometry?.attributes?.position;
    vertices += position?.count || 0;
    triangles += node.geometry?.index ? node.geometry.index.count / 3 : (position?.count || 0) / 3;
    const list = Array.isArray(node.material) ? node.material : [node.material];
    list.forEach((material) => material && materials.add(material));
  });
  return { vertices: Math.round(vertices), triangles: Math.round(triangles), materials: materials.size };
}

const modelSnapshotCache = new Map();
const MODEL_SNAPSHOT_LIMIT = 48;

function cacheModelSnapshot(key, value) {
  modelSnapshotCache.delete(key);
  modelSnapshotCache.set(key, value);
  while (modelSnapshotCache.size > MODEL_SNAPSHOT_LIMIT) {
    modelSnapshotCache.delete(modelSnapshotCache.keys().next().value);
  }
}

export default function ModelViewer({ asset, library, compact = false, controls = false, autoRotate = false }) {
  const mount = useRef(null);
  const animationRef = useRef(null);
  const viewRef = useRef(null);
  const modeRef = useRef('material');
  const applyModeRef = useRef(null);
  const [state, setState] = useState({ loading: true, error: '', names: [], selected: 0, stats: null, mode: 'material', snapshot: '' });
  const selectedRef = useRef(0);

  useEffect(() => {
    const container = mount.current;
    if (!container) return undefined;
    let disposed = false;
    let renderer;
    let frame = 0;
    let animationState;
    const staticThumbnail = compact && !autoRotate && !controls;
    const snapshotKey = apiUrl('model', assetParams(asset, library));
    if (staticThumbnail && modelSnapshotCache.has(snapshotKey)) {
      setState((previous) => ({ ...previous, loading: false, snapshot: modelSnapshotCache.get(snapshotKey) }));
      return undefined;
    }
    const scene = new THREE.Scene();
    scene.background = compact ? null : new THREE.Color('#303338');
    const camera = new THREE.PerspectiveCamera(35, 1, .01, 1000);
    const root = new THREE.Group();
    scene.add(root);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x30343b, 2.4));
    const key = new THREE.DirectionalLight(0xffffff, 3.5);
    key.position.set(4, 7, 5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x9db7ff, 1.2);
    fill.position.set(-4, 2, -3);
    scene.add(fill);
    if (!compact) {
      const grid = new THREE.GridHelper(20, 20, 0x555a62, 0x353940);
      grid.position.y = -1;
      scene.add(grid);
      scene.add(new THREE.AxesHelper(2.2));
    }

    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: compact, powerPreference: 'high-performance' });
    } catch {
      setState({ loading: false, error: '当前浏览器不支持 3D 预览。', names: [], selected: 0 });
      return undefined;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.enablePan = controls;
    orbit.autoRotate = autoRotate;
    orbit.autoRotateSpeed = autoRotate ? -2.8 : 0;
    orbit.enabled = controls;

    const resize = () => {
      if (disposed || !renderer) return;
      const width = Math.max(container.clientWidth, 1);
      const height = Math.max(container.clientHeight, 1);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    const finish = (loaded, clips = []) => {
      if (disposed) return;
      root.add(loaded);
      fitCamera(camera, loaded, orbit);
      animationState = createAnimationState(loaded, clips, autoRotate || controls);
      animationRef.current = animationState;
      const boxHelper = new THREE.BoxHelper(loaded, 0x7f8792);
      boxHelper.visible = false;
      scene.add(boxHelper);
      const applyMode = (mode) => {
        loaded.traverse((node) => {
          if (!node.isMesh) return;
          node.userData.modelOriginalMaterial ??= node.material;
          if (mode === 'material') {
            node.material = node.userData.modelOriginalMaterial;
            node.material.wireframe = false;
          } else if (mode === 'white') {
            const original = node.userData.modelOriginalMaterial;
            node.userData.modelWhiteMaterial ??= Array.isArray(original)
              ? original.map((material) => material.clone()) : original.clone();
            const materials = Array.isArray(node.userData.modelWhiteMaterial)
              ? node.userData.modelWhiteMaterial : [node.userData.modelWhiteMaterial];
            materials.forEach((material) => { material.color?.set('#c9cdd2'); material.map = null; material.wireframe = false; });
            node.material = node.userData.modelWhiteMaterial;
          } else if (mode === 'wire') {
            node.material = node.userData.modelOriginalMaterial;
            const materials = Array.isArray(node.material) ? node.material : [node.material];
            materials.forEach((material) => { material.wireframe = true; });
          }
        });
        boxHelper.visible = mode === 'bounds';
        modeRef.current = mode;
        setState((previous) => ({ ...previous, mode }));
      };
      applyModeRef.current = applyMode;
      viewRef.current = (side) => {
        const bounds = new THREE.Box3().setFromObject(loaded);
        const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, .1);
        const positions = {
          front: [0, radius * .25, radius * 2.2], back: [0, radius * .25, -radius * 2.2],
          left: [-radius * 2.2, radius * .25, 0], right: [radius * 2.2, radius * .25, 0],
          top: [0, radius * 2.2, 0], bottom: [0, -radius * 2.2, 0],
        };
        const [x, y, z] = positions[side] ?? positions.front;
        camera.position.set(x, y, z);
        camera.up.set(0, 1, 0);
        camera.lookAt(0, 0, 0);
        orbit.target.set(0, 0, 0);
        orbit.update();
      };
      applyMode(modeRef.current);
      const stats = modelStats(loaded);
      resize();
      renderer.render(scene, camera);
      if (staticThumbnail) {
        try {
          const snapshot = renderer.domElement.toDataURL('image/png');
          cacheModelSnapshot(snapshotKey, snapshot);
          observer.disconnect();
          renderer.dispose();
          renderer.forceContextLoss?.();
          renderer.domElement.remove();
          renderer = null;
          setState({ loading: false, error: '', names: animationState.names, selected: selectedRef.current, stats, mode: modeRef.current, snapshot });
        } catch {
          setState({ loading: false, error: '', names: animationState.names, selected: selectedRef.current, stats, mode: modeRef.current, snapshot: '' });
        }
      } else {
        setState({ loading: false, error: '', names: animationState.names, selected: selectedRef.current, stats, mode: modeRef.current, snapshot: '' });
      }
    };
    const fail = () => {
      if (!disposed) setState({ loading: false, error: '暂时无法读取这个 3D 模型。', names: [], selected: 0 });
    };
    const url = apiUrl('model', assetParams(asset, library));
    const folder = asset.path.includes('/') ? asset.path.slice(0, asset.path.lastIndexOf('/') + 1) : '';
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((requested) => {
      if (requested.startsWith('data:') || requested.startsWith('blob:')) return requested;
      if (requested.includes('/api/model?')) return requested;
      const clean = decodeURIComponent(requested).split(/[\\/]/).filter(Boolean).pop();
      return clean ? apiUrl('model', assetParams({ ...asset, path: folder + clean }, library)) : requested;
    });
    if (asset.extension === 'FBX') {
      new FBXLoader(manager).load(url, (object) => finish(object, object.animations || []), undefined, fail);
    } else {
      new GLTFLoader(manager).load(url, (gltf) => finish(gltf.scene, gltf.animations || []), undefined, fail);
    }

    const clock = new THREE.Clock();
    const renderFrame = () => {
      if (disposed) return;
      const delta = clock.getDelta();
      animationState?.mixer?.update(delta);
      orbit.update();
      renderer.render(scene, camera);
    };
    const render = () => {
      if (disposed) return;
      renderFrame();
      if (autoRotate || controls || animationState?.mixer) frame = requestAnimationFrame(render);
    };
    render();
    return () => {
      disposed = true;
      animationRef.current = null;
      viewRef.current = null;
      applyModeRef.current = null;
      cancelAnimationFrame(frame);
      observer.disconnect();
      orbit.dispose();
      root.traverse((node) => {
        node.geometry?.dispose();
        if (node.material) {
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          materials.forEach((material) => {
            Object.values(material).forEach((value) => value?.isTexture && value.dispose());
            material.dispose();
          });
        }
      });
      renderer?.dispose();
      renderer?.forceContextLoss?.();
      renderer?.domElement.remove();
    };
  }, [asset.id, asset.path, asset.extension, library.id, library.key, compact, controls, autoRotate]);

  function selectAnimation(index) {
    selectedRef.current = index;
    animationRef.current?.actions.forEach((action, actionIndex) => {
      if (actionIndex === index) {
        action.reset().play();
      } else {
        action.stop();
      }
    });
    setState((previous) => ({ ...previous, selected: index }));
  }

  function selectMode(mode) {
    applyModeRef.current?.(mode);
  }

  return <div className={compact ? 'model-viewer model-viewer-compact' : 'model-viewer'}>
    {state.snapshot ? <img className="model-viewer-snapshot" src={state.snapshot} alt={asset.name} />
      : <div className="model-viewer-canvas" ref={mount} />}
    {!compact && state.stats && <div className="model-viewer-info">
      <div>顶点 <strong>{state.stats.vertices.toLocaleString()}</strong></div>
      <div>三角面 <strong>{state.stats.triangles.toLocaleString()}</strong></div>
      <div>材质 <strong>{state.stats.materials}</strong></div>
    </div>}
    {state.loading && (compact
      ? <div className="model-viewer-placeholder"><BoxPlotOutlined aria-hidden="true" /><small>3D</small></div>
      : <div className="model-viewer-status"><Spin size="small" /> 正在读取 3D 模型</div>)}
    {state.error && (compact
      ? <div className="model-viewer-placeholder model-viewer-placeholder-error"><BoxPlotOutlined aria-hidden="true" /><small>3D</small></div>
      : <div className="model-viewer-status model-viewer-error">{state.error}</div>)}
    {controls && <>
      <div className="model-viewer-axis-controls" aria-label="视角方向">
        {['front', 'back', 'left', 'right', 'top', 'bottom'].map((side) => (
          <button key={side} type="button" onClick={() => viewRef.current?.(side)}>
            {{ front: '前', back: '后', left: '左', right: '右', top: '上', bottom: '下' }[side]}
          </button>
        ))}
      </div>
      <div className="model-viewer-controls">
        <span>预览</span>
        {['material', 'white', 'wire', 'bounds'].map((mode) => (
          <button key={mode} type="button" className={state.mode === mode ? 'is-active' : ''} onClick={() => selectMode(mode)}>
            {{ material: '材质', white: '白模', wire: '线框', bounds: '包围盒' }[mode]}
          </button>
        ))}
        {state.names.length > 0 && <>
          <span>动画</span>
          <Select size="small" value={state.selected} onChange={selectAnimation}
            options={state.names.map((label, index) => ({ value: index, label }))} />
        </>}
      </div>
    </>}
  </div>;
}
