import { returnModes } from '../lib/found.mjs';
import { notifyOnScan } from './found-scan.mjs';
import { setupPlaces } from './found-places.mjs';
import { setupMotionDebug } from './found-motion-debug.mjs';

const byId = id => document.getElementById(id);
const form = byId('finder'), sent = byId('sent'), error = byId('formError');
const modes = returnModes(form.dataset.mailMode);
notifyOnScan(form.dataset.item);
const spot = byId('spot'), contact = byId('contact'), note = byId('note');
const radios = Array.from(form.querySelectorAll('[role=radio]'));
const submit = form.querySelector('[type=submit]');
const resetPlaces = setupPlaces(spot, byId('places'), byId('locBtn'), byId('locNote'));
let mode = 'lost';

function showError(message, fallback = false) {
  error.querySelector('span').textContent = message;
  error.querySelector('a').hidden = !fallback;
  error.hidden = !message;
}
function select(radio) {
  mode = radio.dataset.mode;
  const config = modes[mode];
  for (const button of radios) {
    button.setAttribute('aria-checked', String(button === radio));
    button.tabIndex = button === radio ? 0 : -1;
  }
  for (const key of ['step2', 'spotLabel', 'contactLabel', 'contactOpt']) byId(key).textContent = config[key];
  spot.placeholder = config.spotPh;
  contact.placeholder = config.contactPh;
  contact.type = mode === 'mail' && form.dataset.mailMode === 'battery' ? 'email' : 'text';
  contact.required = mode !== 'lost';
  note.placeholder = config.notePh;
  resetPlaces();
  showError('');
}
radios.forEach((radio, index) => {
  radio.addEventListener('click', () => select(radio));
  radio.addEventListener('keydown', event => {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = radios[(index + step + radios.length) % radios.length];
    select(next);
    next.focus();
  });
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (byId('fields').disabled) return;
  const data = { itemId: form.dataset.item, mode, spot: spot.value.trim(), contact: contact.value.trim(), note: note.value.trim(), website: form.elements.website.value };
  if (mode === 'lost' && !data.spot && !data.note) {
    showError('Add a spot or a note so Kaleb knows where to look.');
    return spot.focus();
  }
  resetPlaces();
  showError('');
  byId('fields').disabled = true;
  submit.textContent = 'Sending...';
  try {
    const response = await fetch('/api/found', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal: AbortSignal.timeout(15000) });
    const result = await response.json();
    if (response.status !== 200 || result.ok !== true) {
      showError(result.error || 'Could not send right now.', true);
      return;
    }
    const config = modes[data.mode];
    sent.querySelector('p').textContent = config.sent;
    for (const [label, value] of [['Choice', config.choice], ['Spot/Area', data.spot], ['Contact', data.contact], ['Note', data.note]]) {
      if (label === 'Note' && !value) continue;
      const term = document.createElement('dt'), detail = document.createElement('dd');
      term.textContent = label;
      detail.textContent = value || 'Not provided';
      sent.querySelector('dl').append(term, detail);
    }
    form.hidden = true;
    sent.hidden = false;
    sent.querySelector('h2').focus();
    burst(0.9);
  } catch { showError('Could not confirm delivery. Your details are still here.', true); }
  finally { byId('fields').disabled = false; submit.textContent = 'Send to Kaleb'; }
});
form.hidden = false;

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const debug = new URLSearchParams(location.search).get('debug') === '1' ? setupMotionDebug(motion, burst) : null;
let stopBurst;
function burst(scale = 1, { force = false } = {}) {
  stopBurst?.();
  if (!force && motion.matches) return debug?.burst('skipped: reduced motion');
  const canvas = byId('confetti'), ctx = canvas.getContext('2d');
  if (!ctx) return debug?.burst('skipped: no 2D context');
  if (force) canvas.style.display = 'block';
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    canvas.style.width = innerWidth + 'px';
    canvas.style.height = innerHeight + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    debug?.refresh();
  }
  resize();
  window.addEventListener('resize', resize);
  const source = sent.hidden ? '.photo-wrap' : '.check';
  const origin = document.querySelector(source).getBoundingClientRect();
  debug?.burst(`${source} center (${Math.round(origin.left + origin.width / 2)}, ${Math.round(origin.top + origin.height / 2)}); ${canvas.width} x ${canvas.height}, scale ${scale}`);
  const colors = ['#eb4b44', '#2d5be3', '#f6c343'];
  const flecks = Array.from({ length: 34 }, (_, index) => {
    const angle = -Math.PI / 2 + (Math.random() - .5) * Math.PI * 1.5;
    const speed = (3.2 + Math.random() * 4.2) * scale;
    return { x: origin.left + origin.width / 2, y: origin.top + origin.height / 2,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 1.5,
      width: 5 + Math.random() * 5, height: 3 + Math.random() * 4,
      rotation: Math.random() * Math.PI, spin: (Math.random() - .5) * .3,
      life: 0, ttl: 70 + Math.random() * 30, round: index % 4 === 0, color: colors[index % colors.length] };
  });
  let frame;
  stopBurst = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (force) canvas.style.removeProperty('display');
    debug?.refresh();
    stopBurst = undefined;
  };
  function draw() {
    if ((!force && motion.matches) || flecks.every(fleck => fleck.life >= fleck.ttl)) return stopBurst();
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const fleck of flecks) {
      if (fleck.life >= fleck.ttl) continue;
      fleck.life++;
      fleck.vy += .16;
      fleck.vx *= .985;
      fleck.x += fleck.vx;
      fleck.y += fleck.vy;
      fleck.rotation += fleck.spin;
      ctx.save();
      ctx.translate(fleck.x, fleck.y);
      ctx.rotate(fleck.rotation);
      ctx.globalAlpha = Math.max(0, 1 - fleck.life / fleck.ttl);
      ctx.fillStyle = fleck.color;
      if (fleck.round) {
        ctx.beginPath();
        ctx.arc(0, 0, fleck.height / 2, 0, 2 * Math.PI);
        ctx.fill();
      } else ctx.fillRect(-fleck.width / 2, -fleck.height / 2, fleck.width, fleck.height);
      ctx.restore();
    }
    frame = requestAnimationFrame(draw);
  }
  draw();
}
function scheduleEntrance() {
  if (document.visibilityState !== 'visible') {
    debug?.entrance('waiting for visibility');
    document.addEventListener('visibilitychange', scheduleEntrance, { once: true });
    return;
  }
  if (motion.matches || !sent.hidden) return debug?.entrance(motion.matches ? 'skipped: reduced motion' : 'skipped: form sent');
  debug?.entrance('waiting 180ms');
  setTimeout(() => {
    debug?.entrance('waiting for animation frame');
    requestAnimationFrame(() => {
      if (document.visibilityState !== 'visible') return scheduleEntrance();
      debug?.entrance(sent.hidden ? 'called burst' : 'skipped: form sent');
      if (sent.hidden) burst(1);
    });
  }, 180);
}
if (document.readyState === 'complete') scheduleEntrance();
else window.addEventListener('load', scheduleEntrance, { once: true });
