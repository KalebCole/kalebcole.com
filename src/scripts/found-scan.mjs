export function notifyOnScan(id) {
  if (navigator.webdriver === true) return;
  function whenVisible() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', whenVisible);
    try {
      const key = `found-scan:${id}`;
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
      fetch('/api/found-scan', { method: 'POST', keepalive: true, credentials: 'omit', referrerPolicy: 'origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }).catch(() => {});
    } catch {}
  }
  function onLoad() {
    document.addEventListener('visibilitychange', whenVisible);
    whenVisible();
  }
  if (document.readyState === 'complete') onLoad();
  else window.addEventListener('load', onLoad, { once: true });
}
