(() => {
  'use strict';
  if (window.DeskMessage) return;

  // "The desk talks": a stage, not a chat box. The desk's words type out big, like speech (a slowdown at commas, a pause
  // between sentences); earlier sentences step back, smaller. When it has finished, he answers with big choices, or writes
  // back in a large writing area, and the desk answers in the same voice. Same API as before: mount, show, replay, isSeen.
  const defaultLogo = '/assets/aap-mark-light.svg';
  const LABEL = 'The desk · AI agent · ';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const messages = new Map();
  const memorySeen = new Set();
  let storageKey, dialog, ui, active, timer;
  let switchingScope = false;

  function seenKey(id) { return storageKey + ':' + encodeURIComponent(String(id)); }
  function isSeen(id) {
    if (!storageKey || id == null) return false;
    const key = seenKey(id);
    if (memorySeen.has(key)) return true;
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  }
  function markSeen(id) {
    const key = seenKey(id);
    memorySeen.add(key);
    try { localStorage.setItem(key, '1'); } catch { /* the in-memory mark lasts for this visit */ }
  }

  // His first name opens the talk: "Sam, we received your file." A word like "I" keeps its capital.
  function greet(name, text) {
    if (!name) return text;
    const keep = /^(I\b|I['’]|[A-Z]{2,}|[A-Z][a-z]+ [A-Z])/.test(text);
    return name + ', ' + (keep ? text : text.charAt(0).toLowerCase() + text.slice(1));
  }
  // Sentences, each with its own trailing space, so the words read back exactly as written. A break comes only at . ! ? …
  // that end a real sentence: followed by a space and the start of a new one (a capital, a digit, $, an opening quote or
  // bracket), or by the end of the text; and at a new line. Never inside a token (3.6, $1.5M, 4:15, a.m., an email or a
  // link), never after a common abbreviation (Dr. Ln. Co. p.m. e.g. …) or an initial (J. R. Smith), and never before a
  // word that goes on in lower case ("Wait... the file", "Co. sent it").
  const ABBREVIATIONS = new Set(('dr st ln rd ave blvd ct cir trl pkwy hwy apt no mr mrs ms inc co llc vs approx ' +
    'a.m p.m e.g i.e u.s').split(' '));
  function sentences(text) {
    const out = [], n = text.length;
    let start = 0, i = 0;
    const cut = end => {   // a gap of only spaces or new lines stays with the sentence before it
      const part = text.slice(start, end);
      if (part.trim()) out.push(part); else if (out.length) out[out.length - 1] += part;
      start = end;
    };
    while (i < n) {
      const ch = text[i];
      if (ch === '\n') { let j = i; while (j < n && /\s/.test(text[j])) j++; cut(j); i = j; continue; }
      if (!/[.!?…]/.test(ch)) { i++; continue; }
      let j = i;
      while (j < n && /[.!?…]/.test(text[j])) j++;          // a run: "?!", "..."
      while (j < n && /["”’)\]]/.test(text[j])) j++;        // closing quotes and brackets stay with it
      if (j < n && !/\s/.test(text[j])) { i = j; continue; } // inside a token: 3.6, a.m., desk@site.com, site.com/start
      let k = j;
      while (k < n && /[ \t\u00a0]/.test(text[k])) k++;
      const next = text[k];
      if (next !== undefined && next !== '\n' && !/[A-Z0-9$"“‘'(\[À-Ý]/.test(next)) { i = j; continue; }   // goes on in lower case
      if (ch === '.' && j - i === 1) {
        const word = text.slice(0, i).split(/\s/).pop().replace(/^[("“‘'\[]+/, '');
        if (ABBREVIATIONS.has(word.toLowerCase()) || /^[A-Z]$/.test(word)) { i = j; continue; }   // Dr. Co. p.m. J.
      }
      cut(k); i = k;
    }
    cut(n);
    return out;
  }
  function pauseAfter(ch, next) {   // the rhythm of speech, in milliseconds
    if (/[.!?…]/.test(ch) && (!next || /\s/.test(next))) return 460;
    if (/[,;:—]/.test(ch)) return 200;
    return 0;
  }

  function stop() { clearTimeout(timer); timer = null; }
  function dismiss() {
    if (!active) return;
    const message = active;
    stop();
    markSeen(message.id);
    active = null;
    dialog.close();
    return message.onClose;
  }
  function closeCard() { dismiss()?.(); }

  function lines(text, all) {   // all at once: earlier sentences small, the last one big
    ui.words.textContent = '';
    const list = sentences(text);
    list.forEach((s, i) => {
      const p = document.createElement('span');
      p.className = i === list.length - 1 ? 'dm-now' : 'dm-said';
      p.textContent = s;
      ui.words.appendChild(p);
    });
    if (!all) return null;
  }

  // Types `text` into the stage, sentence by sentence; calls done() when it has all been said.
  function speak(text, done) {
    stop();
    ui.words.textContent = '';
    ui.caret.hidden = false;
    const list = sentences(text);
    let si = -1, chars = [], ci = 0, node = null;
    function nextSentence() {
      const prev = ui.words.lastElementChild;
      if (prev) prev.className = 'dm-said';
      si++;
      if (si >= list.length) { ui.caret.hidden = true; done(); return; }
      const p = document.createElement('span');
      p.className = 'dm-now';
      node = p.appendChild(document.createTextNode(''));
      p.appendChild(ui.caret);
      ui.words.appendChild(p);
      chars = Array.from(list[si]); ci = 0;
      tick();
    }
    function tick() {
      if (ci >= chars.length) { timer = setTimeout(nextSentence, si < list.length - 1 ? 380 : 0); return; }
      const ch = chars[ci++];
      node.appendData(ch);
      timer = setTimeout(tick, 30 + (ci % 3) * 6 + pauseAfter(ch, chars[ci]));
    }
    nextSentence();
  }

  function show_(el, on) { el.hidden = !on; }
  function paint() {
    const m = active, phase = m.phase;
    show_(ui.skip, phase === 'speaking');
    show_(ui.choices, phase === 'choices');
    show_(ui.reply, phase === 'writing' || phase === 'sending');
    show_(ui.done, phase === 'done');
    show_(ui.replay, phase === 'choices' || phase === 'done');
    show_(ui.note, !!m.note && phase !== 'speaking');
    ui.note.textContent = m.note || '';
    ui.error.textContent = m.error; ui.error.hidden = !m.error;
    ui.box.readOnly = phase === 'sending';
    ui.send.disabled = phase === 'sending' || typeof m.onReply !== 'function';
    ui.send.textContent = phase === 'sending' ? 'Sending…' : 'Send';
    ui.status.textContent = LABEL + (phase === 'speaking' || phase === 'answering' ? 'writing to you' : 'just now');
  }

  function choicesFor(m) {
    ui.choices.textContent = '';
    const last = (sentences(m.spoken).pop() || '').trim();
    const asks = /\?["”’)]*$/.test(last);
    const list = asks && m.onReply ? [['Yes', () => answer(m, 'Yes')], ['No', () => answer(m, 'No')]] : [['Got it', () => gotIt(m)]];
    if (m.onReply) list.push(['Write back', () => write(m)]);
    list.forEach(([label, act], i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'dm-choice' + (i === 0 ? ' dm-first' : ''); b.textContent = label;
      b.addEventListener('click', act);
      ui.choices.appendChild(b);
    });
  }

  function finish() {   // the desk's message has been said in full (typed to the end, Show it all, or reduced motion)
    const m = active;
    stop();
    lines(m.spoken);
    ui.caret.hidden = true;
    ui.announcement.textContent = m.spoken;
    m.phase = m.sent ? 'done' : 'choices';
    choicesFor(m);
    paint();
    markSeen(m.id);
    const first = ui.choices.querySelector('button');
    if (first && document.activeElement === ui.skip) first.focus({ preventScroll: true });
  }

  function respond(m, words, note) {   // the desk answers him in the same voice
    m.phase = 'answering'; m.note = note || ''; paint();
    ui.skip.hidden = true;
    const end = () => { if (active !== m) return; m.phase = 'done'; paint(); ui.announcement.textContent = words; ui.doneBtn.focus({ preventScroll: true }); };
    if (reducedMotion.matches) { lines(words); end(); } else speak(words, end);
  }
  function you(m) { return m.name ? ', ' + m.name : ''; }
  function gotIt(m) { respond(m, 'Great' + you(m) + '. I’m right here if you need me.'); }
  function write(m) {
    m.phase = 'writing'; m.error = ''; paint();
    ui.box.value = m.draft;
    ui.box.focus({ preventScroll: true });
  }
  async function answer(m, text) {
    if (!m.onReply || m.phase === 'sending') return;
    text = String(text || '').trim();
    if (!text) { ui.box.focus(); return; }
    m.phase = 'sending'; m.error = ''; paint();
    ui.close.focus({ preventScroll: true });
    try {
      await m.onReply(text);
      m.sent = true; m.draft = '';
      if (active === m) respond(m, 'Got it' + you(m) + '. I’ll get back to you right here.');
    } catch (e) {
      if (/Preview only/.test(String(e && e.message || e))) {   // a preview page: nothing is sent, the dialogue still shows
        m.draft = '';
        if (active === m) respond(m, 'Got it' + you(m) + '. I’ll get back to you right here.', 'Preview: nothing was sent.');
        return;
      }
      m.error = 'Your reply could not be sent. Try again.';
      m.phase = 'writing';
      if (active === m) { paint(); ui.box.value = m.draft || text; }
    }
  }

  function start(message) {
    const onPreviousClose = active && active !== message ? dismiss() : null;
    stop();
    active = message;
    message.spoken = greet(message.name, message.text);
    message.phase = 'speaking'; message.note = ''; message.error = '';
    ui.announcement.textContent = '';
    ui.box.value = message.draft;
    const time = message.at == null ? NaN : new Date(message.at).getTime();
    ui.status.title = Number.isFinite(time) ? new Date(time).toLocaleString() : '';
    paint();
    if (!dialog.open) dialog.showModal();
    ui.bar.focus({ preventScroll: true });
    dialog.scrollTop = 0;
    if (!message.text || reducedMotion.matches) finish();
    else speak(message.spoken, finish);
    onPreviousClose?.();
  }

  function trapKeys(event) {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault(); event.stopPropagation(); closeCard(); return;
    }
    if (event.key !== 'Tab') return;
    const controls = Array.from(dialog.querySelectorAll('button, textarea')).filter(c => !c.disabled && c.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1], current = document.activeElement;
    if (event.shiftKey && (current === first || !controls.includes(current))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && current === last) { event.preventDefault(); first.focus(); }
  }

  function build() {
    const host = document.createElement('div');   // some host pages style body > dialog
    host.innerHTML = `
      <dialog class="desk-message" aria-label="The desk is talking to you" aria-modal="true">
        <div class="dm-bar" tabindex="-1" autofocus>
          <img class="dm-logo" alt="Appraisal Partners" width="64" height="38">
          <div class="dm-brand"><span>desk<b>.</b></span><i>Appraisal Partners</i></div>
          <button type="button" class="dm-close" aria-label="Close">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
        <div class="dm-stage">
          <div class="dm-label dm-status"></div>
          <div class="dm-body" aria-live="polite" aria-atomic="true"><div class="dm-words" aria-hidden="true"></div><span class="dm-caret" aria-hidden="true"></span><span class="dm-announcement"></span></div>
          <div class="dm-choices" hidden></div>
          <form class="dm-reply" hidden>
            <label for="desk-message-reply">Write back to the desk</label>
            <textarea class="dm-box" id="desk-message-reply" placeholder="Write here…"></textarea>
            <div class="dm-actions">
              <button type="submit" class="dm-send">Send</button>
              <button type="button" class="dm-back">Back</button>
            </div>
            <div class="dm-error" role="alert" hidden></div>
          </form>
          <div class="dm-done" hidden><button type="button" class="dm-choice dm-first dm-done-btn">Close</button></div>
          <div class="dm-note" role="status" hidden></div>
          <div class="dm-controls">
            <button type="button" class="dm-skip">Show it all</button>
            <button type="button" class="dm-replay" hidden>Replay</button>
          </div>
        </div>
      </dialog>`;
    dialog = host.firstElementChild;
    ui = {};
    for (const name of ['bar', 'logo', 'close', 'status', 'words', 'announcement', 'caret', 'choices', 'skip', 'reply',
                         'box', 'send', 'back', 'replay', 'error', 'done', 'note']) ui[name] = dialog.querySelector('.dm-' + name);
    ui.doneBtn = dialog.querySelector('.dm-done-btn');
    ui.close.addEventListener('click', closeCard);
    ui.doneBtn.addEventListener('click', closeCard);
    ui.skip.addEventListener('click', finish);
    ui.box.addEventListener('input', () => { active.draft = ui.box.value; });
    ui.reply.addEventListener('submit', event => { event.preventDefault(); answer(active, ui.box.value); });
    ui.back.addEventListener('click', () => { active.phase = 'choices'; paint(); ui.choices.querySelector('button')?.focus(); });
    ui.replay.addEventListener('click', () => replay(active.id));
    dialog.addEventListener('keydown', trapKeys);
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeCard(); });
    reducedMotion.addEventListener('change', () => { if (active && active.phase === 'speaking' && reducedMotion.matches) finish(); });
    document.body.append(host);
  }

  function mount({ logoSrc = defaultLogo, storageKey: key }) {
    if (typeof key !== 'string' || !key) throw new TypeError('DeskMessage needs a storageKey.');
    if (switchingScope) return;
    if (!dialog) build();
    if (storageKey !== key) {
      switchingScope = true;   // an outgoing close callback may try to show its next queued message
      try { closeCard(); }
      finally { messages.clear(); storageKey = key; switchingScope = false; ui.logo.src = logoSrc; }
    } else ui.logo.src = logoSrc;
  }

  function show({ id, text, at, onReply, onClose, name, force = false }) {
    if (switchingScope) return;
    if (!storageKey) throw new Error('Mount DeskMessage before showing a message.');
    if (id == null || id === '' || typeof text !== 'string') return;
    id = String(id);
    let message = messages.get(id);
    if (!force && message && message === active) return;
    if (!message) { message = { id, draft: '', sent: false, error: '' }; messages.set(id, message); }
    const first = typeof name === 'string' && /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{0,23}$/.test(name.trim()) ? name.trim() : '';
    Object.assign(message, { text, at, onReply, onClose, name: first });
    if (!force && isSeen(id)) return;   // recorded even when suppressed, so the page can replay it
    start(message);
  }

  function replay(id) {
    if (switchingScope) return;
    const message = messages.get(String(id));
    if (message) start(message);
  }

  window.DeskMessage = { mount, show, replay, isSeen };
})();
