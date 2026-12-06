(function () {
  'use strict';
  let current = null;
  let sequence = 0;
  // Use the service names for the board’s offered IDs; prices show only on the form and in email.
  const RUSH = /\b(rush|next[ -]?day|same[ -]?day|expedit\w*)\b/i;   // a rush or next-day option is never offered
  const NAMES = Object.freeze({
    'self-service': 'Build from scratch',
    'self-service-conversion': 'Convert 2.6 to 3.6',
    'partial': 'Build from scratch',
    'partial-we-set': 'We set comp order and weights',
    'partial-conversion': 'Convert 2.6 to 3.6',
    'full': 'We set comp order and weights',
    'rent-schedule': 'Rent schedule'
  });
  const OTHER = 'Other service';
  const plain = item => !!item && !RUSH.test(String(item.id || '') + ' ' + String(item.label || ''));
  const named = item => {
    const id = String(item.id || '');
    const known = Object.prototype.hasOwnProperty.call(NAMES, id);
    if (!known) { try { console.warn('New order: no name for service ID', JSON.stringify(id.slice(0, 60))); } catch (e) {} }
    return Object.assign({}, item, {label: known ? NAMES[id] : OTHER});
  };
  // Turn times, shown under the button.
  const TURN_TIMES = [
    ['Self-service:', ' within 24 hours, usually less than 8.'],
    ['Reviewed:', ' 1 to 2 working days for most orders.'],
    ['Need it sooner?', ' Contact Tim or Matt directly. We don\'t offer rush as a service, because we want to keep prices as low as possible for you, and turn times are already very fast.']
  ];
  // The desk's file rule, as the server applies it: the last part of the name with control characters out and spaces
  // tidied, a base name and one of these extensions, 1 byte to 500 MB.
  const KINDS = /^(zap|ztl|zip|pdf|jpe?g|png|heic|xml|csv|xlsx|docx|txt|eml)$/;
  const MAX_BYTES = 500 * 1024 * 1024;
  const MAX_FILES = 30;   // the server takes up to 30 files with one order
  const WAIT_MS = 10000;
  const lastPart = name => String(name || '').split(/[\\/]/).pop();
  const tidy = name => lastPart(String(name || '').slice(0, 300)).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  const parts = name => /^(.*?)\.([A-Za-z0-9]{1,5})$/.exec(tidy(name));
  const kindOk = name => { const m = parts(name); return !!m && !!m[1].trim() && KINDS.test(m[2].toLowerCase()); };
  const filedAs = name => { const m = parts(name); return m ? m[1].trim().slice(0, 140) + '.' + m[2].toLowerCase() : tidy(name); };   // the name the desk files it under
  const skipped = name => /^(\.ds_store|thumbs\.db|desktop\.ini|\._.*)$/i.test(lastPart(name));   // system files, skipped without a note
  const kindText = name => '“' + lastPart(name) + '” is a kind we can\'t take. Send ZAP, ZTL, ZIP, PDF, photos (JPG, PNG, HEIC), XML, CSV, Excel (.xlsx), Word (.docx), text or email files.';
  const sizeText = name => '“' + lastPart(name) + '” is over 500 MB. Choose a smaller file.';
  const emptyText = name => '“' + lastPart(name) + '” is empty. Choose the full file.';
  const folderText = name => '“' + lastPart(name) + '” is a folder. Choose the files inside it.';
  const readText = name => 'Couldn\'t read “' + lastPart(name) + '”. Choose it again from your device.';
  const TOO_MANY = 'You can send up to 30 files with one order. Add the rest to the order after it\'s created.';
  const within = (promise, fallback) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(fallback), WAIT_MS))]);
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = 'aap-new-' + cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function mount(root, ctx) {
    if (!root || root.nodeType !== 1) throw new TypeError('A new order root is required.');
    unmount();
    const id = 'aap-new-' + (++sequence) + '-';
    const offered = (Array.isArray(ctx.lanes) ? ctx.lanes : []).filter(plain).map(named);
    // Both reviewed builds offered: "You set" / "We set comp order and weights". Only one: it is "Build from scratch".
    const weSet = item => item.id === 'partial-we-set' || item.id === 'full';
    const splitBuild = offered.some(item => item.id === 'partial') && offered.some(weSet);
    const lanes = offered.map(item => splitBuild && item.id === 'partial' ? Object.assign({}, item, {label: 'You set comp order and weights'})
      : !splitBuild && weSet(item) ? Object.assign({}, item, {label: 'Build from scratch'}) : item);
    const addons = (Array.isArray(ctx.addons) ? ctx.addons : []).filter(plain).map(named);
    let alive = true, busy = false, done = false, created = null, reading = 0;
    const properties = (Array.isArray(ctx.property_types) ? ctx.property_types : []).filter(item => item && item.id && item.label).filter(plain);
    let property = '';
    let selected = lanes[0] || null;
    const chosen = new Set();
    const files = [];
    const completed = new Set();
    const again = [];
    const draft = ctx.draft && typeof ctx.draft === 'object' ? ctx.draft : null;
    const wrapper = node('div', 'root');
    const style = node('style');
    style.textContent = `
.aap-new-root { box-sizing:border-box; max-width:720px; margin:0 auto; padding:24px 24px 96px; color:#1c1c1c; background:#fff; font:400 18px/1.5 var(--font,"Segoe UI",system-ui,sans-serif); overflow-wrap:anywhere; }
.aap-new-root * { box-sizing:border-box; }
.aap-new-root [hidden] { display:none !important; }
.aap-new-root p { margin:0; }
.aap-new-title { font:700 30px/1.2 var(--display,"Segoe UI",system-ui,sans-serif); color:#0d2a46; margin:0 0 8px; }
.aap-new-link { color:#005ea8; display:inline-flex; align-items:center; min-height:48px; min-width:48px; }
.aap-new-back { margin-bottom:8px; font-size:16px; font-weight:600; text-decoration:none; }
.aap-new-intro { margin-bottom:24px !important; }
.aap-new-sheet { border:1px solid #e3e3e3; border-radius:4px; padding:20px; display:grid; gap:16px; min-width:0; }
.aap-new-drop { border:2px dashed #aaa; border-radius:4px; padding:24px; text-align:center; color:#444; display:grid; gap:12px; justify-items:center; }
.aap-new-drop.aap-new-drag { border-color:#005ea8; background:#eaf3fb; }
.aap-new-drop-title { font:700 22px/1.3 var(--display,"Segoe UI",system-ui,sans-serif); color:#0d2a46; }
.aap-new-drop-help { font-size:16px; color:#444; }
.aap-new-chips { display:flex; flex-wrap:wrap; justify-content:center; gap:8px; }
.aap-new-chip { display:inline-block; padding:4px 12px; border-radius:999px; background:#eef3f9; color:#1f3b57; font-size:15px; line-height:1.4; }
.aap-new-button { font-family:inherit; font-size:18px; font-weight:600; line-height:1.5; min-height:48px; min-width:48px; border:1px solid #005ea8; border-radius:4px; padding:9px 20px; background:#005ea8; color:#fff; white-space:normal; cursor:pointer; }
.aap-new-button:hover { background:#004f8f; }
.aap-new-button:disabled { opacity:.65; cursor:default; }
.aap-new-secondary { background:#fff; color:#005ea8; }
.aap-new-secondary:hover { background:#eaf3fb; }
.aap-new-root :focus-visible { outline:3px solid #005ea8; outline-offset:3px; }
.aap-new-picker { display:none; }
.aap-new-fieldset { min-width:0; border:0; margin:0; padding:0; display:grid; gap:8px; }
.aap-new-fieldset .aap-new-fieldset { display:block; }
.aap-new-fieldset .aap-new-fieldset > .aap-new-option + .aap-new-option { margin-top:8px; }
.aap-new-legend { width:100%; padding:0; margin-bottom:8px; font-size:18px; font-weight:700; color:#0d2a46; white-space:nowrap; }
.aap-new-option { display:flex; align-items:center; gap:12px; padding:8px; min-height:48px; cursor:pointer; border-radius:4px; }
.aap-new-option:has(input:checked) { background:#f0f6fb; }
.aap-new-choice { width:24px; height:24px; flex:none; margin:0; accent-color:#005ea8; }
.aap-new-family-note { font-size:15px; color:#444; }
.aap-new-option-copy { flex:1; min-width:0; }
.aap-new-field { display:grid; gap:4px; font-weight:600; }
.aap-new-input { font-family:inherit; font-size:18px; font-weight:400; line-height:1.5; min-height:48px; width:100%; min-width:0; padding:12px 16px; border:1px solid #aaa; border-radius:4px; color:#1c1c1c; background:#fff; }
.aap-new-input:is(textarea) { resize:vertical; }
.aap-new-actions { display:flex; flex-wrap:wrap; gap:8px; }
.aap-new-error { color:#a72a2a; }
.aap-new-receipt { padding:16px; border:1px solid #cfe6c7; border-radius:4px; background:#ecf6e8; color:#236b1f; font-weight:600; }
.aap-new-files { margin:0; padding:0; list-style:none; display:grid; gap:8px; }
.aap-new-file { display:flex; align-items:center; flex-wrap:wrap; gap:8px; border-bottom:1px solid #e3e3e3; padding:8px 0; }
.aap-new-file-copy { flex:1; min-width:0; }
.aap-new-progress { width:100%; height:18px; accent-color:#005ea8; }
.aap-new-status { color:#444; }
.aap-new-next { color:#1c1c1c; }
.aap-new-times { margin-top:8px; padding-top:16px; border-top:1px solid #e3e3e3; color:#444; font-size:16px; }
.aap-new-times h2 { margin:0 0 8px; font-size:16px; font-weight:700; color:#1c1c1c; }
.aap-new-times ul { margin:0; padding:0 0 0 20px; list-style:disc; display:grid; gap:4px; }
.aap-new-times b { color:#1c1c1c; }
.aap-new-notice { padding:16px 20px; border:1px solid #f1dcb0; border-left:6px solid #e5a53a; border-radius:4px; background:#fdf3e1; color:#7a4300; display:grid; gap:4px; }
.aap-new-notice h2 { margin:0; font-size:18px; font-weight:700; line-height:1.4; color:#7a4300; }
.aap-new-steps { margin:4px 0 0; padding-left:26px; list-style:decimal outside; }
.aap-new-steps li { display:list-item; margin:3px 0; }
@media(max-width:600px) {
 .aap-new-root { padding:24px 16px 96px; }
 .aap-new-sheet { padding:16px; }
 .aap-new-drop { padding:20px 12px; }
 .aap-new-actions > .aap-new-button { flex:1 1 auto; }
}`;
    wrapper.append(style);
    const back = node('a', 'link aap-new-back', '← Orders');
    back.href = '#orders';
    const title = node('h1', 'title', 'New order');
    const intro = node('p', 'intro', 'Drop your files and tap Send files.');
    const form = node('form', 'sheet');
    form.setAttribute('aria-label', 'New order');
    form.noValidate = true;
    const fields = node('fieldset', 'fieldset');
    const drop = node('div', 'drop');
    const chips = node('p', 'chips');
    for (const name of ['Engagement letter', 'TOTAL file', 'Comps or MLS', 'Market export', 'Contract', 'Photos']) chips.append(node('span', 'chip', name));
    drop.append(node('p', 'drop-title', 'Drop your files here'), node('p', 'drop-help', 'Include what you have:'), chips);
    const picker = node('input', 'picker');
    picker.type = 'file'; picker.multiple = true;
    picker.setAttribute('aria-label', 'Order files');
    const choose = button('Choose files', true);
    choose.addEventListener('click', () => picker.click());
    drop.append(choose, picker);
    const fileList = node('ul', 'files');
    fileList.setAttribute('aria-label', 'Selected files');
    const againNote = node('p', 'note', 'Your files need choosing again. The rest of your order is as you left it.');
    againNote.hidden = true;
    const fileError = node('p', 'error');
    fileError.setAttribute('role', 'alert'); fileError.hidden = true;
    fields.append(drop, againNote, fileList, fileError);
    function button(text, secondary) {
      const b = node('button', secondary ? 'button aap-new-secondary' : 'button', text);
      b.type = 'button'; return b;
    }
    const refused = new Map();
    function refuse(name, text) {   // shown in the list and never sent; the rest of the files stay
      if (refused.has(name) || busy || created || done) return;
      const row = node('li', 'file');
      const copy = node('div', 'file-copy');
      const note = node('span', 'error', text); note.setAttribute('role', 'alert');
      copy.append(note);
      const remove = button('Remove', true);
      remove.setAttribute('aria-label', 'Remove ' + lastPart(name));
      remove.addEventListener('click', () => { row.remove(); refused.delete(name); });
      row.append(copy, remove); fileList.append(row); refused.set(name, row);
    }
    function addFiles(incoming) {
      if (busy || created || done) return;
      fileError.hidden = true;
      let tooMany = false;
      for (const file of incoming) {
        if (!file) continue;
        const kept = again.find(entry => entry.name === file.name);
        if (kept) dropAgain(kept);
        const problem = skipped(file.name) ? '' : !kindOk(file.name) ? kindText(file.name) : !(file.size >= 1) ? emptyText(file.name)
          : file.size > MAX_BYTES ? sizeText(file.name) : null;
        if (problem !== null) { if (problem) refuse(file.name, problem); continue; }   // system files go quietly; the rest are named
        const same = files.find(entry => filedAs(entry.file.name) === filedAs(file.name));
        if (same) {
          if (same.file.size !== file.size || same.file.lastModified !== file.lastModified) {
            fileError.textContent = 'Two files have the name “' + file.name + '”. Rename one before adding it.';
            fileError.hidden = false;
          }
          continue;
        }
        if (files.length >= MAX_FILES) { tooMany = true; continue; }   // the first 30 stay
        const row = node('li', 'file');
        const copy = node('div', 'file-copy');
        copy.append(node('span', null, file.name));
        const status = node('span', 'status', ' · ' + new Intl.NumberFormat('en-US').format(file.size) + ' bytes · Not sent');
        copy.append(status);
        const progress = node('progress', 'progress');
        progress.max = 100; progress.value = 0; progress.hidden = true;
        progress.setAttribute('aria-label', 'Upload progress for ' + file.name);
        const remove = button('Remove', true);
        remove.setAttribute('aria-label', 'Remove ' + file.name);
        const entry = {file, row, status, progress, remove};
        remove.addEventListener('click', () => {
          if (busy || created || done) return;
          files.splice(files.indexOf(entry), 1); row.remove(); save();
        });
        row.append(copy, remove, progress); fileList.append(row); files.push(entry);
      }
      if (tooMany) { fileError.textContent = (fileError.hidden ? '' : fileError.textContent + ' ') + TOO_MANY; fileError.hidden = false; }
      save();
    }
    function addAgain(name, size) {
      if (!name || again.some(entry => entry.name === name)) return;
      const row = node('li', 'file');
      const copy = node('div', 'file-copy');
      copy.append(node('span', null, name), node('span', 'status', ' · Choose it again'));
      const remove = button('Remove', true);
      remove.setAttribute('aria-label', 'Remove ' + name);
      const entry = {name, size, row};
      remove.addEventListener('click', () => { if (!busy && !created && !done) { dropAgain(entry); save(); } });
      row.append(copy, remove); fileList.append(row); again.push(entry);
    }
    function dropAgain(entry) {
      again.splice(again.indexOf(entry), 1); entry.row.remove();
      againNote.hidden = !again.length;
    }
    picker.addEventListener('change', () => { addFiles(Array.from(picker.files)); picker.value = ''; });
    drop.addEventListener('dragover', event => {
      event.preventDefault(); if (!busy && !created && !done) drop.classList.add('aap-new-drag');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('aap-new-drag'));
    // A dropped folder adds the files directly inside it (folders within it are skipped). A browser that can't list a
    // folder's files gets a note to choose them instead.
    // Each read waits at most WAIT_MS; a file the browser won't hand over is named, never dropped quietly.
    const fileOf = entry => within(new Promise(resolve => entry.file(resolve, () => resolve(null))), null);
    async function inside(folder) {   // the files directly inside a folder, or null when it can't be listed in time
      const reader = folder.createReader(), found = [];
      for (;;) {
        const batch = await within(new Promise(resolve => reader.readEntries(resolve, () => resolve(null))), null);
        if (batch === null) return null;
        if (!batch.length) break;
        found.push(...batch);
      }
      return found.filter(entry => entry.isFile);
    }
    async function fromEntries(entries, plain) {
      const files = [];
      for (const entry of entries) {
        if (entry.isFile) {
          const file = await fileOf(entry) || plain.find(given => given.name === entry.name);   // else the drop's own copy
          if (file) files.push(file); else refuse(entry.name, readText(entry.name));
        } else if (entry.isDirectory) {
          const found = await inside(entry);
          if (!found || !found.some(kid => !skipped(kid.name))) { refuse(entry.name, folderText(entry.name)); continue; }
          for (const kid of found) {
            if (skipped(kid.name)) continue;
            const file = await fileOf(kid);
            if (file) files.push(file); else refuse(kid.name, readText(kid.name));
          }
        }
      }
      return files;
    }
    function readingDrop(on) {   // Send files waits while a drop is being read
      reading = Math.max(0, reading + (on ? 1 : -1));
      if (reading) { start.disabled = true; status.textContent = 'Adding files…'; return; }
      if (status.textContent === 'Adding files…') status.textContent = '';
      update();
    }
    drop.addEventListener('drop', event => {
      event.preventDefault(); drop.classList.remove('aap-new-drag');
      const data = event.dataTransfer;
      if (!data || busy || created || done) return;
      const plain = Array.from(data.files || []);   // read during the event: the list empties afterwards
      const entries = Array.from(data.items || []).filter(item => item.kind === 'file')
        .map(item => typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null);
      if (entries.length && entries.every(Boolean)) {
        readingDrop(true);
        fromEntries(entries, plain).then(addFiles, () => addFiles(plain)).finally(() => readingDrop(false));
        return;
      }
      addFiles(plain.filter(file => {   // no folder listing here: an entry with no extension and no type is a folder
        const folder = !parts(file.name) && !file.type && file.size % 4096 === 0;
        if (folder) refuse(file.name, folderText(file.name));
        return !folder;
      }));
    });
    const addonInputs = new Map(), laneInputs = new Map(), propertyInputs = new Map();
    const price = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2});
    function options(title, list, kind, note) {
      const group = node('fieldset', 'fieldset');
      group.append(node('legend', 'legend', title));
      if (note) group.append(node('p', 'family-note', note));
      for (const item of list) {
        const label = node('label', 'option');
        const input = node('input', 'choice');
        input.type = kind === 'addons' ? 'checkbox' : 'radio';
        input.name = id + kind;
        input.value = item.id;
        if (kind === 'lane') { laneInputs.set(item.id, {input, item}); input.checked = item === selected; }
        else if (kind === 'property') { propertyInputs.set(item.id, input); input.checked = item.id === property; }
        else addonInputs.set(item.id, input);
        label.append(input, node('span', 'option-copy', item.label));
        input.addEventListener('change', () => {
          if (kind === 'lane') selected = item;
          else if (kind === 'property') property = item.id;
          else if (input.checked) chosen.add(item.id);
          else chosen.delete(item.id);
          update(); save();
        });
        group.append(label);
      }
      return group;
    }
    const self = item => item.id === 'self-service' || item.id === 'self-service-conversion';
    const RANK = {'partial': 0, 'partial-we-set': 1, 'full': 1, 'partial-conversion': 2};   // builds first, then the conversion
    const rank = item => Object.prototype.hasOwnProperty.call(RANK, item.id) ? RANK[item.id] : 3;
    const families = [
      ['Self-service', lanes.filter(self), 'We prepare your report. You review it, correct it and sign.'],
      ['Reviewed', lanes.filter(item => !self(item)).sort((a, b) => rank(a) - rank(b)), 'We prepare your report and a certified appraiser reviews it before delivery. You review and sign.']
    ];
    // The service, property type and add-ons are chosen on the order's form once the desk has checked the files.
    const pickedIds = () => property ? [...chosen, property] : [...chosen];
    function field(label, tag, type) {
      const el = node('label', 'field', label);
      const input = node(tag, 'input');
      if (type) input.type = type;
      el.append(input); fields.append(el); return input;
    }
    const notes = field('Notes', 'textarea'); notes.rows = 3;
    notes.placeholder = 'Anything the desk should know';
    notes.addEventListener('input', save);
    const status = node('p', 'status');
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const error = node('p', 'error'); error.setAttribute('role', 'alert'); error.hidden = true;
    const receipt = node('p', 'receipt'); receipt.hidden = true; receipt.setAttribute('role', 'status');
    const actions = node('div', 'actions');
    const start = button('Send files'); start.type = 'submit'; actions.append(start);
    const over = button('Start over', true);
    over.hidden = typeof ctx.startOver !== 'function';
    over.addEventListener('click', () => { if (!busy && !done) ctx.startOver(); });
    actions.append(over);
    const notice = node('section', 'notice');   // amber, right above Send files, and still there on the confirmation
    const steps = node('ol', 'steps');
    for (const step of ['Send your files.', 'We check them and price your order.', 'Your order shows "Ready to start" on your Orders page.', 'Open it, check the price, and tap Start.', 'We tell you when it’s ready for your review.']) steps.append(node('li', null, step));
    notice.append(node('h2', null, 'What to expect'), steps);
    const times = node('section', 'times');
    times.setAttribute('aria-label', 'Expected turn times');
    const timesList = node('ul');
    TURN_TIMES.forEach(([lead, rest]) => { const li = node('li'); li.append(node('b', null, lead), rest); timesList.append(li); });
    times.append(node('h2', null, 'Expected turn times'), timesList);
    form.append(fields, status, error, receipt, notice, actions, times);
    wrapper.append(back, title, intro, form); root.replaceChildren(wrapper);

    function update() {
      actions.hidden = done;
      start.disabled = !selected || busy || done || reading > 0;
      over.disabled = busy || done;
      if (!selected) {
        status.textContent = 'No services are on file for your office. Contact the desk before sending an order.';
      }
    }
    form.addEventListener('submit', event => { event.preventDefault(); submit(); });

    async function submit() {
      if (busy || done || !selected || !alive || reading) return;
      if (!form.reportValidity()) return;
      if (again.length) {
        error.textContent = 'Choose these files again, or remove them: ' + again.map(entry => entry.name).join(', ') + '.';
        error.hidden = false; return;
      }
      if (!created && !files.length && refused.size) {   // every file picked was refused: no order without its files
        error.textContent = 'None of these files can be sent. Remove them, or choose files we can take.';
        error.hidden = false; return;
      }
      busy = true; fields.disabled = true; start.disabled = true; over.disabled = true;
      error.hidden = true; status.textContent = created ? 'Retrying files…' : 'Sending…';
      try {
        if (!created) {
          const response = await ctx.createOrder({
            lane: selected.id, addons: pickedIds(), notes: notes.value,
            client_due: '', files: files.map(({file}) => ({name: file.name, size: file.size, type: file.type}))
          });
          if (!response || response.ok !== true) throw new Error(response && response.error || 'The order could not be received. Try again.');
          created = response;
        }
        if (!created.request_id) throw new Error('The desk did not return an order number. Contact the desk before trying again.');
        const sessions = Array.isArray(created.uploads) ? created.uploads : [];
        for (const entry of files) {
          if (completed.has(entry)) continue;
          const matches = sessions.filter(session => session.name === entry.file.name);
          if (matches.length !== 1 || typeof matches[0].url !== 'string' || !matches[0].url) {
            throw new Error('No upload session was returned for “' + entry.file.name + '”. Contact the desk; your order is already recorded.');
          }
          if (alive) {
            status.textContent = 'Sending files…'; entry.remove.hidden = true;
            entry.progress.hidden = false; entry.progress.removeAttribute('value'); entry.status.textContent = ' · Sending…';
          }
          const result = await ctx.uploadFile(matches[0].url, entry.file, progress => {
            if (!alive || completed.has(entry)) return;
            const pct = typeof progress === 'number' ? progress : progress &&
              (progress.total > 0 ? progress.loaded / progress.total * 100 : progress.percent);
            if (Number.isFinite(pct)) {
              entry.progress.value = Math.min(100, Math.max(0, pct));
              entry.status.textContent = ' · ' + Math.round(entry.progress.value) + '%';
            }
          });
          if (!result || result.ok !== true) {
            if (alive) entry.status.textContent = ' · Not sent · Retry files';
            throw new Error(result && result.error || 'A file could not be sent. Retry files to finish this order.');
          }
          completed.add(entry);
          if (alive) { entry.progress.value = 100; entry.status.textContent = ' · Sent'; }
        }
        done = true;
        if (alive) {
          actions.hidden = true; status.textContent = '';
          receipt.textContent = 'Files received.';
          receipt.hidden = false;
          try { if (typeof ctx.afterCreate === 'function') await ctx.afterCreate(created.request_id); }
          catch (_) { status.textContent = 'Open Orders to see your request when the desk opens it.'; }
        }
      } catch (failure) {
        if (alive) {
          status.textContent = '';
          error.textContent = failure && failure.message || 'The order could not be sent. Try again.';
          error.hidden = false;
          if (created) { actions.hidden = false; start.textContent = 'Retry files'; }
        }
      } finally {
        busy = false;
        if (alive) {
          fields.disabled = !!created || done; start.disabled = done; over.disabled = done;
        }
      }
    }
    function save() {
      if (done || !alive || typeof ctx.saveDraft !== 'function') return;
      const names = files.map(({file}) => ({name: file.name, size: file.size})).concat(again.map(({name, size}) => ({name, size})));
      try {
        ctx.saveDraft({lane: selected ? selected.id : '', addons: pickedIds(), notes: notes.value, files: names});
      } catch (_) {   }
    }
    if (draft) {
      const lane = laneInputs.get(draft.lane);
      if (lane) { lane.input.checked = true; selected = lane.item; }
      for (const addon of Array.isArray(draft.addons) ? draft.addons : []) {
        if (propertyInputs.has(addon)) { propertyInputs.get(addon).checked = true; property = addon; }
        else if (addonInputs.has(addon)) { addonInputs.get(addon).checked = true; chosen.add(addon); }
      }
      if (typeof draft.notes === 'string') notes.value = draft.notes;
      for (const file of Array.isArray(draft.files) ? draft.files.slice(0, 30) : []) {   // a name that can't be sent again isn't asked for
        if (file && typeof file.name === 'string' && !skipped(file.name) && kindOk(file.name) && Number(file.size) !== 0 && !(Number(file.size) > MAX_BYTES))
          addAgain(file.name, Number(file.size) || 0);
      }
      againNote.hidden = !again.length;
    }
    update();
    const instance = {unmount() { alive = false; wrapper.remove(); }};
    current = instance;
    return instance;
  }
  function unmount() {
    if (current) current.unmount();
    current = null;
  }
  window.AAPNewOrder = {mount, unmount};
})();
