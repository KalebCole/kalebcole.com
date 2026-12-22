const tileSize = 256;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrap = (value, size) => ((value % size) + size) % size;
const worldSize = zoom => tileSize * 2 ** zoom;

function project({ lat, lon }, zoom) {
  const radians = clamp(lat, -85.05112878, 85.05112878) * Math.PI / 180;
  return { x: (lon + 180) / 360 * worldSize(zoom), y: (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 * worldSize(zoom) };
}
function unproject({ x, y }, zoom) {
  const size = worldSize(zoom);
  return { lon: wrap(x, size) / size * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * clamp(y / size, 0, 1)))) * 180 / Math.PI };
}

export function setupMap(onMove) {
  const byId = id => document.getElementById(id);
  const view = byId('pinView'), tiles = view.querySelector('.tiles'), card = byId('pinCard');
  const adjust = byId('adjustPin'), zoomBar = byId('pinZoom');
  let center, zoom = 17, drag;
  const images = new Map();
  function draw() {
    if (!center || card.hidden) return;
    const width = view.clientWidth, height = view.clientHeight;
    const left = center.x - width / 2, top = center.y - height / 2;
    const visible = new Set();
    for (let row = Math.max(0, Math.floor(top / tileSize)); row < Math.min(2 ** zoom, Math.ceil((top + height) / tileSize)); row++) {
      for (let col = Math.floor(left / tileSize); col < Math.ceil((left + width) / tileSize); col++) {
        const key = `${zoom}/${wrap(col, 2 ** zoom)}/${row}`;
        visible.add(key);
        let image = images.get(key);
        if (!image) {
          image = new Image(tileSize, tileSize);
          image.alt = '';
          image.referrerPolicy = 'origin';
          image.src = `https://tile.openstreetmap.org/${key}.png`;
          images.set(key, image);
          tiles.append(image);
        }
        image.style.transform = `translate(${col * tileSize - left}px,${row * tileSize - top}px)`;
      }
    }
    for (const [key, image] of images) if (!visible.has(key)) { image.remove(); images.delete(key); }
  }
  function editing(enabled) {
    drag = null;
    adjust.setAttribute('aria-pressed', String(enabled));
    view.classList.toggle('adjusting', enabled);
    zoomBar.hidden = byId('pinHelp').hidden = !enabled;
    view.tabIndex = enabled ? 0 : -1;
    if (enabled) view.focus({ preventScroll:true });
  }
  adjust.addEventListener('click', () => editing(zoomBar.hidden));
  for (const [index, control] of [...zoomBar.children].entries()) control.addEventListener('click', () => {
    const pin = unproject(center, zoom);
    zoom = clamp(zoom + (index === 0 ? 1 : -1), 14, 18);
    center = project(pin, zoom);
    draw();
  });
  view.addEventListener('pointerdown', event => {
    if (zoomBar.hidden || !event.isPrimary || event.button !== 0) return;
    view.setPointerCapture(event.pointerId);
    drag = { start:center, x:event.clientX, y:event.clientY, id:event.pointerId };
  });
  view.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    center = { x:drag.start.x + drag.x - event.clientX, y:clamp(drag.start.y + drag.y - event.clientY, 0, worldSize(zoom)) };
    draw();
  });
  view.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (Math.hypot(dx, dy) < 3) {
      const rect = view.getBoundingClientRect();
      center = { x:drag.start.x + event.clientX - rect.left - rect.width / 2, y:clamp(drag.start.y + event.clientY - rect.top - rect.height / 2, 0, worldSize(zoom)) };
    } else center = { x:drag.start.x - dx, y:clamp(drag.start.y - dy, 0, worldSize(zoom)) };
    draw();
    onMove(unproject(center, zoom));
    drag = null;
  });
  view.addEventListener('lostpointercapture', () => {
    if (drag) { center = drag.start; drag = null; draw(); }
  });
  view.addEventListener('keydown', event => {
    const delta = { ArrowLeft:[-32,0], ArrowRight:[32,0], ArrowUp:[0,-32], ArrowDown:[0,32] }[event.key];
    if (zoomBar.hidden || !delta) return;
    event.preventDefault();
    center = { x:center.x + delta[0], y:clamp(center.y + delta[1], 0, worldSize(zoom)) };
    draw();
    onMove(unproject(center, zoom));
  });
  new ResizeObserver(draw).observe(view);
  return {
    show(pin) { zoom = 17; center = project(pin, zoom); card.hidden = false; editing(false); draw(); },
    hide() { card.hidden = true; editing(false); center = null; tiles.replaceChildren(); images.clear(); },
  };
}
