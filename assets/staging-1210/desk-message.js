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
  // API: mount, show, replay, isSeen, isOpen, canonicalId.
  // A staff view (mount with staff: true) sees the same talk, but nothing is written to the device, so it plays again on
  // every visit, and every way of replying is turned off.
  const defaultLogo = '/assets/aap-mark-light.svg';
  const LABEL = 'The desk · AI agent · ';
  const STAFF_NOTE = 'Staff view: replies are off';
  const REPLIES = new Set(['Yes', 'No', 'Write back']);   // the answers that reply to the desk
  // The first talk on a device opens with one beat that says who is talking; once it has been said there, never again.
  const INTRO = name => 'Hi' + (name ? ' ' + name : '') + ', it’s the desk. We’ll leave you notes right here from now on.';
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
    const at = m.beat - (m.intro ? 1 : 0);
    if (staff) { if (m.reached || at <= 0) memoryBeats.delete(beatKey(m.id)); else memoryBeats.set(beatKey(m.id), at); return; }
    try { if (m.reached || at <= 0) localStorage.removeItem(beatKey(m.id)); else localStorage.setItem(beatKey(m.id), String(at)); } catch {}
  }
  function dismiss(switching) {
    if (!active) return;
    const message = active;
    stop();
    markSeen(message.id);
    active = null;
    if (!switching) fold();   // another message takes its place: the panel stays
    return message.onClose;
  }
  function closeCard() { dismiss()?.(); }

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
    const p = m.phase, last = m.beats.length - 1;
    if (p === 'all') return realQuestion(m, last) && !answered(m, last);
    if (p === 'writing' || p === 'sending') {
      const at = m.back && m.back.phase === 'all' ? last : m.beat;
      return realQuestion(m, at) && !answered(m, at);
    }
    return (p === 'breathing' || p === 'speaking' || p === 'choices') && realQuestion(m, m.beat) && !answered(m, m.beat);
  }
  function paint() {
    const m = active, p = m.phase, total = m.beats.length;
    const writing = p === 'writing' || p === 'sending', talking = p === 'breathing' || p === 'speaking' || p === 'answering';
    const reading = p === 'breathing' || p === 'speaking' || p === 'choices';   // the desk's own message is on show
    panel.dataset.phase = p;
    panel.toggleAttribute('data-reached', !!m.reached);   // the whole message has been said or shown
    panel.classList.toggle('dm-breathing', p === 'breathing' || p === 'waiting');
    panel.classList.toggle('dm-speaking', p === 'speaking' || p === 'answering');
    panel.classList.toggle('dm-asking', asking(m));   // a quiet ring, and the page below dims a little; an update dims nothing
    show_(ui.ask, (reading || p === 'all') && replies(m));   // Ask a question and Show it all stay up
    ui.ask.disabled = staff;
    show_(ui.staff, staff);
    show_(ui.skip, reading);
    show_(ui.replay, !talking && p !== 'sending' && (m.beat > 0 || m.reached));
    show_(ui.past, p !== 'all');
    show_(ui.body, p !== 'all' && !writing);
    show_(ui.all, p === 'all');
    show_(ui.reply, writing);
    const counting = total > 2 && reading;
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
    ui.status.textContent = LABEL + (p === 'speaking' || p === 'answering' ? 'writing to you' : stamp(m.at) || 'just now');
  }

  // Continue only moves the talk on; it never approves, starts or pays for anything (those stay the page's own buttons).
  const ACTS = {
    'Continue': m => goOn(m),
    'Write back': m => write(m),
    'Got it': m => gotIt(m),
    'Yes': m => answer(m, 'Yes'),
    'No': m => answer(m, 'No'),
  };
  function replies(m) { return staff || typeof m.onReply === 'function'; }   // a staff view gets the same answers, turned off
  function realQuestion(m, i) {   // beat i asks him something he can answer here
    return replies(m) && i < m.beats.length && (asks(m.beats[i]) || (i === m.beats.length - 1 && m.question));
  }
  function choicesFor(m, i) {   // after beat i: Continue; a real question gets its answers; the end, Got it
    if (realQuestion(m, i)) return ['Yes', 'No', 'Write back'];
    return i === m.beats.length - 1 ? ['Got it'] : ['Continue'];   // Ask a question is always up
  }
  function choose(m, labels) {
    ui.choices.replaceChildren(...labels.map((label, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'dm-choice' + (i === 0 && label !== 'Continue' ? ' dm-first' : '') + (label === 'Continue' || label === 'Got it' ? ' dm-go' : '');   // Continue stays quiet
      b.textContent = label;
      b.disabled = staff && REPLIES.has(label);
      b.addEventListener('click', () => { if (active === m) ACTS[label](m); });
      return b;
    }));
  }
  function reach(m) {   // this device has been told the whole message
    m.reached = true;
    saveBeat(m);
    markSeen(m.id);
    if (m.intro) markIntro();
  }

  function startBeat(m, warm, wait) {   // a breath of presence, then the beat
    stop();
    m.phase = 'breathing'; m.prompt = ''; m.note = '';
    saveBeat(m);
    hold();
    if (warm && !reducedMotion.matches) said(warm, 'dm-warm'); else ui.words.replaceChildren();
    paint();
    const done = () => beatSaid(m), turn = typing = { done };
    const speak = () => {
      if (active !== m || typing !== turn) return;
      if (reducedMotion.matches) { done(); return; }
      m.phase = 'speaking'; paint();
      type(m.beats[m.beat], done);
    };
    if (reducedMotion.matches) { whenSeen(speak); return; }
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
    reach(m);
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
      timer = setTimeout(() => { if (active === m) closeCard(); }, reducedMotion.matches ? 4000 : 2600);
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
  function replyBeats(m) {   // after he sends: two calm beats, honest about the pace
    return ['Thanks' + you(m) + '. Let me look into that.',
      (afterHours(new Date()) ? 'I’ll have your answer right here first thing in the morning.' : 'I’ll have your answer right here in a few minutes.') +
      ' No need to wait. I’ll send you a quick note when it’s ready.'];
  }
  function gotIt(m) { setPrev(m.beats[m.beats.length - 1], 'desk'); respond(m, 'Great' + you(m) + '. I’m right here if you need me.'); }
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
      m.sent = true; m.draft = ''; m.back = null;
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
      if (/Preview only/.test(String(e && e.message || e))) { heard('Preview: nothing was sent.'); return; }   // a preview page: nothing is sent, the talk still shows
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
    const from = fromTop || message.reached ? 0 : Math.max((message.beat || 0) - (message.intro ? 1 : 0), savedBeat(message.id));
    message.intro = !from && !marked(introKey());   // the first talk on this device opens with the intro
    message.spoken = message.intro ? message.text : greet(message.name, message.text);   // the intro has just said his name
    message.beats = beats(message.spoken);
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

  // Keys, when the panel or something in it has his focus: Enter finishes the line being said, then continues; Esc closes.
  // Nothing is trapped: Tab goes on into the page.
  function keys(event) {
    if (event.isComposing || !active) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeCard(); return; }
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
      <section class="desk-message" role="region" aria-label="Message from the desk" tabindex="-1" hidden>
        <div class="dm-card">
          <div class="dm-head">
            <div class="dm-presence" aria-hidden="true">
              <img class="dm-logo" alt="" width="44" height="26">
              <span class="dm-brand"><b>desk<span>.</span></b><i>Appraisal Partners</i></span>
            </div>
            <div class="dm-corner">
              <button type="button" class="dm-replay" hidden>Replay</button>
              <button type="button" class="dm-close" aria-label="Close">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  stroke-width="2.5" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>
              </button>
            </div>
          </div>
          <div class="dm-stage">
            <div class="dm-top">
              <p class="dm-label dm-status"></p>
              <div class="dm-progress" aria-hidden="true" hidden><span class="dm-dots"></span><span class="dm-count"></span></div>
            </div>
            <p class="dm-sr dm-full" id="desk-message-full" aria-live="polite"></p>
            <div class="dm-past" aria-hidden="true"><div class="dm-prev"></div></div>
            <div class="dm-body" aria-live="polite" aria-atomic="true"><div class="dm-words" aria-hidden="true"></div><div class="dm-sizer" aria-hidden="true"></div><span class="dm-caret" aria-hidden="true" hidden></span><span class="dm-sr dm-announcement"></span></div>
            <ul class="dm-all" role="list" hidden></ul>
            <form class="dm-reply" hidden>
              <label class="dm-sr" for="desk-message-reply">Write back to the desk</label>
              <textarea class="dm-box" id="desk-message-reply" rows="2" placeholder="Type your reply…"></textarea>
              <p class="dm-hint">We usually answer in a few minutes. You can close this; your answer will be right here.</p>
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
              <div class="dm-links">
                <button type="button" class="dm-ask" hidden>Ask a question</button>
                <button type="button" class="dm-skip">Show it all</button>
              </div>
            </div>
            <p class="dm-staff" hidden></p>
          </div>
        </div>
      </section>`;
    panel = host.firstElementChild;
    ui = {};
    for (const name of ['card', 'head', 'corner', 'ask', 'skip', 'replay', 'close', 'presence', 'logo', 'status', 'full', 'past', 'prev', 'body',
                         'words', 'sizer', 'caret', 'announcement', 'all', 'reply', 'box', 'actions', 'send', 'back', 'error', 'note', 'progress',
                         'dots', 'count', 'foot', 'prompt', 'choices', 'more', 'staff']) ui[name] = panel.querySelector('.dm-' + name);
    ui.logo.src = logo;
    ui.staff.textContent = STAFF_NOTE;
    ui.close.addEventListener('click', closeCard);
    ui.ask.addEventListener('click', () => { if (active) ask(active); });
    ui.skip.addEventListener('click', showAll);
    ui.replay.addEventListener('click', () => { if (active) start(active, true); });
    ui.body.addEventListener('click', hurry);
    ui.box.addEventListener('input', () => { if (active) active.draft = ui.box.value; fitBox(); fit(); });
    ui.box.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); answer(active, ui.box.value); }
    });
    ui.reply.addEventListener('submit', event => { event.preventDefault(); answer(active, ui.box.value); });
    // Send answers its own tap, click or key, never through the form's submit (a preview page stops every submit). On
    // phones a tap on Send lands before the field loses focus (no keyboard drop, no layout jump, no missed tap).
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
  function mount({ logoSrc = defaultLogo, storageKey: key, staff: staffView = false, place: where = null }) {
    if (typeof key !== 'string' || !key) throw new TypeError('DeskMessage needs a storageKey.');
    if (switchingScope) return;
    logo = logoSrc;
    if (typeof where === 'function') place = where;
    if (ui) ui.logo.src = logo;
    if (storageKey !== key || staff !== !!staffView) {
      switchingScope = true;   // an outgoing close callback may try to show its next queued message
      try { closeCard(); }
      finally { messages.clear(); storageKey = key; staff = !!staffView; switchingScope = false; }
    }
  }

  // legacy: [{ storageKey, id }], the keys an older copy of the talk marked this message under.
  function show({ id, text, at, onReply, onClose, name, question, force = false, legacy }) {
    if (switchingScope) return;
    if (!storageKey) throw new Error('Mount DeskMessage before showing a message.');
    if (id == null || id === '' || typeof text !== 'string') return;
    id = String(id);
    let message = messages.get(id);
    if (!force && message && message === active) return;
    if (!message) { message = { id, draft: '', sent: false, error: '', beat: 0 }; messages.set(id, message); }
    const first = typeof name === 'string' && /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’-]{0,23}$/.test(name.trim()) ? name.trim() : '';
    Object.assign(message, { text, at, onReply, onClose, name: first, question: !!question });
    if (!force && isSeen(id, legacy)) return;   // recorded even when suppressed, so the page can replay it
    start(message);
  }

  function replay(id) {   // reopens where he left off; from the top once he has heard it all
    if (switchingScope) return;
    const message = messages.get(String(id));
    if (message) start(message);
  }

  window.DeskMessage = { mount, show, replay, isSeen, isOpen, canonicalId };
})();
