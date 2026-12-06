function watchPageVersion(hasUnsentWork) {
  if (!/^https?:$/.test(location.protocol)) return;
  const path = location.pathname, interval = 10 * 60 * 1000;
  const typed = new WeakSet();
  const baseline = Date.parse(document.lastModified);
  const countKey = "page-reload-count";
  let checking = false, lastCheck = -Infinity;

  document.addEventListener("input", function (event) {
    typed.add(event.target);
  }, true);

  function editing() {
    if (hasUnsentWork() || document.querySelector('dialog[open], [role="dialog"]:not([hidden]), [role="alertdialog"]:not([hidden])')) return true;
    return Array.from(document.querySelectorAll('textarea, input:not([type]), input[type="text"], [contenteditable="true"]'))
      .some(field => typed.has(field) && (field.isContentEditable ? field.textContent : field.value));
  }

  async function header(method) {
    const response = await fetch(path, { method, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok) throw Error();
    return Date.parse(response.headers.get("Last-Modified"));
  }

  async function check() {
    if (checking || Date.now() - lastCheck < interval) return;
    checking = true;
    lastCheck = Date.now();
    try {
      const version = await header("HEAD").catch(() => header("GET"));
      if (!(version - baseline > 2000) || document.hidden || editing()) return;
      const key = "page-reloaded:" + path + ":" + version;
      const count = Number(sessionStorage.getItem(countKey));
      if (count >= 3 || sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
      sessionStorage.setItem(countKey, String(count + 1));
      location.reload();
    } catch (_) {
    } finally {
      checking = false;
    }
  }

  function checkVisible() { if (!document.hidden) check(); }
  check();
  document.addEventListener("visibilitychange", checkVisible);
  setInterval(checkVisible, interval);
}
