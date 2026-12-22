import { returnModes } from '../lib/found.mjs';
import { notifyOnScan } from './found-scan.mjs';
import { setupPlaces } from './found-places.mjs';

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
    burst();
  } catch { showError('Could not confirm delivery. Your details are still here.', true); }
  finally { byId('fields').disabled = false; submit.textContent = 'Send to Kaleb'; }
});
form.hidden = false;

function burst() {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  if (motion.matches) return;
  const canvas = byId('confetti'), ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  const flecks = Array.from({ length: 42 }, (_, index) => ({ velocity: (Math.random() - .5) * 650, lift: 120 + Math.random() * 180, color: ['#eb4b44','#2d5be3','#f6c343'][index % 3] }));
  const start = performance.now();
  function draw(now) {
    const time = (now - start) / 1000;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (time > 1 || motion.matches) return;
    ctx.globalAlpha = 1 - time;
    for (const { velocity, lift, color } of flecks) {
      ctx.fillStyle = color;
      ctx.fillRect(canvas.width / 2 + velocity * time, canvas.height * .25 - lift * time + 440 * time * time, 5, 8);
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
if (document.readyState === 'complete') setTimeout(burst, 180);
else window.addEventListener('load', () => setTimeout(burst, 180), { once: true });
