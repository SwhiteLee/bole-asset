import * as THREE from 'three';

// The supplied viewer lays out one UV tile for each distinct diffuse map.
function drawUv(canvas, meshes, originals, textures) {
  canvas.width = canvas.height = 1200;
  const ctx = canvas.getContext('2d');
  const tiles = new Map();
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    if (!geometry.attributes.uv) continue;
    const materials = [].concat(originals.get(mesh));
    const groups = geometry.groups.length && materials.length > 1 ? geometry.groups : [{ start: 0, count: Infinity }];
    for (const group of groups) {
      const map = materials[group.materialIndex || 0]?.map;
      if (!tiles.has(map)) tiles.set(map, []);
      tiles.get(map).push({ geometry, group });
    }
  }
  const cols = Math.ceil(Math.sqrt(tiles.size)) || 1;
  const size = canvas.width / cols;
  ctx.lineWidth = 1.4 / cols;
  ctx.strokeStyle = '#8de9ff';
  let tile = 0;
  for (const [map, items] of tiles) {
    const x = tile % cols * size, y = Math.floor(tile / cols) * size;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, size, size);
    ctx.clip();
    if (textures && map?.image?.width && !map.isDataTexture && !map.isCompressedTexture) {
      ctx.drawImage(map.image, x, y, size, size);
    }
    for (const { geometry, group } of items) {
      const { index, attributes } = geometry;
      const uv = attributes['uv' + (map?.channel || '')] || attributes.uv;
      const end = Math.min(index?.count ?? uv.count, group.start + group.count);
      ctx.beginPath();
      for (let n = group.start; n + 2 < end; n += 3) {
        for (let k = 0; k < 3; k++) {
          const i = index ? index.getX(n + k) : n + k;
          const u = uv.getX(i), v = uv.getY(i);
          const px = x + size * u, py = y + size * (map?.flipY === false ? v : 1 - v);
          if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        }
        ctx.closePath();
      }
      ctx.stroke();
    }
    ctx.restore();
    tile++;
  }
  if (!tiles.size) {
    ctx.fillStyle = '#dedede';
    ctx.font = '32px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('此模型没有 UV 数据', 600, 600);
  }
}

export function createModes(object, scene, grid, renderer, canvas) {
  const meshes = [], originals = new Map(), plain = new Map(), overlays = new Map();
  const white = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, side: THREE.DoubleSide, roughness: .9 });
  const normal = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  const lines = new THREE.MeshBasicMaterial({ color: 0x90d9f5, wireframe: true, transparent: true, opacity: .85,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const wire = new THREE.MeshBasicMaterial({ color: 0xb4d6ef, wireframe: true, side: THREE.DoubleSide });
  const box = new THREE.BoxHelper(object, 0x99d5df);
  box.visible = false;
  scene.add(box);
  object.traverse((node) => {
    if (!node.isMesh) return;
    meshes.push(node);
    originals.set(node, node.material);
  });
  function solid(mesh) {
    if (!plain.has(mesh)) {
      const copy = (mat) => new THREE.MeshStandardMaterial({
        side: THREE.DoubleSide, color: mat?.map ? 0xbdbdbd : mat?.color ?? 0xbdbdbd, roughness: .7,
      });
      const m = originals.get(mesh);
      plain.set(mesh, Array.isArray(m) ? m.map(copy) : copy(m));
    }
    return plain.get(mesh);
  }
  function overlay(mesh) {
    if (overlays.has(mesh)) return;
    const child = mesh.clone(false);
    child.name = '';
    child.position.set(0, 0, 0);
    child.scale.setScalar(1);
    child.quaternion.identity();
    child.matrixAutoUpdate = true;
    child.updateMatrix();
    child.morphTargetInfluences = mesh.morphTargetInfluences;
    child.material = lines;
    child.renderOrder = mesh.renderOrder + 1;
    mesh.add(child);
    overlays.set(mesh, child);
  }
  return {
    show({ mode, bounds, textures, wireframe }) {
      const uv = mode === 'uv';
      canvas.style.display = uv ? 'block' : 'none';
      renderer.domElement.style.visibility = uv ? 'hidden' : '';
      if (uv) drawUv(canvas, meshes, originals, textures);
      for (const mesh of meshes) {
        mesh.material = mode === 'wire' ? wire : mode === 'white' ? white : mode === 'normals' ? normal
          : textures ? originals.get(mesh) : solid(mesh);
        const drawLines = wireframe && mode !== 'wire' && !uv;
        if (drawLines) overlay(mesh);
        if (overlays.has(mesh)) overlays.get(mesh).visible = drawLines;
      }
      grid.visible = mode !== 'wire';
      box.visible = bounds;
      if (bounds) box.update();
    },
    update() { if (box.visible) box.update(); },
    dispose() {
      for (const child of overlays.values()) child.removeFromParent();
      for (const mesh of meshes) mesh.material = originals.get(mesh);
      for (const m of [white, normal, wire, lines, ...plain.values()].flat()) m.dispose();
    },
  };
}
