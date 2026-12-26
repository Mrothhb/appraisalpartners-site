(() => {
  'use strict';
  if (window.DeskMessage) return;

  // "The desk talks", in a panel at the top of the page. The panel is part of the page: it sits under the site's header,
  // above everything else and as wide as the page's column, and the page below stays in view and scrolls as always. It
  // grows in gently (the page below moves down), then the desk's words type out big, like speech (a slowdown at commas, a
  // pause between sentences); the line before steps back, smaller. One or two lines at a time, then a quiet Continue; Ask
  // a question and Show it all stay up the whole time. While the desk asks him something, the panel gets a quiet ring and
  // the page below it dims a little. He answers with the buttons, or writes back right in the panel, and the desk answers
  // in the same voice. Closed or done, the panel folds away; the message stays in the page's own messages.
  // API: mount, show, idle, replay, isSeen, isOpen, canonicalId.
  // A staff view (mount with staff: true) sees the same talk, but nothing is written to the device, so it plays again on
  // every visit, and every way of replying is turned off.
  // v3 (Matt 12-11): the desk is always there on a pilot page. With nothing new it says so and offers "Write to the desk"
  // (idle). A new note first asks "Read it now?" (Yes / Not now). No frame: the words sit on the page,
  // under a soft fade with a small desk logo, and Hide folds it to one quiet line for this visit.
  const defaultLogo = '/assets/aap-mark.svg';
  const AI = 'This is the Desk AI agent';   // the AI line rides in the label on every note, never as a beat of its own
  const LABEL = AI + ' · ';
  const STAFF_NOTE = 'Staff view: replies are off';
  const REPLIES = new Set(['Yes', 'No', 'Write back', 'Write to the desk']);   // the answers that reply to the desk
  // The first talk on a device opens with one beat that says who is talking; once it has been said there, never again.
  const INTRO = name => 'Hi' + (name ? ' ' + name : '') + ', it’s the desk. We’ll leave you notes right here from now on.';
  const OFFER = 'If you have a question or anything on your mind, drop it here and I’ll take care of it.';
  const IDLE = (name, first) => 'Hi' + (name ? ' ' + name : '') + (first ? ', it’s the desk. Nothing new for you right now. ' : ', nothing new for you right now. ') + OFFER;
  const AFTER = OFFER;
  const ASK = name => 'Hi' + (name ? ' ' + name : '') + ', we have something for you. Read it now?';
  const AI_SENTENCE = /(^|\s)This is the Desk AI agent\.(?=\s|$)/g;
  const GROW = 520;       // a fresh open: the panel grows in at the top of the page, and the page below moves down gently
  const ENTRANCE = 800;   // the first line types once the panel is in
  const FOLD = 420;       // closed or done: the panel folds away
  const FOLLOW = 260;     // a new beat, Show it all, the writing area: the panel's height follows what it shows
  const EASE = 'cubic-bezier(.2, 0, .2, 1)';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const messages = new Map();
  const memorySeen = new Set();
  let storageKey, logo = defaultLogo, place = null, panel, ui, active, timer, fullTimer;
  let switchingScope = false;
  let staff = false;   // a staff view: the played record and beat progress live in memory only, and replies are off
  const memoryBeats = new Map();
  // v3: always there. idleConf = { name, onReply } once the page asks for it; later = a note he put off (Not now, or Hide
  // part way), still unread; folded = he tapped Hide (one quiet line, this visit); historyFn = the page's earlier notes.
  let idleConf = null, later = null, folded = false, historyFn = null, idleSaid = false, sentHere = false;
  function synthetic(m) { return !!m && (m.isIdle || m.isAsk); }

  // ---- The played record, one per device ----
  // An order's talk plays only on its form and a general one only on the Orders page; both pages keep one device-wide
  // record (storageKey "deskmsg:v2") under one name for a message (canonicalId), so each plays by itself once. Played means
  // typed to the end, Show it all, or closed. A message marked under an older key on this device counts as played.
  function hash(s) {
    let a = 0x811c9dc5, b = 0x9747b28c;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995); b ^= b >>> 13; }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }
  // The order, the minute it was written, and a short hash of its words with the spaces collapsed. The Orders page's copy
  // of a reply keeps its time to the minute (in Central time) and its first 3000 characters, and may carry another id.
  function canonicalId(order, at, text) {
    const t = typeof at === 'number' ? at : Date.parse(at);
    const minute = Number.isFinite(t) ? new Date(Math.floor(t / 60000) * 60000).toISOString().slice(0, 16) + 'Z' : String(at == null ? '' : at).trim();
    const words = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 2000);
    return String(order == null ? '' : order).trim() + '|' + minute + '|' + hash(words);
  }
  // A note's read key on the server (replyReadKey_, word for word): the order it belongs to ('' for a general note), its
  // exact time (the original instant a mirrored copy carries in source_at), its words and its id. '' when it has none.
  function readKey(scope, row) {
    const t = row ? Date.parse(row.source_at || row.at) : NaN;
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
  function keyIn(scope, id) { return scope + ':' + encodeURIComponent(String(id)); }
  function seenKey(id) { return keyIn(storageKey, id); }
  function marked(key) {
    if (memorySeen.has(key)) return true;
    if (staff) return false;
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  }
  function isSeen(id, legacy) {   // it has played on this device (seen only stops it opening by itself)
    if (!storageKey || id == null) return false;
    if (marked(seenKey(id))) return true;
    if (staff) return false;   // a staff view goes by this visit only
    const old = [].concat(legacy || []).some(o => o && typeof o.storageKey === 'string' && o.storageKey && o.id != null && o.id !== '' &&
      marked(keyIn(o.storageKey, o.id)));
    if (old) markSeen(id);   // seen under its old key: the record moves to the new one
    return old;
  }
  function markSeen(id) {
    if (String(id).startsWith('__')) return;   // the idle line and the ask are never a message to mark
    const key = seenKey(id);
    memorySeen.add(key);
    if (staff) return;
    try { localStorage.setItem(key, '1'); } catch { /* the in-memory mark lasts for this visit */ }
  }
  function introKey() { return storageKey + ':intro'; }
  function markIntro() {   // the intro has been said on this device (in a staff view: in this visit)
    const key = introKey();
    memorySeen.add(key);
    if (staff) return;
    try { localStorage.setItem(key, '1'); } catch {}
  }

  // His first name opens the talk: "Sam, we received your file." A word like "I" keeps its capital.
  function greet(name, text) {
    if (!name) return text;
    const said = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');   // a note that already greets him ("Sam, …", "Hi Sam, …") keeps its own opening
    if (new RegExp('(^|[^A-Za-zÀ-ÿ])' + said + '([^A-Za-zÀ-ÿ]|$)', 'i').test(text.match(/^[^.!?]*/)[0].split(/\s+/).slice(0, 12).join(' '))) return text;   // its first sentence names him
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
      while (k < n && /[ \t ]/.test(text[k])) k++;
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

  // ---- Beats: the desk says one or two short lines at a time, then a quiet Continue. ----
  const MAX_WORDS = 20;
  const LIST_ITEM = /^\s*(?:[-•*]|\d{1,2}[.)])\s+\S/;
  const WARM = ['Great.', 'Okay.'];
  function wordCount(s) { return s.split(/\s+/).filter(Boolean).length; }
  function asks(s) { return /\?["”’)]*\s*$/.test(s); }
  function listItems(para) {   // "1. … 2. … 3. …" inside one paragraph: each numbered item is its own beat
    const re = /(^|\s)(\d{1,2})[.)]\s+(?=\S)/g;
    let run = [], best = [], hit;
    while ((hit = re.exec(para))) {
      const n = Number(hit[2]), at = hit.index + hit[1].length;
      if (n === run.length + 1) run.push(at);
      else if (n === 1) run = [at];
      if (run.length > best.length) best = run.slice();
    }
    if (best.length < 2) return [para];
    return [para.slice(0, best[0])].concat(best.map((at, i) => para.slice(at, best[i + 1])));
  }
  function beats(text) {   // paragraphs and list items are beats; other text goes 2 sentences / ~20 words at a time
    const out = [];
    for (const para of String(text).split(/\n+/)) {
      for (const chunk of listItems(para)) {
        const piece = chunk.trim();
        if (!piece) continue;
        if (LIST_ITEM.test(piece)) { out.push(piece.replace(/\s+/g, ' ')); continue; }
        let beat = '', count = 0;
        const flush = () => { if (beat) out.push(beat); beat = ''; count = 0; };
        for (const s of sentences(piece)) {
          const line = s.trim().replace(/\s+/g, ' ');
          if (!line) continue;
          if (beat && (count >= 2 || wordCount(beat) + wordCount(line) > MAX_WORDS)) flush();
          beat = beat ? beat + ' ' + line : line;
          count++;
          if (asks(line)) flush();   // a question ends its beat
        }
        flush();
      }
    }
    return out;
  }

  // ---- Honest pace: the desk's hours, and the time it wrote ----
  const WAIT_LINE = 'Looking into that for you…';
  function afterHours(now) {   // outside 7:00-21:00 in America/Chicago
    try {
      const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }).format(now));
      return h < 7 || h >= 21;
    } catch { return false; }
  }
  function stamp(at) {   // "2:14 PM" today, "Tue 2:14 PM" otherwise
    const t = at == null ? NaN : new Date(at).getTime();
    if (!Number.isFinite(t)) return '';
    const d = new Date(t), time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s+/g, ' ');
    return d.toDateString() === new Date().toDateString() ? time : d.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + time;
  }

  // ---- The panel: in the page, then out of it, with the page below moving gently ----
  function isOpen() { return !!panel && panel.hasAttribute('data-open'); }
  function still() { return reducedMotion.matches || typeof panel.animate !== 'function'; }   // reduced motion: it simply appears and goes
  let motion = null, natural = 0;
  function now() {   // where the panel is right now, part way through a motion or not
    if (panel.hidden || !panel.isConnected) return { height: 0, opacity: 0, top: '0px', bottom: '0px' };
    const s = getComputedStyle(panel);
    return { height: panel.getBoundingClientRect().height, opacity: Number(s.opacity), top: s.marginTop, bottom: s.marginBottom };
  }
  function settle() { if (motion) { const m = motion; motion = null; m.cancel(); } panel.classList.remove('dm-moving'); }
  function move(from, to, duration, done) {   // the panel's height, margins and fade, from where it is to where it goes
    settle();
    panel.classList.add('dm-moving');
    const frame = f => ({ height: f.height + 'px', marginTop: f.top, marginBottom: f.bottom, opacity: f.opacity });
    const a = motion = panel.animate([frame(from), frame(to)], { duration, easing: EASE, fill: 'both' });
    a.finished.then(() => {
      if (motion !== a) return;
      motion = null;
      if (done) done();
      panel.classList.remove('dm-moving');
      a.cancel();
    }, () => {});   // turned back: whatever turned it carries on from here
  }
  function resting(height) { const s = getComputedStyle(panel); return { height, opacity: 1, top: s.marginTop, bottom: s.marginBottom }; }
  function put() {   // where the page asks for it (the top of its column), else at the top of the page
    try { if (typeof place === 'function') place(panel); } catch {}
    if (!panel.isConnected) document.body.prepend(panel);
  }
  function unfold() {   // returns true for a fresh open
    if (isOpen()) return false;
    const from = now();   // a fold under way turns back from where it is
    if (!panel.isConnected) put();
    panel.setAttribute('data-open', '');
    panel.hidden = false;
    settle();
    natural = ui.card.getBoundingClientRect().height;
    if (!still()) move(from, resting(natural), GROW);
    return true;
  }
  function fold() {   // closed or done: it folds away and the page below moves back up
    panel.removeAttribute('data-open');
    panel.classList.remove('dm-asking');
    clearTimeout(fullTimer);
    const gone = () => { panel.hidden = true; ui.full.textContent = ''; };
    if (still() || panel.hidden) { settle(); gone(); return; }
    move(now(), { height: 0, opacity: 0, top: '0px', bottom: '0px' }, FOLD, gone);
  }
  function follow() {   // what the panel shows changed height: it follows gently instead of jumping
    const h = ui.card.getBoundingClientRect().height, was = natural;
    if (Math.abs(h - was) < 0.5) return;
    natural = h;
    if (!isOpen() || panel.hidden || !was || !h || still()) return;
    const from = motion ? now() : null;
    settle();
    move(from || resting(was), resting(h), FOLLOW);
  }

  // Programmatic focus only ever moves inside the panel, or from nowhere into it: the panel never takes it from the page.
  const QUIET = ['ask', 'skip', 'replay', 'close', 'more'];
  function focusFree() {
    const a = document.activeElement;
    return !a || a === document.body || a === document.documentElement || panel.contains(a);
  }
  function hold() {   // his focus stays with the panel while it talks, so Enter continues and Esc closes
    if (active && active.isIdle) return;   // the idle line never takes his focus
    const a = document.activeElement;
    if (!focusFree() || (a && QUIET.some(n => ui[n] === a) && a.getClientRects().length)) return;
    if (a !== panel) panel.focus({ preventScroll: true });
  }

  // ---- The talk ----
  let typing = null, seenWatch = null;   // what is being said right now: { done }
  function stop() { clearTimeout(timer); timer = null; typing = null; if (seenWatch) { seenWatch.disconnect(); seenWatch = null; } }
  function whenSeen(fn) {   // the desk speaks once its panel is on his screen (he may have scrolled the page past it)
    const r = panel.getBoundingClientRect();
    if ((r.bottom > 0 && r.top < window.innerHeight) || typeof IntersectionObserver !== 'function') { fn(); return; }
    const watch = seenWatch = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting) || seenWatch !== watch) return;
      watch.disconnect(); seenWatch = null;
      fn();
    });
    watch.observe(panel);
  }
  function beatKey(id) { return seenKey(id) + ':beat'; }
  function savedBeat(id) {
    if (staff) return memoryBeats.get(beatKey(id)) || 0;
    try { const n = parseInt(localStorage.getItem(beatKey(id)), 10); return n > 0 ? n : 0; } catch { return 0; }
  }
  function saveBeat(m) {   // closed mid-way: the next open resumes at this beat (counted in the message, the intro aside)
    if (synthetic(m)) return;
    const at = m.beat - (m.intro ? 1 : 0);
    if (staff) { if (m.reached || at <= 0) memoryBeats.delete(beatKey(m.id)); else memoryBeats.set(beatKey(m.id), at); return; }
    try { if (m.reached || at <= 0) localStorage.removeItem(beatKey(m.id)); else localStorage.setItem(beatKey(m.id), String(at)); } catch {}
  }
  function dismiss(switching) {
    if (!active) return;
    const message = active;
    stop();
    if (!synthetic(message)) markSeen(message.id);
    active = null;
    panel.removeAttribute('data-talking');
    if (!switching) {   // another message takes its place: the panel stays
      if (idleConf && !folded) showIdle(!synthetic(message));   // always there: back to the quiet idle line
      else if (idleConf) quiet();
      else fold();
    }
    return synthetic(message) ? null : message.onClose;
  }
  function closeCard() { dismiss()?.(); }
  function finish() { closeCard(); }   // the message is over (typed to the end, Got it): marked, then the idle line

  function formAttachmentCode(href) {
    if (typeof href !== 'string') return '';
    const match = /^https:\/\/appraisalpartners\.net\/form\/(?:\?|#(?=t=aap2-))t=([A-Za-z0-9_-]{32,64})(?:&r=[a-f0-9]{64})?$/.exec(href);
    return match && match[0] === href ? match[1] : '';
  }
  function formAttachmentLink(href) {
    if (!formAttachmentCode(href)) return null;
    const link = document.createElement('a');
    link.href = href;
    link.textContent = 'Open your form';
    link.style.marginInlineStart = '0.35em';
    return link;
  }
  function show_(el, on) { el.hidden = !on; }
  function said(text, cls) {
    const s = document.createElement('span');
    s.className = cls || 'dm-now'; s.textContent = text;
    ui.words.replaceChildren(s);
  }
  function setPrev(text, who) {   // the line before steps back, smaller, on one line; his own words show there too
    if (!text) { ui.prev.replaceChildren(); return; }
    const s = document.createElement('span');
    s.className = who === 'his' ? 'dm-his' : 'dm-said'; s.textContent = text;
    ui.prev.replaceChildren(s);
  }
  function ghosts(box, lines) {   // unseen copies of every beat, so the words keep the height of the longest one
    box.replaceChildren(...lines.map(t => { const s = document.createElement('span'); s.textContent = t; return s; }));
  }
  function type(text, done) {   // typed like speech; the whole line is laid out first, so nothing jumps
    stop();
    typing = { done };
    const line = document.createElement('span'), rest = document.createElement('span'), node = document.createTextNode('');
    line.className = 'dm-now'; rest.className = 'dm-rest'; rest.textContent = text;
    line.append(node, ui.caret, rest);
    ui.caret.hidden = false;
    ui.words.replaceChildren(line);
    const chars = Array.from(text);
    let ci = 0;
    (function tick() {
      if (ci >= chars.length) { timer = setTimeout(hurry, 140); return; }
      const ch = chars[ci++];
      node.appendData(ch);
      rest.textContent = chars.slice(ci).join('');
      timer = setTimeout(tick, 30 + (ci % 3) * 6 + pauseAfter(ch, chars[ci]));
    })();
  }
  function hurry() {   // a tap on the words or Enter: finish what is being said now
    const t = typing;
    if (!t) return;
    stop();
    t.done();
  }

  function answered(m, i) { return m.answered === i; }
  function asking(m) {   // the desk is asking him something right now: a question beat, its answers, or his reply to it
    if (synthetic(m)) return false;   // the ask and the idle line are a change of state, not a question that dims the page
    const p = m.phase, last = m.beats.length - 1;
    if (p === 'all') return realQuestion(m, last) && !answered(m, last);
    if (p === 'writing' || p === 'sending') {
      const at = m.back && m.back.phase === 'all' ? last : m.beat;
      return realQuestion(m, at) && !answered(m, at);
    }
    return (p === 'breathing' || p === 'speaking' || p === 'choices') && realQuestion(m, m.beat) && !answered(m, m.beat);
  }
  // Bounds of an element after clipping by the visual viewport and nested scroll areas.
  function screenBounds(node) {
    const r = node.getBoundingClientRect(), view = window.visualViewport;
    const x = view ? view.offsetLeft : 0, y = view ? view.offsetTop : 0;
    const clip = {left: Math.max(r.left,x), top: Math.max(r.top,y),
      right: Math.min(r.right,x+(view ? view.width : innerWidth)), bottom: Math.min(r.bottom,y+(view ? view.height : innerHeight))};
    let containingBlock = null;
    for (let el = node; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (Number(style.opacity) === 0) return null;
      if (el === containingBlock) containingBlock = null;
      if (containingBlock) continue;
      if (el !== document.scrollingElement && (style.overflowX !== 'visible' || style.overflowY !== 'visible')) {
        const box = el.getBoundingClientRect();
        if (style.overflowX !== 'visible') {
          clip.left = Math.max(clip.left, box.left + el.clientLeft);
          clip.right = Math.min(clip.right, box.left + el.clientLeft + el.clientWidth);
        }
        if (style.overflowY !== 'visible') {
          clip.top = Math.max(clip.top, box.top + el.clientTop);
          clip.bottom = Math.min(clip.bottom, box.top + el.clientTop + el.clientHeight);
        }
      }
      // Out-of-flow descendants escape scroll clips between them and their containing block.
      if (style.position === 'fixed' || style.position === 'absolute') containingBlock = el.offsetParent || document.documentElement;
    }
    return clip.right > clip.left && clip.bottom > clip.top ? clip : null;
  }
  function textRects(text) {
    const range = document.createRange();
    range.selectNodeContents(text);
    return Array.from(range.getClientRects()).filter(r => r.width > 0 && r.height > 0);
  }
  const area = rect => rect.width * rect.height;

  // Hit-test the text after clipping. A cover can cross the middle of a line without
  // touching its corners. Split at overlapping element edges before hit-testing.
  // All notes checked in the same pass share one snapshot of the page's rectangles.
  function screenSample() {
    let boxes;
    function pageBoxes() {
      if (boxes) return boxes;
      boxes = [];
      const root = document.querySelector('dialog[open]') || document.body;
      for (const el of root.getElementsByTagName('*')) {
        for (const rect of el.getClientRects()) {
          if (rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight &&
              rect.right > 0 && rect.left < innerWidth) boxes.push({el, rect});
        }
      }
      return boxes;
    }
    function exposed(owner, line, clip) {
      if (!clip) return 0;
      const left = Math.max(line.left, clip.left), right = Math.min(line.right, clip.right);
      const top = Math.max(line.top, clip.top), bottom = Math.min(line.bottom, clip.bottom);
      if (right <= left || bottom <= top) return 0;
      const xs = new Set([left, right]), ys = new Set([top, bottom]), untargetable = [];
      for (const {el, rect} of pageBoxes()) {
        if (rect.right <= left || rect.left >= right || rect.bottom <= top || rect.top >= bottom || el.contains(owner)) continue;
        xs.add(Math.max(left, rect.left)); xs.add(Math.min(right, rect.right));
        ys.add(Math.max(top, rect.top)); ys.add(Math.min(bottom, rect.bottom));
        // Hit tests pass through pointer-transparent layers. With uncertain stacking
        // subtract their overlap conservatively, including opaque decorative covers.
        const style = getComputedStyle(el);
        if (style.pointerEvents === 'none' && style.visibility === 'visible' && Number(style.opacity) > 0) untargetable.push(rect);
      }
      const x = [...xs].sort((a,b) => a-b), y = [...ys].sort((a,b) => a-b);
      let sum = 0;
      for (let i = 1; i < x.length; i++) for (let j = 1; j < y.length; j++) {
        const cx = (x[i-1]+x[i])/2, cy = (y[j-1]+y[j])/2;
        if (untargetable.some(r => cx >= r.left && cx < r.right && cy >= r.top && cy < r.bottom)) continue;
        if (document.elementFromPoint(cx, cy) === owner) sum += (x[i]-x[i-1])*(y[j]-y[j-1]);
      }
      return sum;
    }
    return function measure(text) {
      const owner = text.parentElement, rects = textRects(text);
      const style = getComputedStyle(owner);
      const clip = style.visibility === 'visible' && Number(style.opacity) > 0 ? screenBounds(owner) : null;
      return {full: rects.reduce((sum,r) => sum + area(r), 0),
        visible: rects.reduce((sum,r) => sum + exposed(owner,r,clip), 0)};
    };
  }

  function talkVisible(measure) {
    const m = active, now = ui.words.firstElementChild;
    if (!m || !(m.phase === 'speaking' || m.phase === 'choices') ||
        !now || !now.matches('.dm-now') || !now.firstChild || now.firstChild.nodeType !== Node.TEXT_NODE) return false;
    // Invisible sizing spans already lay out every complete beat at the speaking font.
    // Only actually typed text and the clipped previous desk beat can earn exposure.
    const weights = Array.from(ui.sizer.children, ghost => textRects(ghost.firstChild).reduce((sum,r) => sum + area(r), 0));
    const full = weights.reduce((sum, size) => sum + size, 0);
    let visible = measure(now.firstChild).visible;
    const prev = ui.prev.firstElementChild;
    if (m.beat > 0 && prev && prev.matches('.dm-said') && prev.textContent === m.beats[m.beat-1]) {
      const prior = measure(prev.firstChild);
      if (prior.full) visible += weights[m.beat-1] * prior.visible / prior.full;
    }
    return full > 0 && visible >= full / 2;
  }

  function paintAttachment() {
    if (!active || !ui) return;
    const visible = !synthetic(active) && ['breathing', 'speaking', 'choices', 'all'].includes(active.phase);
    const href = visible && active.getFormHref ? active.getFormHref() : '';
    if (formAttachmentCode(href)) ui.attachment.setAttribute('href', href);
    else ui.attachment.removeAttribute('href');
    show_(ui.attachment, ui.attachment.hasAttribute('href'));
  }
  function refreshAttachments() {
    if (!active || !ui) return;
    paintAttachment();
    if (!ui.history.hidden) renderHistory();
  }
  function paint() {
    const m = active, p = m.phase, total = m.beats.length;
    const writing = p === 'writing' || p === 'sending', talking = p === 'breathing' || p === 'speaking' || p === 'answering';
    const reading = p === 'breathing' || p === 'speaking' || p === 'choices';   // the desk's own message is on show
    const syn = synthetic(m);   // the idle line or the ask: never a message, never marked, no Show it all or Replay
    panel.dataset.phase = p;
    panel.toggleAttribute('data-reached', !!m.reached && !syn);   // the whole message has been said or shown
    panel.classList.toggle('dm-new', !!m.isAsk);    // a new note: the calm change of state (tint, dot, blue words)
    panel.classList.toggle('dm-idle', !!m.isIdle);
    panel.classList.remove('dm-folded');
    panel.classList.toggle('dm-breathing', p === 'breathing' || p === 'waiting');
    panel.classList.toggle('dm-speaking', p === 'speaking' || p === 'answering');
    panel.classList.toggle('dm-asking', asking(m));   // the page below dims a little while he is asked; an update dims nothing
    show_(ui.ask, (reading || p === 'all') && replies(m) && !syn);   // Ask a question and Show it all stay up
    ui.ask.disabled = staff;
    show_(ui.staff, staff);
    paintAttachment();
    show_(ui.skip, reading && !syn);
    show_(ui.replay, !syn && !talking && p !== 'sending' && (m.beat > 0 || m.reached));
    show_(ui.earlier, !!m.isIdle && !writing && p !== 'sending' && history().length > 0);
    show_(ui.history, false);
    ui.earlier.textContent = 'Earlier notes';
    show_(ui.quiet, false);
    show_(ui.stage, true);
    show_(ui.past, p !== 'all');
    show_(ui.body, p !== 'all' && !writing);
    show_(ui.all, p === 'all');
    // Observe the printed beat, or the whole printed note. Prompts and typewriter spacers have no key.
    noteElement(ui.stage, !syn && !staff && reading ? m.noteKey : '');
    noteElement(ui.all, !syn && p === 'all' ? m.noteKey : '');
    show_(ui.reply, writing);
    const counting = total > 1 && reading && !syn;   // every note in more than one part: how far along, and how many are left
    show_(ui.progress, counting);
    if (counting) {
      ui.dots.replaceChildren(...m.beats.map((b, i) => { const d = document.createElement('i'); if (i <= m.beat) d.className = 'dm-on'; return d; }));
      ui.count.textContent = (m.beat + 1) + ' of ' + total;
    }
    show_(ui.foot, reading || p === 'all');
    show_(ui.prompt, p === 'choices' && !!m.prompt);
    ui.prompt.textContent = m.prompt || '';
    ui.choices.classList.toggle('dm-later', p !== 'choices' && p !== 'all');   // the buttons keep their place while it talks
    show_(ui.more, p === 'waiting' && typeof m.onReply === 'function');
    show_(ui.note, !!m.note && !talking);
    ui.note.textContent = m.note || '';
    ui.error.textContent = m.error || ''; ui.error.hidden = !m.error;
    ui.box.readOnly = p === 'sending';
    ui.send.disabled = staff || p === 'sending' || typeof m.onReply !== 'function';
    ui.send.textContent = p === 'sending' ? 'Sending…' : 'Send';
    ui.status.replaceChildren();
    if (m.isAsk) { const b = document.createElement('b'); b.className = 'dm-new-label'; b.textContent = 'New from the desk'; ui.status.append(b, ' · '); }
    ui.status.append(syn ? AI : LABEL + (p === 'speaking' || p === 'answering' ? 'writing to you' : stamp(m.at) || 'just now'));
    if (!syn) receiptIn(ui.status, m.receipt, m.noteKey);
  }
  // A staff view only: whether he has read this note, from the server's receipt. { read, at } (at: the first read, or
  // none for a receipt kept before read times were); null or absent: no receipt is known for it, so nothing shows.
  function receiptWords(r) {
    if (typeof r === 'function') { try { r = r(); } catch { r = null; } }
    if (!staff || !r || typeof r !== 'object') return '';
    return seenWords(r);
  }
  function receiptIn(line, r, key) {   // after the line's own words, in its own (label) style
    const words = receiptWords(r);
    if (!words) return;
    const s = document.createElement('span');
    if (key) s.dataset.staffSeen = key;
    s.className = 'dm-receipt'; s.textContent = words;
    line.append(s);
  }

  // Continue only moves the talk on; it never approves, starts or pays for anything (those stay the page's own buttons).
  const ACTS = {
    'Continue': m => goOn(m),
    'Write back': m => write(m),
    'Write to the desk': m => write(m),
    'Got it': m => gotIt(m),
    'Yes': m => m.isAsk ? readNow(m.target) : answer(m, 'Yes'),
    'No': m => answer(m, 'No'),
    'Not now': m => putOff(m.target),
  };
  function replies(m) { return staff || typeof m.onReply === 'function'; }   // a staff view gets the same answers, turned off
  function realQuestion(m, i) {   // beat i asks him something he can answer here
    return replies(m) && i < m.beats.length && (asks(m.beats[i]) || (i === m.beats.length - 1 && m.question));
  }
  function choicesFor(m, i) {   // after beat i: Continue; a real question gets its answers; the end, Got it
    if (m.isIdle) return ['Write to the desk'];
    if (m.isAsk) return ['Yes', 'Not now'];
    if (realQuestion(m, i)) return ['Yes', 'No', 'Write back'];
    return i === m.beats.length - 1 ? ['Got it'] : ['Continue'];   // Ask a question is always up
  }
  function choose(m, labels) {
    ui.choices.replaceChildren(...labels.map((label, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'dm-choice' + (i === 0 && label !== 'Continue' && label !== 'Write to the desk' ? ' dm-first' : '') + (label === 'Continue' || label === 'Got it' || (m.isAsk && label === 'Yes') ? ' dm-go' : '');   // Continue stays quiet
      b.textContent = label;
      b.disabled = staff && REPLIES.has(label) && !m.isAsk;   // a staff view can still open a note (Yes) to see it
      b.addEventListener('click', () => { if (active === m) ACTS[label](m); });
      return b;
    }));
  }
  function reach(m, tapped) {   // this device has been told the whole message
    m.reached = true;
    saveBeat(m);
    markSeen(m.id);
    if (m.intro) markIntro();
    // Read to its end: his own page records the read (it is sent once). Show it all and Got it are his own taps; a note
    // that types itself out to the end counts only while he is on the page (not in another app or tab). Never a staff
    // view, the idle line or the ask; Not now and Hide part way never get here.
    const here = tapped || (document.visibilityState === 'visible' && (typeof document.hasFocus !== 'function' || document.hasFocus()));
    if (here && !staff && !synthetic(m) && typeof m.onRead === 'function') { try { m.onRead(() => endShown(m)); } catch {} }
  }
  // He can still see this note's end: it is the note on show, at its last part or shown in full, on his screen and not
  // covered (an open box over the page), on a page in view. A read the server has not confirmed is sent again only then.
  function endShown(m) {
    if (active !== m || !m.reached || !panel || document.visibilityState !== 'visible') return false;
    const end = m.phase === 'all' ? ui.all.lastElementChild : m.phase === 'choices' && m.beat === m.beats.length - 1 ? ui.words : null;
    if (!end || !end.isConnected) return false;
    const r = end.getBoundingClientRect(), left = Math.max(0, r.left), right = Math.min(window.innerWidth, r.right);
    const top = Math.max(0, r.top), bottom = Math.min(window.innerHeight, r.bottom);
    if (right <= left || bottom <= top) return false;
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return !!hit && end.contains(hit);
  }

  function startBeat(m, warm, wait) {   // a breath of presence, then the beat
    stop();
    m.phase = 'breathing'; m.prompt = ''; m.note = '';
    saveBeat(m);
    hold();
    if (warm && !reducedMotion.matches) said(warm, 'dm-warm'); else ui.words.replaceChildren();
    paint();
    const quick = !!m.instant;   // the idle line, once typed this visit, simply shows after that
    m.instant = false;
    const done = () => beatSaid(m), turn = typing = { done };
    const speak = () => {
      if (active !== m || typing !== turn) return;
      if (reducedMotion.matches || quick) { done(); return; }
      m.phase = 'speaking'; paint();
      type(m.beats[m.beat], done);
    };
    if (reducedMotion.matches || quick) { whenSeen(speak); return; }
    timer = setTimeout(() => whenSeen(speak), wait || (warm ? 1000 : 520));
  }
  function beatSaid(m) {
    stop();
    const text = m.beats[m.beat], last = m.beat === m.beats.length - 1, intro = m.intro && m.beat === 0;
    said(text);
    if (intro) markIntro();
    if (last) reach(m);
    const labels = choicesFor(m, m.beat);
    m.phase = 'choices';
    m.prompt = labels[0] === 'Continue' && !intro && realQuestion(m, m.beat + 1) ? 'Make sense?' : '';   // only right before a real question
    choose(m, labels);
    paint();
    hold();
  }
  function goOn(m) {
    m.continues = (m.continues || 0) + 1;
    const warm = m.continues % 2 === 0 ? WARM[(m.continues / 2 - 1) % WARM.length] : '';   // now and then, never every time
    setPrev(m.beats[m.beat], 'desk');
    if (m.beat < m.beats.length - 1) m.beat++;
    startBeat(m, warm);
  }
  function showAll() {   // the whole message as a calm list, in the same panel
    const m = active;
    if (!m) return;
    stop();
    reach(m, true);
    ui.all.replaceChildren(...m.beats.map(b => { const li = document.createElement('li'); li.textContent = b; return li; }));
    m.phase = 'all'; m.prompt = ''; m.note = '';
    choose(m, choicesFor(m, m.beats.length - 1));
    paint();
    hold();
  }

  function respond(m, words, note, wait) {   // the desk answers him in the same voice, a beat at a time
    const lines = [].concat(words);
    stop();
    m.phase = 'answering'; m.note = note || ''; m.prompt = '';
    paint();
    hold();
    ui.announcement.textContent = lines.join(' ');
    const end = () => {
      stop();
      if (active !== m) return;
      if (!m.reached) {   // he asked mid-way: the desk goes on when he taps Continue (one reply per turn)
        m.phase = 'choices'; m.prompt = '';
        choose(m, ['Continue']);
        paint(); hold();
        return;
      }
      if (wait) {   // he stays: a quiet waiting line he can close any time; no writing area left open
        setPrev(lines[lines.length - 1], 'desk');
        said(WAIT_LINE, 'dm-wait');
        m.phase = 'waiting'; paint();
        return;
      }
      m.phase = 'done'; paint();
      hold();
      timer = setTimeout(() => { if (active === m) finish(); }, reducedMotion.matches ? 4000 : 2600);
    };
    const say = i => {
      if (active !== m) return;
      if (i > 0) setPrev(lines[i - 1], 'desk');
      const done = () => {
        if (active !== m) return;
        said(lines[i]);
        const more = i + 1 < lines.length;
        if (!more && !wait) { end(); return; }
        typing = { done: more ? () => say(i + 1) : end };   // a short pause, then the next beat or the waiting line
        timer = setTimeout(hurry, more ? 900 : 1600);
      };
      if (reducedMotion.matches) done(); else type(lines[i], done);
    };
    say(0);
  }
  function you(m) { return m.name ? ', ' + m.name : ''; }
  function replyBeats(m) {   // after he sends: two calm beats, honest about the pace (Matt 12-11: no need to watch the box)
    return ['Got it' + you(m) + '. Hang tight, let me go find that for you.',
      afterHours(new Date()) ? 'Your answer will be waiting right here first thing in the morning. No need to wait on this page.'
        : 'It takes a few minutes or less. No need to watch this page: come back when you’re ready, and your answer will be waiting right here.'];
  }
  function gotIt(m) {
    if (idleConf) { reach(m, true); finish(); return; }   // always there: back to the quiet line, no extra words
    if (!staff && !synthetic(m) && typeof m.onRead === 'function') { try { m.onRead(() => endShown(m)); } catch {} }   // his tap: he has read it
    setPrev(m.beats[m.beats.length - 1], 'desk'); respond(m, 'Great' + you(m) + '. I’m right here if you need me.');
  }
  function ask(m) {   // Ask a question, any time: the line being said finishes first, then the writing area opens
    if (staff) return;
    if (typing) hurry();
    if (active === m && m.phase !== 'writing') write(m);
  }
  function write(m, quiet) {   // the writing area opens in the panel, under the line it answers (quiet: no keyboard)
    if (staff) return;
    stop();
    m.back = { phase: m.phase, prompt: m.prompt, prev: Array.from(ui.prev.childNodes, n => n.cloneNode(true)) };
    setPrev(m.phase === 'all' ? m.beats[m.beats.length - 1] : m.phase === 'waiting' ? ui.prev.textContent : ui.words.textContent, 'desk');
    m.phase = 'writing'; m.error = '';
    paint();
    ui.box.value = m.draft;
    fitBox();
    if (quiet) return;
    ui.box.focus({ preventScroll: true });
    fitSoon();
  }
  function back(m) {
    if (!m || !m.back) return;
    ui.prev.replaceChildren(...m.back.prev);
    m.phase = m.back.phase; m.prompt = m.back.prompt; m.back = null;
    paint();
    hold();
  }
  async function answer(m, text) {
    if (staff || !m.onReply || m.phase === 'sending') return;
    text = String(text || '').trim();
    if (!text) { ui.box.focus(); return; }
    if (m.phase !== 'writing') { write(m, true); ui.box.value = text; }   // a Yes or No: his word shows like a written reply
    const words = !m.reached && /^(Yes|No)$/.test(text) ? 'Thanks' + you(m) + '. I’ve noted that.' : replyBeats(m);
    const on = m.back && m.back.phase === 'all' ? m.beats.length - 1 : m.beat;   // the beat his answer belongs to
    m.phase = 'sending'; m.error = ''; paint();
    hold();
    const heard = note => {
      m.sent = true; m.draft = ''; m.back = null; sentHere = true;
      if (realQuestion(m, on)) m.answered = on;
      if (active !== m) return;
      ui.box.value = ''; fitBox();
      setPrev(text, 'his');
      respond(m, words, note, true);
    };
    try {
      await m.onReply(text);
      heard('');
    } catch (e) {
      m.error = 'Your reply could not be sent. Try again.';
      m.phase = 'writing';
      if (active === m) { paint(); ui.box.value = m.draft || text; fitBox(); ui.box.focus(); }
    }
  }

  function start(message, fromTop) {
    if (!panel) build();   // the talk adds itself to the page only when it has something to say
    const onPreviousClose = active && active !== message ? dismiss(true) : null;
    stop();
    active = message;
    const syn = synthetic(message);
    if (later === message) later = null;
    if (!syn) { folded = false; panel.setAttribute('data-talking', ''); } else panel.removeAttribute('data-talking');
    const from = syn || fromTop || message.reached ? 0 : Math.max((message.beat || 0) - (message.intro ? 1 : 0), savedBeat(message.id));
    message.intro = false;   // no intro beat any more (Matt 12-11: "It's redundant for everybody"): the desk is always there
    // The AI line is in the label on every note, so a note's own "This is the Desk AI agent." is not said as a beat.
    const words = syn ? message.text : (String(message.text).replace(AI_SENTENCE, '$1').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim() || message.text);
    message.spoken = syn || message.intro ? words : greet(message.name, words);   // the intro has just said his name
    message.beats = syn ? [message.spoken] : beats(message.spoken);   // the idle line and the ask are one beat each
    if (!message.beats.length) message.beats = [message.spoken];
    if (message.intro) message.beats.unshift(INTRO(message.name));
    message.beat = message.intro ? 0 : Math.min(from, message.beats.length - 1);
    Object.assign(message, { reached: false, continues: 0, back: null, note: '', error: '', prompt: '', phase: 'breathing', answered: -1 });
    const full = (message.intro ? message.beats[0] + ' ' : '') + message.spoken;   // screen readers get the whole message at once
    clearTimeout(fullTimer);
    ui.full.textContent = '';
    ui.announcement.textContent = '';
    ui.box.value = message.draft;
    ghosts(ui.sizer, message.beats);
    setPrev(message.beat > 0 ? message.beats[message.beat - 1] : '', 'desk');
    const time = message.at == null ? NaN : new Date(message.at).getTime();
    ui.status.title = Number.isFinite(time) ? new Date(time).toLocaleString() : '';
    paint();
    const fresh = unfold();
    if (focusFree()) panel.focus({ preventScroll: true });
    fullTimer = setTimeout(() => { if (active === message) ui.full.textContent = full; }, fresh && !still() ? GROW : 60);   // said once it is in
    startBeat(message, '', fresh ? ENTRANCE : 0);
    onPreviousClose?.();
  }

  // ---- v3: always there ----
  // Idle: nothing new, the desk says so and offers to take a question. A new note: the ask first (Yes / Not now). Hide (or
  // Not now): one quiet line for this visit, with the way back in; a note he put off stays unread and comes back on Read it.
  function idleMessage(after) {
    const first = false;   // no "it's the desk" intro on the idle line either (Matt 12-11)
    return { id: '__idle__', isIdle: true, text: after ? AFTER : IDLE(idleConf.name, first), at: null, name: idleConf.name,
      onReply: idleConf.onReply, draft: '', sent: false, error: '', beat: 0, question: false, first };
  }
  function showIdle(after) {
    if (!idleConf) return;
    if (folded || later) { quiet(); return; }
    const m = idleMessage(after);
    m.instant = idleSaid && !after;   // typed once a visit; after that it simply shows
    idleSaid = true;
    if (m.first) markIntro();
    start(m);
  }
  function idle({ name, onReply } = {}) {   // the page: "the desk is always here" (pilot pages only)
    if (switchingScope || !storageKey) return;
    const first = typeof name === 'string' && /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{0,23}$/.test(name.trim()) ? name.trim() : '';
    idleConf = { name: first, onReply: typeof onReply === 'function' ? onReply : null };
    if (!panel) build();
    if (active || (isOpen() && !ui.quiet.hidden)) return;   // a note, the ask, the idle line or the quiet line is up already
    if (folded || later) { quiet(); return; }
    showIdle(false);
  }
  function askFor(note) {   // a new note: "we have something for you", and he chooses
    folded = false;
    start({ id: '__ask__', isAsk: true, target: note, text: ASK(note.name), at: note.at, name: note.name, onReply: null,
      draft: '', sent: false, error: '', beat: 0, question: false });
  }
  function readNow(note) { if (!note) return; later = null; folded = false; start(note); }
  function putOff(note) {   // Not now: the note stays unread, one quiet line says it is here when he is ready
    if (!note) return;
    later = note;
    stop(); active = null;
    panel.removeAttribute('data-talking');
    quiet();
    note.onLater?.();
  }
  function hideNow() {   // Hide (and Esc): one quiet line for this visit; a note part way stays unread, resumes on Read it
    if (!idleConf) { closeCard(); return; }   // a page without the always-there talk: the old close
    const m = active;
    folded = true;
    if (!m) { quiet(); return; }
    if (synthetic(m)) {
      if (m.isAsk) later = m.target;
      stop(); active = null; panel.removeAttribute('data-talking');
      quiet();
      if (m.isAsk) m.target.onLater?.();
      return;
    }
    if (m.reached) { finish(); return; }   // heard it all: marked as usual, then the quiet line
    stop(); saveBeat(m); later = m; active = null;
    panel.removeAttribute('data-talking');
    quiet();
    m.onLater?.();
  }
  function quiet() {   // one line: what is waiting, and the way back in
    if (!panel) build();
    stop();
    const go = later ? 'Read it' : sentHere ? 'Open' : 'Write to the desk';
    ui.quietText.textContent = later ? 'New from the desk. It’s here whenever you’re ready.'
      : sentHere ? 'We’re on it. Your answer will be waiting right here.' : 'Nothing new right now.';
    ui.quietGo.textContent = go;
    ui.quietGo.disabled = staff && go === 'Write to the desk';
    panel.classList.add('dm-folded');
    panel.classList.toggle('dm-new', !!later);
    panel.classList.remove('dm-asking', 'dm-idle', 'dm-breathing', 'dm-speaking');
    panel.removeAttribute('data-reached');
    panel.dataset.phase = 'quiet';
    show_(ui.stage, false); show_(ui.replay, false); show_(ui.quiet, true);
    if (!isOpen()) unfold();
  }
  function fromQuiet() {
    if (later) { readNow(later); return; }
    folded = false;
    const writeNow = !sentHere && !staff;
    showIdle(false);
    if (writeNow && active && active.isIdle) { if (typing) hurry(); write(active); }
  }
  function history() {   // the page's earlier notes, oldest first: [{ who, at, text }]
    try {
      const h = typeof historyFn === 'function' ? historyFn() : [];
      return Array.isArray(h) ? h.filter(x => x && typeof x.text === 'string' && x.text.trim()) : [];
    } catch { return []; }
  }
  function when(at) {   // "Thu 6:46 AM" this week, "Dec 2, 6:46 AM" before that
    const t = at == null ? NaN : new Date(at).getTime();
    if (!Number.isFinite(t)) return '';
    if (Date.now() - t < 6 * 86400000) return stamp(at);
    return new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  function renderHistory() {
    ui.history.replaceChildren(...history().slice(-30).map(e => {
      const li = document.createElement('li'), head = document.createElement('span'), who = document.createElement('b');
      head.className = 'dm-history-who'; who.textContent = e.who || 'Desk'; head.append(who);
      const t = when(e.at); if (t) head.append(' · ' + t);
      receiptIn(head, e.read, e.noteKey);   // a staff view: Seen 10:32 AM, or Not seen yet
      const text = document.createElement('span');
      text.className = 'dm-history-text'; text.textContent = String(e.text).replace(AI_SENTENCE, '$1').trim();
      noteElement(text, e.noteKey);
      li.append(head, text);
      const attachment = formAttachmentLink(e.formHref);
      if (attachment) li.append(' ', attachment);
      return li;
    }));
  }
  function toggleHistory() {
    const open = ui.history.hidden;
    if (open) renderHistory();
    show_(ui.history, open);
    ui.earlier.textContent = open ? 'Hide earlier notes' : 'Earlier notes';
  }

  // Keys, when the panel or something in it has his focus: Enter finishes the line being said, then continues; Esc hides.
  // Nothing is trapped: Tab goes on into the page.
  function keys(event) {
    if (event.isComposing || !active) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideNow(); return; }
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest('button, textarea, input, select, a, summary')) return;   // a control answers its own Enter
    if (typing) { event.preventDefault(); hurry(); return; }
    const go = ui.choices.querySelector('.dm-go');
    if ((active.phase === 'choices' || active.phase === 'all') && go && !go.disabled) { event.preventDefault(); go.click(); }
  }

  // His reply: the writing area grows with his words (up to a few lines), and Send stays in view, above the on-screen
  // keyboard too: whether the browser shrinks only the visible part (iOS, Android Chrome) or the whole page, the page
  // scrolls just enough to show the writing area's bottom edge with Send.
  function fitBox() {
    ui.box.style.height = 'auto';
    if (ui.box.scrollHeight) ui.box.style.height = ui.box.scrollHeight + 2 + 'px';
  }
  function fit() {
    if (!isOpen() || ui.reply.hidden || document.activeElement !== ui.box) return;
    ui.actions.scrollIntoView({ block: 'nearest' });
    const v = window.visualViewport, top = v ? v.offsetTop : 0, bottom = v ? v.offsetTop + v.height : window.innerHeight;
    const send = ui.actions.getBoundingClientRect(), box = ui.box.getBoundingClientRect();
    if (send.bottom + 12 > bottom) window.scrollBy(0, send.bottom + 12 - bottom);   // under the keyboard's edge: up
    else if (box.top - 8 < top) window.scrollBy(0, Math.max(box.top - 8 - top, send.bottom + 12 - bottom));   // the field's top first, Send kept in view
  }
  let fitTimer = null;
  function fitSoon() { clearTimeout(fitTimer); fit(); fitTimer = setTimeout(fit, 320); }   // again once the keyboard is up

  function build() {
    const host = document.createElement('div');
    host.innerHTML = `
      <section class="desk-message" role="region" aria-label="The desk" tabindex="-1" hidden>
        <div class="dm-card">
          <div class="dm-head">
            <div class="dm-presence" aria-hidden="true">
              <img class="dm-logo" alt="" width="30" height="18">
              <span class="dm-brand"><b>desk<span>.</span></b><i>Appraisal Partners</i></span>
            </div>
            <div class="dm-corner">
              <button type="button" class="dm-replay" hidden>Replay</button>
              <button type="button" class="dm-close">Hide</button>
            </div>
          </div>
          <div class="dm-quiet" role="status" hidden><span class="dm-quiet-text"></span><button type="button" class="dm-quiet-go"></button></div>
          <div class="dm-stage">
            <div class="dm-top">
              <p class="dm-label dm-status"></p>
            </div>
            <p class="dm-sr dm-full" id="desk-message-full" aria-live="polite"></p>
            <div class="dm-past" aria-hidden="true"><div class="dm-prev"></div></div>
            <div class="dm-body" aria-live="polite" aria-atomic="true"><div class="dm-words" aria-hidden="true"></div><div class="dm-sizer" aria-hidden="true"></div><span class="dm-caret" aria-hidden="true" hidden></span><span class="dm-sr dm-announcement"></span></div>
            <ul class="dm-all" role="list" hidden></ul>
            <ul class="dm-history" role="list" hidden></ul>
            <form class="dm-reply" hidden>
              <label class="dm-sr" for="desk-message-reply">Write to the desk</label>
              <textarea class="dm-box" id="desk-message-reply" rows="2" placeholder="Type here…"></textarea>
              <p class="dm-hint">We answer in a few minutes or less. No need to wait here: your answer will be waiting right here when you come back.</p>
              <div class="dm-actions">
                <button type="submit" class="dm-send">Send</button>
                <button type="button" class="dm-back">Back</button>
              </div>
              <div class="dm-error" role="alert" hidden></div>
            </form>
            <div class="dm-note" role="status" hidden></div>
            <button type="button" class="dm-more" hidden>Add something</button>
            <div class="dm-foot">
              <div class="dm-prompt" hidden></div>
              <div class="dm-choices"></div>
              <div class="dm-progress" aria-hidden="true" hidden><span class="dm-dots"></span><span class="dm-count"></span></div>
              <div class="dm-links">
                <a class="dm-attachment" hidden>Open your form</a>
                <button type="button" class="dm-ask" hidden>Ask a question</button>
                <button type="button" class="dm-skip">Show it all</button>
                <button type="button" class="dm-earlier" hidden>Earlier notes</button>
              </div>
            </div>
            <p class="dm-staff" hidden></p>
          </div>
        </div>
      </section>`;
    panel = host.firstElementChild;
    ui = {};
    for (const name of ['card', 'head', 'corner', 'attachment', 'ask', 'skip', 'replay', 'close', 'presence', 'logo', 'status', 'full', 'past', 'prev', 'body',
                         'words', 'sizer', 'caret', 'announcement', 'all', 'reply', 'box', 'actions', 'send', 'back', 'error', 'note', 'progress',
                         'dots', 'count', 'foot', 'prompt', 'choices', 'more', 'staff', 'stage', 'quiet', 'earlier', 'history']) ui[name] = panel.querySelector('.dm-' + name);

    ui.quietText = panel.querySelector('.dm-quiet-text');
    ui.quietGo = panel.querySelector('.dm-quiet-go');
    ui.logo.src = logo;
    ui.staff.textContent = STAFF_NOTE;
    ui.close.addEventListener('click', hideNow);
    ui.quietGo.addEventListener('click', fromQuiet);
    ui.earlier.addEventListener('click', toggleHistory);
    ui.ask.addEventListener('click', () => { if (active) ask(active); });
    ui.skip.addEventListener('click', showAll);
    ui.replay.addEventListener('click', () => { if (active) start(active, true); });
    ui.body.addEventListener('click', hurry);
    ui.box.addEventListener('input', () => { if (active) active.draft = ui.box.value; fitBox(); fit(); });
    ui.box.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); answer(active, ui.box.value); }
    });
    ui.reply.addEventListener('submit', event => { event.preventDefault(); answer(active, ui.box.value); });
    // Send answers its own tap, click or key, never through the form's submit. On phones a tap on Send lands before the
    // field loses focus (no keyboard drop, no layout jump, no missed tap).
    const sendNow = () => { if (!ui.send.disabled && active) answer(active, ui.box.value); };
    let tap = null;
    ui.send.addEventListener('touchstart', event => { const t = event.changedTouches[0]; tap = { x: t.clientX, y: t.clientY }; }, { passive: true });
    ui.send.addEventListener('touchend', event => {
      const t = event.changedTouches[0], start = tap; tap = null;
      if (!start || Math.abs(t.clientX - start.x) > 12 || Math.abs(t.clientY - start.y) > 12) return;   // a scroll, not a tap
      event.preventDefault();   // keeps the field focused and stops the delayed click
      sendNow();
    });
    ui.send.addEventListener('mousedown', event => event.preventDefault());
    ui.send.addEventListener('click', event => { event.preventDefault(); sendNow(); });
    // Send in view: when the keyboard comes up or goes, or the window changes size (never on his own scrolling)
    if (window.visualViewport) window.visualViewport.addEventListener('resize', fitSoon);
    window.addEventListener('resize', fitSoon);
    ui.box.addEventListener('focus', fitSoon);
    ui.back.addEventListener('click', () => back(active));
    ui.more.addEventListener('click', () => { if (active) write(active); });
    panel.addEventListener('keydown', keys);
    reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) { hurry(); if (motion) motion.finish(); } });
    if (typeof ResizeObserver === 'function') new ResizeObserver(follow).observe(ui.card);
    put();
  }

  // the record, the logo, the view (staff: true for a staff view) and where the panel goes (place(panel) puts it in the
  // page: under the header, at the top of the page's column); the talk itself is built on first show
  function mount({ logoSrc = defaultLogo, storageKey: key, staff: staffView = false, place: where = null, history: hist = null }) {
    if (typeof key !== 'string' || !key) throw new TypeError('DeskMessage needs a storageKey.');
    if (switchingScope) return;
    logo = String(logoSrc).replace(/-light(\.\w+)$/, '$1');   // the small logo sits on the page now: the dark mark
    if (typeof hist === 'function') historyFn = hist;
    if (typeof where === 'function') place = where;
    if (ui) ui.logo.src = logo;
    if (storageKey !== key || staff !== !!staffView) {
      switchingScope = true;   // an outgoing close callback may try to show its next queued message
      try { closeCard(); }
      finally { messages.clear(); storageKey = key; staff = !!staffView; switchingScope = false; }
    }
  }

  // legacy: [{ storageKey, id }], the keys an older copy of the talk marked this message under.
  // ask: a new note on an always-there page first asks "Read it now?"; onLater: he put it off (Not now,
  // or Hide part way): it stays unread.
  // onRead(shown): he has read it to its end (his own page posts the read; shown() says whether he can still see its end);
  // receipt: a staff view's { read, at } for it, or a function that returns the latest.
  function show({ id, text, getFormHref, at, onReply, onClose, onLater, onRead, receipt, noteKey, name, question, force = false, legacy, ask = false }) {
    if (switchingScope) return;
    if (!storageKey) throw new Error('Mount DeskMessage before showing a message.');
    if (id == null || id === '' || typeof text !== 'string') return;
    id = String(id);
    let message = messages.get(id);
    if (!force && message && (message === active || (active && active.isAsk && active.target === message))) return;
    if (!message) { message = { id, draft: '', sent: false, error: '', beat: 0 }; messages.set(id, message); }
    const first = typeof name === 'string' && /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{0,23}$/.test(name.trim()) ? name.trim() : '';
    Object.assign(message, { text, getFormHref, at, noteKey, onReply, onClose, onLater: typeof onLater === 'function' ? onLater : null, name: first, question: !!question,
      onRead: typeof onRead === 'function' ? onRead : null, receipt: receipt || null });
    if (!force && isSeen(id, legacy)) return;   // recorded even when suppressed, so the page can replay it
    if (ask && !force) {
      if (!panel) build();
      if (active && !synthetic(active)) return;   // a note is being read: the new one waits its turn
      if (active && active.isIdle && (active.phase === 'waiting' || active.sent)) { sentHere = false; start(message); return; }   // he is waiting on it: no ask
      if (!active && sentHere && folded) { sentHere = false; folded = false; start(message); return; }   // he wrote, hid the talk, and the answer came
      askFor(message);
      return;
    }
    start(message);
  }

  function replay(id) {   // reopens where he left off; from the top once he has heard it all
    if (switchingScope) return;
    const message = messages.get(String(id));
    if (message) start(message);
  }

  function isTalking() { return !!active && !synthetic(active); }   // a note is being read (not the idle line, ask or quiet line)

  // ---- Read receipts: his own page tells the server which notes he has read to its end ----
  // Made only for his own view (never a staff view, a tagged link or a shared view). take(server) after every full read
  // of the page: { offered: Set, seen: Set } from the server (the keys it keeps receipts for, and the ones he has read),
  // or null: this server keeps no receipts, so nothing is ever sent. read(key, shown): he has read that note to its end,
  // and shown() says whether he can still see its end. The keys go out together through send(keys) (the page posts them,
  // then reads the page again and hands the result to take). A busy or unconfirmed post is no proof the read was kept, and
  // a read is sent again only while he can still see that note's end (the server's rule): a key still unconfirmed is
  // tried again 15 s later, at most three times a visit, and goes only if its end is on his screen then (or when it is
  // next). A note he has closed or moved away from never sends a late read; nothing is kept on the device for a later visit.
  const READS_TRIES = 3, READS_WAIT = 20000;
  function receipts({ send, keepFirst = false }) {
    const tries = new Map(), here = new Map();   // here: this visit's reads, key -> shown()
    const held = new Set();   // read while a post or retry was out: it goes later only if he can still see its end
    let server = null, busy = false, timer = null;
    const open = k => !!server && server.offered.has(k) && !server.seen.has(k);
    const waiting = k => open(k) && (tries.get(k) || 0) < READS_TRIES;
    const shown = k => { try { const f = here.get(k); return typeof f === 'function' && !!f(); } catch { return false; } };
    // the first time as soon as he has read it; a read that had to wait (held), and every retry, only while its end is on his screen
    function due() { return Array.from(here.keys()).filter(k => waiting(k) && ((!tries.has(k) && (keepFirst || !held.has(k))) || shown(k))).slice(0, 128); }
    function flush() {
      if (busy || timer || !server) return;
      const keys = due();
      if (!keys.length) return;
      busy = true;
      keys.forEach(k => tries.set(k, (tries.get(k) || 0) + 1));
      let wait = null;   // a post or read that never answers frees the next try
      Promise.race([Promise.resolve().then(() => send(keys)), new Promise((_, no) => { wait = setTimeout(no, READS_WAIT); })]).catch(() => {}).then(() => {
        clearTimeout(wait);
        busy = false;
        const left = Array.from(here.keys()).filter(waiting);
        if (left.some(k => !tries.has(k))) flush();   // read while that one was out: it goes now
        else if (left.length) timer = setTimeout(() => { timer = null; flush(); }, 15000);   // unconfirmed: again, if he still sees it
      });
    }
    function take(state) {
      server = state && state.offered instanceof Set && state.seen instanceof Set ? state : null;
      if (!server) return;
      here.forEach((f, k) => { if (!open(k)) here.delete(k); });   // confirmed, or no longer his to read: off the list
      flush();
    }
    function read(key, seen) {
      if (!key || !open(key)) return;
      here.set(key, typeof seen === 'function' ? seen : null);   // the latest way to tell whether he still sees it
      if (busy || timer) held.add(key); else held.delete(key);   // a post is out: this one waits, and must still be in view when it goes
      flush();
    }
    return { take, read };
  }

  // Only renderers that know which published note they drew attach a key.
  const sourceNotes = new WeakMap();
  function noteElement(node, key, source) {
    if (source) sourceNotes.set(node, source.trim().replace(/\s+/g,' '));
    else sourceNotes.delete(node);
    if (key) { if (node.dataset.noteKey !== key) node.dataset.noteKey = key; }
    else if (node.hasAttribute('data-note-key')) node.removeAttribute('data-note-key');
    return node;
  }

  function seenWords(receipt) {
    if (!receipt) return '';
    if (!receipt.read) return 'Not read yet';
    const at = Date.parse(receipt.at);
    return Number.isFinite(at) ? 'Read ' + new Date(at).toLocaleString('en-US', { ...(new Date(at).toDateString() === new Date().toDateString() ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' }) : 'Read';
  }

  function refreshSeen(exact) {
    document.querySelectorAll('[data-staff-seen]').forEach(label => {
      const key = label.dataset.staffSeen;
      const words = exact && (exact.offered.has(key) || exact.seen.has(key))
        ? seenWords({read: exact.seen.has(key), at: exact.at[key]}) : '';
      const value = words;
      if (value !== label.textContent) label.textContent = value;
    });
  }

  function screenReceipts({own, send}) {
    const queue = receipts({send, keepFirst: true});
    const targets = new Map(), earned = new Set();
    const selector = '[data-note-key]';
    let exact = null, observer = null, frame = 0;
    function offered(key) { return !!exact && exact.offered.has(key) && !exact.seen.has(key); }
    function visible(node, measure) {
      if (!node.isConnected || document.visibilityState !== 'visible' || !own() ||
          node.closest('[inert],[hidden],details:not([open]) > :not(summary)')) return false;
      const modal = document.querySelector('dialog[open]');
      if (modal && !modal.contains(node)) return false;
      if (ui && node === ui.stage) return talkVisible(measure);
      const source = sourceNotes.get(node), tree = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let full = 0, shown = 0, offset = 0;
      for (let leaf = tree.nextNode(); leaf; leaf = tree.nextNode()) {
        const words = leaf.data.trim().replace(/\s+/g,' ');
        if (!words || leaf.parentElement.closest('.received,[data-staff-seen]')) continue;
        if (source) {
          const at = source.indexOf(words, offset);
          if (at < 0) continue;  // renderer-added headings do not belong to the note
          if (/[^\s•*-]/.test(source.slice(offset, at))) return false;
          offset = at + words.length;
        }
        const ink = measure(leaf);
        if (!ink.full) return false;  // hidden text with unknown area
        full += ink.full;
        shown += ink.visible;
      }
      return full > 0 && shown >= full / 2 && (!source || !/[^\s•*-]/.test(source.slice(offset)));
    }
    function intersections(entries) {
      for (const entry of entries) {
        const slot = targets.get(entry.target);
        if (!slot) continue;
        slot.inside = entry.isIntersecting;
        if (!slot.inside) slot.since = null;
      }
    }
    function schedule() {
      if (!frame && document.visibilityState === 'visible') frame = requestAnimationFrame(sample);
    }
    function sample() {
      frame = 0;
      intersections(observer.takeRecords());
      const measure = screenSample(), now = performance.now();
      let belowThreshold = false;
      for (const [node,slot] of targets) {
        if (!slot.inside || earned.has(slot.key)) continue;
        if (node.dataset.noteKey !== slot.key || !offered(slot.key) || !visible(node, measure)) {
          slot.since = null;
          belowThreshold = true;
          continue;
        }
        if (slot.since === null) slot.since = now;
        if (now - slot.since < 2000) { schedule(); continue; }
        earned.add(slot.key);
        queue.read(slot.key, () => [...targets].some(([n,s]) => s.key === slot.key && s.inside && visible(n,screenSample())));
      }
      // A CSS transition can reveal more text without a DOM or intersection change.
      if (belowThreshold && !frame && document.getAnimations &&
          document.getAnimations().some(a => a.playState === 'running')) schedule();
    }
    function forget(node) {
      observer.unobserve(node);
      targets.delete(node);
    }
    function watch(node, carry) {
      const key = node.dataset.noteKey, old = targets.get(node);
      if (old && old.key === key && offered(key) && node.isConnected) return;
      if (old) forget(node);
      if (!node.isConnected || !offered(key) || !own()) return;
      targets.set(node, {key, inside: false, since: carry && carry.has(key) ? carry.get(key) : null});
      observer.observe(node);
    }
    function scan(root, carry) {
      if (root.nodeType !== 1) return;
      if (root.matches(selector)) watch(root, carry);
      root.querySelectorAll(selector).forEach(n => watch(n, carry));
    }
    function take(state) {
      exact = state;
      if (state) for (const key of earned) if (!state.seen.has(key) && !state.offered.has(key)) earned.delete(key);
      queue.take(state);
      if (!observer && state && own() && typeof IntersectionObserver === 'function') {
        observer = new IntersectionObserver(entries => { intersections(entries); schedule(); });
        new MutationObserver(changes => {
          // Consume queued exits before a synchronous redraw detaches its old nodes.
          intersections(observer.takeRecords());
          const carry = new Map();
          for (const [n,s] of targets) if (!n.isConnected) {
            if (s.since !== null && s.inside) carry.set(s.key,s.since);
            forget(n);
          }
          for (const change of changes) {
            if (change.type === 'childList') change.addedNodes.forEach(n => scan(n,carry));
            else if (change.attributeName === 'data-note-key') watch(change.target);
          }
          // A cover can appear after this frame's animation callback and leave before
          // the next one. Invalidate active intervals as soon as its layout is observable.
          const measure = screenSample();
          for (const [node,slot] of targets) {
            if (slot.since !== null && !earned.has(slot.key) && !visible(node,measure)) slot.since = null;
          }
          schedule();
        }).observe(document.documentElement, {subtree: true, childList: true, characterData: true, attributes: true});
        function restart() {
          cancelAnimationFrame(frame); frame = 0;
          for (const node of targets.keys()) forget(node);
          if (document.visibilityState === 'visible') scan(document.documentElement);
        }
        for (const event of ['scroll','resize','transitionrun','transitionend','animationstart','animationend','load','toggle']) {
          window.addEventListener(event, schedule, {capture:true, passive:true});
        }
        if (window.visualViewport) {
          visualViewport.addEventListener('scroll', schedule);
          visualViewport.addEventListener('resize', schedule);
        }
        if (document.fonts) document.fonts.addEventListener('loadingdone', schedule);
        window.addEventListener('storage', e => { if (e.key === null || e.key === 'aap-desk-device') restart(); });
        document.addEventListener('visibilitychange', restart);
        window.addEventListener('pagehide', () => { for (const node of targets.keys()) forget(node); });
        window.addEventListener('pageshow', restart);
      }
      if (!observer) return;
      for (const [node, slot] of targets) if (!offered(slot.key) || !own()) forget(node);
      if (state && own()) scan(document.documentElement);
    }
    return {take};
  }

  window.DeskMessage = { refreshAttachments, formAttachmentCode, formAttachmentLink, noteElement, seenWords, refreshSeen, screenReceipts, mount, show, idle, replay, isSeen, isOpen, isTalking, canonicalId, readKey, receipts };
})();
