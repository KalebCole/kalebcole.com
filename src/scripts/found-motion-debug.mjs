export function setupMotionDebug(motion, burst) {
  const panel = document.createElement('aside');
  panel.id = 'motionDebug';
  panel.setAttribute('aria-label', 'Motion debug');
  const title = document.createElement('strong');
  title.textContent = 'Motion debug';
  const readout = document.createElement('pre');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  panel.append(title, readout);
  document.querySelector('.page').prepend(panel);

  const noPreference = matchMedia('(prefers-reduced-motion: no-preference)');
  let entrance = 'waiting for load', burstCalls = 0, lastBurst = 'none';
  function refresh() {
    const card = getComputedStyle(document.querySelector('.card'));
    const canvas = document.getElementById('confetti');
    const style = getComputedStyle(canvas);
    readout.textContent = [
      `JS reduce: ${motion.matches}; no-preference: ${noPreference.matches}`,
      `CSS --prm-css: ${getComputedStyle(document.documentElement).getPropertyValue('--prm-css').trim()}`,
      `found.mjs: ran; scheduleEntrance: ${entrance}`,
      `burstCalls: ${burstCalls}; last burst: ${lastBurst}`,
      `visibilityState: ${document.visibilityState}; readyState: ${document.readyState}`,
      `.card animationName: ${card.animationName}; animationDuration: ${card.animationDuration}; animationPlayState: ${card.animationPlayState}`,
      `#confetti display: ${style.display}; CSS: ${style.width} x ${style.height}; backing: ${canvas.width} x ${canvas.height}`,
      `devicePixelRatio: ${window.devicePixelRatio}; viewport: ${innerWidth} x ${innerHeight}`,
      `userAgent: ${navigator.userAgent}`,
    ].join('\n');
  }
  function button(label, action) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.addEventListener('click', action);
    panel.append(control);
  }
  button('Burst confetti', () => burst(1, { force: true }));
  button('Replay CSS', () => {
    const targets = document.querySelectorAll('.topbar, .card, .photo-wrap, .wave, .pick');
    for (const target of targets) target.style.animation = 'none';
    void document.documentElement.offsetWidth;
    for (const target of targets) target.style.removeProperty('animation');
    setTimeout(refresh, 100);
  });
  button('Copy debug', async () => {
    refresh();
    try {
      await navigator.clipboard.writeText(readout.textContent);
      status.textContent = 'Copied.';
    } catch { status.textContent = 'Copy blocked. Select the readout and copy it manually.'; }
  });
  panel.append(status);
  for (const event of ['visibilitychange', 'readystatechange']) document.addEventListener(event, refresh);
  window.addEventListener('resize', refresh);
  motion.addEventListener('change', refresh);
  noPreference.addEventListener('change', refresh);
  refresh();
  return {
    entrance(value) { entrance = value; refresh(); },
    burst(value) { burstCalls++; lastBurst = value; refresh(); },
    refresh,
  };
}
