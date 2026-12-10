(() => {
  'use strict';
  if (window.DeskMessage) return;

  const defaultLogo = '/assets/aap-mark-light.svg';
  // One text run, as in the mockup: a separate element for the status would shift its letters.
  const LABEL = 'The desk · AI agent · ';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const messages = new Map();
  const memorySeen = new Set();
  let storageKey, dialog, ui, active, timer;
  let switchingScope = false;

  function seenKey(id) {
    // Separate entries let two tabs mark different messages without overwriting each other.
    return storageKey + ':' + encodeURIComponent(String(id));
  }

  function isSeen(id) {
    if (!storageKey || id == null) return false;
    const key = seenKey(id);
    if (memorySeen.has(key)) return true;
    try { return localStorage.getItem(key) === '1'; }
    catch { return false; }
  }

  function markSeen(id) {
    const key = seenKey(id);
    memorySeen.add(key);
    try { localStorage.setItem(key, '1'); }
    catch { /* The in-memory mark lasts for this page visit. */ }
  }

  function dismiss() {
    if (!active) return;
    const message = active;
    clearInterval(timer);
    markSeen(message.id);
    active = null;
    dialog.close();
    return message.onClose;
  }

  function closeCard() {
    dismiss()?.();
  }

  function paintReply() {
    const { pending, sent, error, onReply } = active;
    ui.reply.hidden = sent;
    ui.sent.hidden = !sent;
    ui.error.textContent = error;
    ui.error.hidden = !error;
    ui.box.readOnly = pending;
    ui.send.disabled = pending || typeof onReply !== 'function';
    ui.send.textContent = pending ? 'Sending…' : 'Send';
    ui.replay.disabled = pending;
  }

  function finish() {
    clearInterval(timer);
    const skipHadFocus = document.activeElement === ui.skip;
    ui.words.textContent = active.text;
    ui.announcement.textContent = active.text;
    ui.caret.hidden = true;
    ui.status.textContent = LABEL + 'just now';
    ui.skip.hidden = true;
    paintReply();
    markSeen(active.id);
    if (skipHadFocus) ui.close.focus({ preventScroll: true });
  }

  function start(message) {
    const onPreviousClose = active && active !== message ? dismiss() : null;
    clearInterval(timer);
    active = message;
    ui.words.textContent = '';
    ui.announcement.textContent = '';
    ui.caret.hidden = false;
    ui.status.textContent = LABEL + 'writing to you';
    ui.skip.hidden = false;
    ui.reply.hidden = ui.sent.hidden = true;
    ui.box.value = message.draft;
    const time = message.at == null ? NaN : new Date(message.at).getTime();
    ui.status.title = Number.isFinite(time) ? new Date(time).toLocaleString() : '';

    if (!dialog.open) dialog.showModal();
    ui.bar.focus({ preventScroll: true });
    dialog.scrollTop = 0;
    if (!message.text || reducedMotion.matches) finish();
    else {
      const characters = Array.from(message.text);
      let index = 0;
      const node = ui.words.appendChild(document.createTextNode(''));
      timer = setInterval(() => {
        node.appendData(characters.slice(index, index + 2).join(''));
        index += 2;
        if (index >= characters.length) finish();
      }, 45);
    }
    onPreviousClose?.();
  }

  async function sendReply(event) {
    event.preventDefault();
    const message = active;
    const text = ui.box.value.trim();
    if (!message || message.pending || message.sent || !message.onReply) return;
    if (!text) {
      ui.box.focus();
      return;
    }
    message.pending = true;
    message.error = '';
    // Keep a focus target while Send and Replay are disabled.
    ui.close.focus({ preventScroll: true });
    paintReply();
    try {
      await message.onReply(text);
      message.sent = true;
      message.draft = '';
    } catch {
      message.error = 'Your reply could not be sent. Try again.';
    } finally {
      message.pending = false;
      if (active === message && ui.skip.hidden) {
        ui.box.value = message.draft;
        paintReply();
      }
    }
  }

  function trapKeys(event) {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      closeCard();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = Array.from(dialog.querySelectorAll('button, textarea'))
      .filter(control => !control.disabled && control.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    const current = document.activeElement;
    if (event.shiftKey && (current === first || !controls.includes(current))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && current === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function build() {
    // Some host pages style body > dialog. Keep the sheet in its own container.
    const host = document.createElement('div');
    host.innerHTML = `
      <dialog class="desk-message" aria-label="Message from the desk" aria-modal="true">
        <div class="dm-bar" tabindex="-1" autofocus>
          <img class="dm-logo" alt="Appraisal Partners" width="64" height="38">
          <div class="dm-brand"><span>desk<b>.</b></span><i>Appraisal Partners</i></div>
          <button type="button" class="dm-close" aria-label="Close message">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
        <div class="dm-label dm-status"></div>
        <div class="dm-body" aria-live="polite" aria-atomic="true"><span class="dm-words" aria-hidden="true"></span><span class="dm-caret" aria-hidden="true"></span><span class="dm-announcement"></span></div>
        <button type="button" class="dm-skip">Show it all now</button>
        <form class="dm-reply" hidden>
          <label for="desk-message-reply">Reply to the desk</label>
          <textarea class="dm-box" id="desk-message-reply" placeholder="Type here…"></textarea>
          <div class="dm-actions">
            <button type="submit" class="dm-send">Send</button>
            <button type="button" class="dm-replay">Replay</button>
          </div>
          <div class="dm-error" role="alert" hidden></div>
        </form>
        <div class="dm-sent" role="status" hidden>Sent. The desk will answer right here.</div>
      </dialog>`;
    dialog = host.firstElementChild;
    ui = {};
    for (const name of ['bar', 'logo', 'close', 'status', 'words', 'announcement', 'caret',
                         'skip', 'reply', 'box', 'send', 'replay', 'error', 'sent']) {
      ui[name] = dialog.querySelector('.dm-' + name);
    }
    ui.close.addEventListener('click', closeCard);
    ui.skip.addEventListener('click', finish);
    ui.box.addEventListener('input', () => { active.draft = ui.box.value; });
    ui.reply.addEventListener('submit', sendReply);
    ui.replay.addEventListener('click', () => replay(active.id));
    dialog.addEventListener('keydown', trapKeys);
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeCard(); });
    reducedMotion.addEventListener('change', () => {
      if (active && !ui.skip.hidden && reducedMotion.matches) finish();
    });
    document.body.append(host);
  }

  function mount({ logoSrc = defaultLogo, storageKey: key }) {
    if (typeof key !== 'string' || !key) throw new TypeError('DeskMessage needs a storageKey.');
    if (switchingScope) return;
    if (!dialog) build();
    if (storageKey !== key) {
      // An outgoing close callback may try to show its next queued message.
      switchingScope = true;
      try { closeCard(); }
      finally {
        messages.clear();
        storageKey = key;
        switchingScope = false;
        ui.logo.src = logoSrc;
      }
    } else {
      ui.logo.src = logoSrc;
    }
  }

  function show({ id, text, at, onReply, onClose, force = false }) {
    if (switchingScope) return;
    if (!storageKey) throw new Error('Mount DeskMessage before showing a message.');
    if (id == null || id === '' || typeof text !== 'string') return;
    id = String(id);
    let message = messages.get(id);
    if (!force && message && message === active) return;
    if (!message) {
      message = { id, draft: '', pending: false, sent: false, error: '' };
      messages.set(id, message);
    }
    Object.assign(message, { text, at, onReply, onClose });
    // Record even a suppressed message so the page can replay it after a reload.
    if (!force && isSeen(id)) return;
    start(message);
  }

  function replay(id) {
    if (switchingScope) return;
    const message = messages.get(String(id));
    if (!message) return;
    start(message);
  }

  window.DeskMessage = { mount, show, replay, isSeen };
})();
