// Adapted from the supplied 3D预览器样例.html, including its Z-up axis labels.
const axes = [
  ['left', '左视', 'X', [-1, 0, 0]], ['side', '右视', 'X', [1, 0, 0]],
  ['front', '正面', 'Y', [0, 0, 1]], ['back', '背面', 'Y', [0, 0, -1]],
  ['bottom', '底视', 'Z', [0, -1, 0]], ['top', '顶视', 'Z', [0, 1, 0]],
];
const opposite = { side: 'left', left: 'side', top: 'bottom', bottom: 'top', front: 'back', back: 'front' };

export function orientationGizmo(container, camera, select, rotate) {
  const el = document.createElement('div');
  el.className = 'orientation-gizmo';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', '模型视角');
  container.append(el);
  let drag, moved, current;
  function button(view, label, text, title) {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = title;
    b.dataset.view = view;
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.onclick = (event) => {
      if (!moved || event.detail === 0) select(current === view && opposite[view] ? opposite[view] : view);
    };
    el.append(b);
    return b;
  }
  const dots = axes.map(([view, label, axis, dir], index) => {
    const positive = index % 2 === 1;
    const b = button(view, label, positive ? axis : '', (positive ? '+' : '−') + axis + ' · ' + label + '，拖动旋转');
    b.className = 'axis-dot ' + (positive ? 'positive' : 'negative');
    b.dataset.axis = axis;
    const line = document.createElement('i');
    line.dataset.axis = axis;
    if (positive) el.append(line);
    return { view, dir, b, line, positive };
  });
  const reset = button('angle', '斜视', '', '回到斜视');
  reset.className = 'axis-home';
  reset.innerHTML = '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M10 2 18 6.5V14L10 18 2 14V6.5Z M2 6.5 10 11 18 6.5M10 11V18"/></svg>';
  el.onpointerdown = (event) => {
    if (event.button !== 0 || drag) return;
    moved = false;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.target.setPointerCapture(event.pointerId);
  };
  el.onpointermove = (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    el.classList.add('dragging');
    drag.x = event.clientX;
    drag.y = event.clientY;
    rotate(dx, dy);
  };
  el.onpointerup = el.onpointercancel = el.onlostpointercapture = () => {
    drag = null;
    el.classList.remove('dragging');
  };
  el.onkeydown = (event) => {
    moved = false;
    if (event.key === 'Home') { event.preventDefault(); select('angle'); }
  };
  return {
    update(view) {
      current = view;
      const m = camera.matrixWorld.elements;
      for (const { b, line, dir: [x, y, z], positive, view: side } of dots) {
        const u = m[0]*x + m[1]*y + m[2]*z;
        const v = -(m[4]*x + m[5]*y + m[6]*z);
        const depth = m[8]*x + m[9]*y + m[10]*z;
        b.style.left = 50 + u * 35 + '%';
        b.style.top = 50 + v * 35 + '%';
        b.style.zIndex = String(10 + Math.round(depth * 5));
        b.setAttribute('aria-pressed', String(view === side));
        b.style.opacity = depth < -.99 ? '0' : depth < -.1 ? '.82' : '1';
        if (positive) {
          line.style.width = Math.hypot(u, v) * 35 + '%';
          line.style.transform = 'rotate(' + Math.atan2(v, u) + 'rad)';
        }
      }
      reset.setAttribute('aria-pressed', String(view === 'angle'));
    },
    dispose() { el.remove(); },
  };
}
