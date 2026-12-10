(function () {
"use strict";
function viewer() {
  var q = new URLSearchParams(location.search);
  if (q.has("desk") || q.has("r") || q.get("view") === "shared") return false;
  try {
    return sessionStorage.getItem("aap-desk-tab") !== "1" && localStorage.getItem("aap-desk-device") !== "1";
  } catch (err) { return false; }
}
function replyReadKey_(scope, row) {
  const t = Date.parse(row.at);
  if (!Number.isFinite(t) || typeof row.text !== 'string' || !row.text) return '';
  const parts = [scope, t, row.text];
  if (typeof row.id === 'string' && row.id) parts.push(row.id);
  const text = JSON.stringify(parts);
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const n = text.charCodeAt(i);
    a = Math.imul(a ^ n, 0x01000193);
    b = Math.imul(b ^ n, 0x5bd1e995);
    b ^= b >>> 13;
  }
  return 'd:' + (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}

function tracker(api, surface, token, customer, changed, readBack) {
  // A receipt is sent only for a reply shown in the customer's visible thread.
  var enabled = false;
  function eligible() { return enabled && viewer() && customer(); }
  var visibleReplyReads = new Map(), pendingReplyReads = new Set(), sendingReads = false, readRetry = 0;
  var readObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      var modal = document.querySelector("dialog:modal");
      if ((!modal || modal.contains(entry.target)) && entry.isIntersecting && entry.intersectionRect.height > 0 && entry.target.isConnected &&
          document.visibilityState === "visible" && eligible() && !entry.target.closest("[hidden], details:not([open]) > :not(summary)")) {
        var key = entry.target.dataset.replyRead;
        if (key && !visibleReplyReads.has(key)) pendingReplyReads.add(key);
      }
    });
    flushReplyReads();
  }) : null;
  function watchReplyRead(row, key) {
    if (key && readObserver && eligible()) {
      row.dataset.replyRead = key;
      readObserver.observe(row);
    }
  }
  function flushReplyReads() {
    if (!pendingReplyReads.size || sendingReads || readRetry || !eligible() || document.visibilityState !== "visible") return;
    var keys = Array.from(pendingReplyReads).slice(0, 128);
    sendingReads = true;
    fetch(api, {method: "POST", mode: "no-cors", credentials: "omit", headers: {"Content-Type":"text/plain;charset=utf-8"},
      body: JSON.stringify({t: token(), actor: "customer", seen: {surface: surface, keys: keys}})})
      .then(function () { return readBack(); }).then(function (r) {
        if (!r || !r.ok || !Array.isArray(r.seen_keys)) throw Error("unconfirmed");
        r.seen_keys.forEach(function (k) { visibleReplyReads.set(k, true); pendingReplyReads.delete(k); });
        // Only the server can say a pending reply has left this token's published thread.
        const available = Array.isArray(r.available_reply_keys) ? new Set(r.available_reply_keys) : null;
        keys.forEach(function (k) { if (available && !available.has(k)) pendingReplyReads.delete(k); });
        changed();
        if (keys.some(function (k) { return pendingReplyReads.has(k); })) throw Error("unconfirmed");
      }).catch(function () {
        if (enabled) readRetry = setTimeout(function () { readRetry = 0; flushReplyReads(); }, 15000);
      }).finally(function () { sendingReads = false; flushReplyReads(); });
  }
  function rescan() {
    if (!readObserver || document.visibilityState !== "visible") return;
    document.querySelectorAll("[data-reply-read]").forEach(function (row) { readObserver.unobserve(row); readObserver.observe(row); });
    flushReplyReads();
  }
  document.addEventListener("visibilitychange", rescan);
  document.addEventListener("close", rescan, true);
  return {
    // Call with every full read. The server's seen_keys REPLACE the confirmed set, as the page's own counter does, so a
    // receipt the server no longer holds (a restored backend) can be sent again. A full read without seen_keys means this
    // server keeps no receipts: nothing more is posted, and pending keys and any retry are dropped.
    accept: function (r) {
      if (!r || !Array.isArray(r.seen_keys)) {
        enabled = false; visibleReplyReads = new Map(); pendingReplyReads.clear();
        if (readRetry) { clearTimeout(readRetry); readRetry = 0; }
        return;
      }
      enabled = true; visibleReplyReads = new Map();
      r.seen_keys.forEach(function (k) { if (typeof k === "string") { visibleReplyReads.set(k, true); pendingReplyReads.delete(k); } });
    },
    active: function () { return enabled; },
    shown: function (key) {
      if (!eligible() || document.visibilityState !== "visible" || !key || visibleReplyReads.has(key)) return;
      pendingReplyReads.add(key); flushReplyReads();
    },
    has: function (k) { return visibleReplyReads.has(k); },
    watch: watchReplyRead,
    forget: function (node) { if (readObserver) readObserver.unobserve(node); }
  };
}
window.replyRead = {tracker: tracker, key: replyReadKey_};
}());
