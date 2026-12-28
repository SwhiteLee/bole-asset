import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { apiUrl } from './api';

export function resourcePath(model, uri) {
  let value = uri.split(/[?#]/, 1)[0];
  try { value = decodeURIComponent(value); } catch { /* literal percent in a filename */ }
  value = value.replaceAll('\\', '/');
  // Absolute FBX paths are author-machine paths. Only look up their basename next to the model.
  if (/^(?:[a-z][\w+.-]*:|\/)/i.test(value)) value = value.split('/').pop();
  const parts = model.split('/').slice(0, -1);
  for (const item of value.split('/')) {
    if (!item || item === '.') continue;
    if (item === '..') {
      if (!parts.length) throw new Error('模型依赖超出素材库范围');
      parts.pop();
    } else parts.push(item);
  }
  return parts.join('/');
}

export function releaseObject(root) {
  const disposable = new Set();
  root?.traverse((node) => {
    if (node.geometry) disposable.add(node.geometry);
    if (node.skeleton) disposable.add(node.skeleton);
    for (const material of [].concat(node.material || [])) {
      if (!material) continue;
      disposable.add(material);
      for (const texture of Object.values(material)) if (texture?.isTexture) disposable.add(texture);
    }
  });
  for (const object of disposable) {
    if (object.isTexture) object.source?.data?.close?.();
    object.dispose();
  }
}

export async function loadScene(params, signal) {
  const res = await fetch(apiUrl('model', params), { signal, cache: 'no-store' });
  if (!res.ok || res.headers.get('content-type')?.includes('text/html')) {
    throw new Error('模型读取失败 (' + res.status + ')');
  }
  const bytes = await res.arrayBuffer();
  signal.throwIfAborted();
  const manager = new THREE.LoadingManager();
  manager.addHandler(/\.tga$/i, new TGALoader(manager));
  const blobs = new Set();
  let missing = false;
  manager.onError = () => { missing = true; };
  manager.setURLModifier((uri) => {
    if (uri.startsWith('data:')) return uri;
    if (uri.startsWith('blob:')) {
      blobs.add(uri);
      return uri;
    }
    return apiUrl('model-resource', { ...params, model: params.path, path: resourcePath(params.path, uri) });
  });
  // Parsing the bytes with an empty base avoids prepending ./api/ to every texture path.
  let object;
  try {
    let clips;
    if (/\.fbx$/i.test(params.path)) {
      let started = false;
      const texturesLoaded = new Promise((resolve) => {
        manager.onStart = () => { started = true; };
        manager.onLoad = resolve;
      });
      object = new FBXLoader(manager).parse(bytes, '');
      if (started) await texturesLoaded;
      clips = object.animations;
    } else {
      const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
      const gltf = await loader.parseAsync(bytes, '');
      object = gltf.scene;
      clips = gltf.animations;
    }
    signal.throwIfAborted();
    if (!object?.getObjectByProperty('isMesh', true)) throw new Error('没有可显示的网格');
    return { object, clips: clips || [], size: bytes.byteLength, missing };
  } catch (error) {
    releaseObject(object);
    throw error;
  } finally {
    for (const url of blobs) URL.revokeObjectURL(url);
  }
}

// A stalled dependency must not occupy a thumbnail slot permanently.
export async function readModel(params, signal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const request = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
    let abort;
    try {
      return await Promise.race([loadScene(params, request), new Promise((_, reject) => {
        abort = () => reject(request.reason);
        request.addEventListener('abort', abort, { once: true });
      })]);
    } catch (error) {
      if (request.aborted || attempt >= 2 || /40[01349]/.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    } finally {
      request.removeEventListener('abort', abort);
    }
  }
}

export const views = {
  angle: [.76, .49, 1.45], left: [-1, 0, 0], side: [1, 0, 0], front: [0, 0, 1],
  back: [0, 0, -1], top: [0, 1, .0001], bottom: [0, -1, .0001],
};

export function frameModel(object, aspect, detail) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty() || !Number.isFinite(box.min.x + box.max.x)) throw new Error('无法确定模型边界');
  const extent = Math.max(.001, box.getSize(new THREE.Vector3()).length());
  const center = box.getCenter(new THREE.Vector3());
  const camera = new THREE.PerspectiveCamera(36, aspect, extent / 1000, extent * 40);
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  group.add(object);
  group.position.copy(center).negate();
  scene.add(group, new THREE.HemisphereLight(0xf3f7ff, 0x51586a, 2.5));
  const sun = new THREE.DirectionalLight(0xfff3e6, 2.4);
  sun.position.set(1.3, 2.2, 3);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xddeaff, 1.5);
  fill.position.set(-4, 2, -2);
  scene.add(fill);
  let grid;
  if (detail) {
    grid = new THREE.GridHelper(extent * 4, 28, 0x50565a, 0x3b3c40);
    grid.position.y = box.min.y - center.y - extent * .005;
    scene.add(grid);
  }
  function fit(view) {
    const distance = extent * .55 / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(camera.aspect, 1));
    camera.position.fromArray(views[view]).setLength(distance);
    camera.lookAt(0, 0, 0);
  }
  fit('angle');
  return { camera, scene, extent, fit, grid };
}
