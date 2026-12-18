'use strict';
// Lekhira Writes — planning tools around the page: the outline board, chapter notes, the
// story bible, find and replace across a book, structure templates, importing files and
// writing sprints. They use app.js's state (book, chapters, current, editor, saver) and its
// helpers, so this file loads first and everything here runs only when called.
// As everywhere in Writes, a writer's text is put on screen with text nodes only.

const ELEMENT_KINDS = [
  ['character', 'Character', 'Characters'],
  ['place', 'Place', 'Places'],
  ['object', 'Object', 'Objects'],
  ['lore', 'Lore', 'Lore'],
  ['note', 'Research note', 'Research'],
];
const KIND_LABEL = Object.fromEntries(ELEMENT_KINDS.map(([k, one]) => [k, one]));

// ---------- the outline board ----------
const boardOpen = () => document.body.classList.contains('board-mode');
// Synopses typed on the board, saved together a moment after typing stops.
const synopsisEdits = new Map();
const saveSynopses = debounce(() => Promise.all([...synopsisEdits].map(([id, synopsis]) => {
  synopsisEdits.delete(id);
  return patchChapter(id, { synopsis }, { quiet: true });
})), 700);

async function toggleBoard(show) {
  if (!book) return;
  const on = show ?? !boardOpen();
  if (on) {
    await saver.flush();
    closePanel();
    document.body.classList.add('board-mode');
    $('#boardBtn').classList.add('on');
    renderBoard();
  } else {
    await saveSynopses.flush();
    document.body.classList.remove('board-mode');
    $('#boardBtn').classList.remove('on');
    layout.schedule(0, true);
  }
  try { localStorage.setItem(`lw:board:${book.id}`, on ? '1' : ''); } catch { /* ignore */ }
}

function boardPace() {
  if (!book.wordGoal) return '';
  const left = Math.max(0, book.wordGoal - bookWords());
  if (!left) return 'You’ve reached the word goal for this book.';
  if (!book.deadline) return `${fmt(left)} words to your goal.`;
  const days = daysUntil(book.deadline);
  if (days < 1) return `${fmt(left)} words to go — the finish date has passed.`;
  return `${fmt(Math.ceil(left / days))} words a day to finish by ${prettyDate(book.deadline)}.`;
}

function renderBoard() {
  if (!boardOpen()) return;
  const total = bookWords();
  const counts = Object.fromEntries(Object.keys(STATUS_NAMES).map((k) => [k, chapters.filter((c) => c.status === k).length]));
  $('#boardSub').textContent = [`${plural(chapters.length, 'chapter')} · ${plural(total, 'word')}`, boardPace()].filter(Boolean).join(' · ');
  $('#boardLegend').replaceChildren(...Object.entries(STATUS_NAMES).map(([k, label]) => el('span', {}, el('i', { class: `sdot st-${k}` }), `${label} ${counts[k]}`)));
  const grid = $('#boardGrid');
  grid.replaceChildren(...chapters.map((ch, i) => {
    const syn = el('textarea', { class: 'card-syn', rows: '4', maxlength: '2000', placeholder: 'What happens in this chapter?', 'aria-label': `Synopsis of ${ch.title}` });
    syn.value = ch.synopsis || '';
    syn.addEventListener('input', () => { ch.synopsis = syn.value; synopsisEdits.set(ch.id, syn.value); saveSynopses(); });
    const card = el('article', { class: `board-card${current && current.id === ch.id ? ' current' : ''}`, draggable: 'true', dataset: { id: ch.id } },
      el('div', { class: 'card-top' },
        el('span', { class: 'card-num', text: chapterNumber(i) }),
        el('button', { class: `card-status st-chip-${ch.status}`, title: 'Change status', onclick: (e) => {
          const r = e.currentTarget.getBoundingClientRect();
          showMenu(r.left, r.bottom + 4, Object.entries(STATUS_NAMES).map(([k, label]) => ({ label, on: ch.status === k, run: () => patchChapter(ch.id, { status: k }) })));
        } }, el('i', { class: `sdot st-${ch.status}` }), STATUS_NAMES[ch.status])),
      el('button', { class: 'card-title', text: ch.title, title: 'Open this chapter', onclick: () => openFromBoard(ch.id) }),
      syn,
      el('div', { class: 'card-foot' }, el('span', { text: plural(ch.words || 0, 'word') }),
        el('button', { class: 'linkish', text: 'Write', onclick: () => openFromBoard(ch.id) })));
    card.addEventListener('dragstart', (e) => {
      if (e.target === syn) { e.preventDefault(); return; }
      e.dataTransfer.setData('text/x-lekhira-chapter', ch.id);
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => { card.classList.remove('dragging'); $$('.drop-before, .drop-after', grid).forEach((x) => x.classList.remove('drop-before', 'drop-after')); });
    card.addEventListener('dragover', (e) => {
      if (![...e.dataTransfer.types].includes('text/x-lekhira-chapter')) return;
      e.preventDefault();
      const r = card.getBoundingClientRect();
      const before = e.clientX < r.left + r.width / 2;
      card.classList.toggle('drop-before', before);
      card.classList.toggle('drop-after', !before);
    });
    card.addEventListener('dragleave', () => card.classList.remove('drop-before', 'drop-after'));
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      const from = e.dataTransfer.getData('text/x-lekhira-chapter');
      const before = card.classList.contains('drop-before');
      card.classList.remove('drop-before', 'drop-after');
      if (!from || from === ch.id) return;
      const ids = chapters.map((x) => x.id).filter((x) => x !== from);
      ids.splice(ids.indexOf(ch.id) + (before ? 0 : 1), 0, from);
      reorder(ids);
    });
    return card;
  }), el('button', { class: 'board-add', onclick: async () => { await addChapter(chapters[chapters.length - 1].id, { stay: true }); renderBoard(); } }, el('span', { text: '+' }), 'New chapter'));
}

async function openFromBoard(id) {
  await toggleBoard(false);
  await selectChapter(id);
}

// ---------- chapter notes ----------
function openNotes() {
  if (!current) return;
  const ch = current;
  openPanel('Chapter notes', (body) => {
    const meta = chapters.find((c) => c.id === ch.id) || {};
    const state = el('span', { class: 'mini-state' });
    const syn = el('textarea', { id: 'noteSyn', rows: '4', maxlength: '2000', placeholder: 'A line or two on what happens here. It shows on the outline board.' });
    syn.value = meta.synopsis || '';
    const notes = el('textarea', { id: 'noteBody', class: 'tall', rows: '12', maxlength: '20000', placeholder: 'Ideas, research, things to fix later… Only you see these.' });
    notes.value = ch.notes || '';
    const save = debounce(async () => {
      state.textContent = 'Saving…';
      const ok = await patchChapter(ch.id, { synopsis: syn.value, notes: notes.value }, { quiet: true });
      state.textContent = ok ? 'Saved' : 'Not saved';
    }, 700);
    const onInput = () => { state.textContent = 'Editing…'; ch.notes = notes.value; meta.synopsis = syn.value; save(); };
    syn.addEventListener('input', onInput);
    notes.addEventListener('input', onInput);
    body.append(
      el('div', { class: 'field' }, el('label', { class: 'field-label', for: 'noteSyn', text: 'Synopsis' }), syn),
      el('div', { class: 'field' }, el('label', { class: 'field-label', for: 'noteBody' }, 'Notes ', state), notes));
    const mentioned = el('div', { class: 'chips' });
    body.append(el('div', { class: 'pane-h', text: 'Story bible: in this chapter' }), mentioned);
    loadBible().then((list) => {
      const here = mentionedHere(list);
      mentioned.replaceChildren(...(here.length ? here.map((e) => el('button', { class: 'chip', onclick: () => openBible(e.id) }, el('i', { class: `kdot k-${e.kind}` }), e.name))
        : [el('p', { class: 'hint', text: 'No one from the story bible is named in this chapter yet.' })]));
    }).catch(() => mentioned.replaceChildren());
    return () => { save.flush(); };
  });
}

// ---------- the story bible ----------
let bible = { bookId: null, list: [] };
async function loadBible(force = false) {
  if (!force && bible.bookId === book.id) return bible.list;
  const { elements } = await api.get(`/api/books/${book.id}/elements`);
  bible = { bookId: book.id, list: elements };
  return elements;
}

function namesOf(e) { return [e.name, ...(e.aliases || [])].filter((n) => n && n.length >= 2); }
function wordRe(name) {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu');
}
// Entries named in the chapter on screen, from the live text.
function mentionedHere(list) {
  const text = editor ? editor.text() : '';
  const lower = text.toLowerCase();
  return list.filter((e) => namesOf(e).some((n) => lower.includes(n.toLowerCase()) && wordRe(n).test(text)));
}

const biblePanel = { kind: 'all', q: '', here: false };
function openBible(focusId) {
  if (!book) return;
  openPanel('Story bible', (body) => {
    body.classList.add('bible');
    const listView = el('div');
    body.append(listView);
    const showList = async (force) => {
      let list;
      try { if (force) await saver.flush(); list = await loadBible(force); } catch (e) { listView.replaceChildren(el('p', { class: 'hint', text: e.message })); return; }
      if (focusId) { const f = list.find((x) => x.id === focusId); focusId = null; if (f) return showEntry(f); }
      const search = el('input', { type: 'search', placeholder: 'Search names and notes', value: biblePanel.q, 'aria-label': 'Search the story bible' });
      const kinds = el('div', { class: 'kind-tabs', role: 'tablist' },
        [['all', 'All'], ...ELEMENT_KINDS.map(([k, , many]) => [k, many])].map(([k, label]) => el('button', {
          class: biblePanel.kind === k ? 'on' : '', role: 'tab', 'aria-selected': String(biblePanel.kind === k), text: label,
          onclick: () => { biblePanel.kind = k; showList(); },
        })));
      const hereBox = el('input', { type: 'checkbox', checked: biblePanel.here });
      hereBox.onchange = () => { biblePanel.here = hereBox.checked; draw(); };
      const items = el('ul', { class: 'bible-list' });
      const draw = () => {
        const q = biblePanel.q.trim().toLowerCase();
        const here = biblePanel.here ? new Set(mentionedHere(list).map((e) => e.id)) : null;
        const shown = list.filter((e) => (biblePanel.kind === 'all' || e.kind === biblePanel.kind)
          && (!here || here.has(e.id))
          && (!q || [e.name, ...e.aliases, e.summary, e.body].join(' ').toLowerCase().includes(q)));
        items.replaceChildren(...(shown.length ? shown.map((e) => el('li', {},
          el('button', { class: 'bible-item', onclick: () => showEntry(e) },
            el('i', { class: `kdot k-${e.kind}`, title: KIND_LABEL[e.kind] }),
            el('span', { class: 'b-text' }, el('b', { text: e.name }), e.summary ? el('span', { text: e.summary }) : null),
            el('span', { class: 'b-count', title: 'Chapters that mention it', text: e.appearsIn.length ? String(e.appearsIn.length) : '' }))))
          : [el('li', { class: 'draft-empty', text: list.length ? 'Nothing matches.' : 'Keep track of your characters, places, objects and research here. Lekhira shows which chapters mention each one.' })]));
      };
      search.addEventListener('input', () => { biblePanel.q = search.value; draw(); });
      listView.replaceChildren(
        el('div', { class: 'bible-tools' }, search, el('button', { class: 'btn sm primary', text: 'New', onclick: (e) => {
          const r = e.currentTarget.getBoundingClientRect();
          showMenu(r.left - 120, r.bottom + 4, ELEMENT_KINDS.map(([k, one]) => ({ label: `New ${one.toLowerCase()}`, run: () => newEntry(k) })));
        } })),
        kinds,
        el('label', { class: 'check' }, hereBox, 'Only those in this chapter'),
        items);
      draw();
    };
    async function newEntry(kind) {
      const name = await promptDialog(`New ${KIND_LABEL[kind].toLowerCase()}`, 'Name', '', 'Create');
      if (!name) return;
      try {
        const { element } = await api.post(`/api/books/${book.id}/elements`, { kind, name });
        await loadBible(true);
        showEntry(bible.list.find((x) => x.id === element.id) || element);
      } catch (e) { toast(e.message); }
    }
    function showEntry(e) {
      const state = el('span', { class: 'mini-state' });
      const kind = el('select', { 'aria-label': 'Kind' }, ELEMENT_KINDS.map(([k, one]) => el('option', { value: k, text: one })));
      kind.value = e.kind;
      const name = el('input', { value: e.name, maxlength: '120', 'aria-label': 'Name' });
      const aliases = el('input', { value: e.aliases.join(', '), maxlength: '600', placeholder: 'Nicknames, titles… separated by commas' });
      const summary = el('input', { value: e.summary, maxlength: '300', placeholder: 'One line: who or what this is' });
      const notes = el('textarea', { class: 'tall', rows: '12', maxlength: '20000', placeholder: 'Description, history, voice, rules, sources…' });
      notes.value = e.body;
      const appears = el('div', { class: 'chips' });
      const drawAppears = () => {
        const ids = e.appearsIn || [];
        appears.replaceChildren(...(ids.length ? ids.map((id) => {
          const i = chapters.findIndex((c) => c.id === id);
          return i < 0 ? null : el('button', { class: 'chip', title: 'Open this chapter', onclick: async () => { if (boardOpen()) await toggleBoard(false); selectChapter(id); } }, `${i + 1}. ${chapters[i].title}`);
        }) : [el('p', { class: 'hint', text: 'Not named in any chapter yet. Lekhira looks for the name and the other names.' })]));
      };
      drawAppears();
      const save = debounce(async () => {
        state.textContent = 'Saving…';
        try {
          const r = await api.patch(`/api/elements/${e.id}`, { kind: kind.value, name: name.value.trim() || e.name, aliases: aliases.value, summary: summary.value, body: notes.value });
          Object.assign(e, r.element);
          const i = bible.list.findIndex((x) => x.id === e.id);
          if (i >= 0) bible.list[i] = e;
          drawAppears();
          state.textContent = 'Saved';
        } catch (err) { state.textContent = 'Not saved'; toast(err.message); }
      }, 700);
      for (const f of [kind, name, aliases, summary, notes]) f.addEventListener('input', () => { state.textContent = 'Editing…'; save(); });
      kind.addEventListener('change', () => save());
      listView.replaceChildren(
        el('div', { class: 'entry-head' }, el('button', { class: 'linkish', text: '← All entries', onclick: async () => { await save.flush(); showList(); } }), state),
        el('div', { class: 'field' }, el('label', { class: 'field-label', text: 'Name' }), name),
        el('div', { class: 'field row' }, el('div', {}, el('label', { class: 'field-label', text: 'Kind' }), kind), el('div', {}, el('label', { class: 'field-label', text: 'Also called' }), aliases)),
        el('div', { class: 'field' }, el('label', { class: 'field-label', text: 'In a line' }), summary),
        el('div', { class: 'field' }, el('label', { class: 'field-label', text: 'Notes' }), notes),
        el('div', { class: 'pane-h', text: 'Appears in' }), appears,
        el('div', { class: 'pane-h', text: 'Remove' }),
        el('button', { class: 'btn sm danger-ghost', text: 'Delete this entry', onclick: async () => {
          if (!(await confirmDialog(`Delete “${e.name}”?`, 'This removes the entry and its notes from the story bible. Your chapters don’t change.', 'Delete', true))) return;
          save.cancel();
          try { await api.del(`/api/elements/${e.id}`); bible.list = bible.list.filter((x) => x.id !== e.id); toast('Entry deleted'); showList(); } catch (err) { toast(err.message); }
        } }));
      name.focus();
    }
    showList(true);
  });
}

// ---------- find and replace ----------
const finding = { q: '', rep: '', matchCase: false, wholeWord: false, scope: 'book' };
function openFind() {
  if (!book) return;
  const picked = getSelection().toString().replace(/\s+/g, ' ').trim();
  if (picked && picked.length <= 200 && $('#editor').contains(getSelection().anchorNode)) finding.q = picked;
  openPanel('Find & replace', (body) => {
    const q = el('input', { type: 'search', value: finding.q, maxlength: '200', placeholder: 'Find', 'aria-label': 'Find' });
    const rep = el('input', { value: finding.rep, maxlength: '200', placeholder: 'Replace with', 'aria-label': 'Replace with' });
    const mc = el('input', { type: 'checkbox', checked: finding.matchCase });
    const ww = el('input', { type: 'checkbox', checked: finding.wholeWord });
    const scope = el('div', { class: 'seg' }, [['chapter', 'This chapter'], ['book', 'Whole book']].map(([v, l]) => el('button', { text: l, class: finding.scope === v ? 'on' : '', onclick: (e) => {
      finding.scope = v;
      $$('button', scope).forEach((b) => b.classList.toggle('on', b === e.currentTarget));
      run();
    } })));
    const summary = el('p', { class: 'hint find-sum' });
    const results = el('ul', { class: 'find-list' });
    const replaceBtn = el('button', { class: 'btn sm primary', text: 'Replace all', disabled: true, onclick: () => replaceAll() });
    let last = { results: [], total: 0 };
    let seq = 0;
    const run = debounce(async () => {
      finding.q = q.value;
      finding.matchCase = mc.checked;
      finding.wholeWord = ww.checked;
      const mine = ++seq;
      if (!finding.q) { results.replaceChildren(); summary.textContent = ''; replaceBtn.disabled = true; return; }
      try {
        await saver.flush();
        const params = new URLSearchParams({ q: finding.q, matchCase: finding.matchCase ? '1' : '', wholeWord: finding.wholeWord ? '1' : '' });
        const r = await api.get(`/api/books/${book.id}/search?${params}`);
        if (mine !== seq) return;
        if (finding.scope === 'chapter') r.results = r.results.filter((x) => current && x.chapterId === current.id);
        const total = finding.scope === 'chapter' ? r.results.length : r.total;
        last = { results: r.results, total };
        const nChapters = new Set(r.results.map((x) => x.chapterId)).size;
        summary.textContent = total ? `${plural(total, 'match')}${finding.scope === 'book' ? ` in ${plural(nChapters, 'chapter')}` : ''}${r.results.length < total ? ` (showing ${fmt(r.results.length)})` : ''}` : 'No matches.';
        replaceBtn.disabled = !total;
        let lastChapter = null;
        results.replaceChildren(...r.results.flatMap((h) => {
          const head = h.chapterId !== lastChapter && finding.scope === 'book' ? el('li', { class: 'find-ch', text: h.chapterTitle }) : null;
          lastChapter = h.chapterId;
          return [head, el('li', {}, el('button', { class: 'find-hit', onclick: () => goToMatch(h) },
            h.before.length >= 48 ? '…' : '', h.before, el('mark', { text: h.match }), h.after, h.after.length >= 48 ? '…' : ''))];
        }).filter(Boolean));
      } catch (e) { if (mine === seq) summary.textContent = e.message; }
    }, 300);
    async function replaceAll() {
      const n = last.total;
      const where = finding.scope === 'chapter' ? 'this chapter' : 'the whole book';
      const ok = await confirmDialog(`Replace ${plural(n, 'match')}?`, `“${finding.q}” becomes “${rep.value}” throughout ${where}. Each chapter that changes keeps its earlier text in Version history.`, 'Replace all');
      if (!ok) return;
      try {
        await saver.flush();
        const r = await api.post(`/api/books/${book.id}/replace`, {
          find: finding.q, replace: rep.value, matchCase: finding.matchCase, wholeWord: finding.wholeWord,
          chapterId: finding.scope === 'chapter' && current ? current.id : undefined,
        });
        for (const c of r.chapters) {
          const meta = chapters.find((x) => x.id === c.id);
          if (meta) { meta.words = c.words; meta.version = c.version; }
        }
        if (current && r.chapters.some((c) => c.id === current.id)) { getSelection().removeAllRanges(); await loadChapter(current.id, { skipFlush: true }); }
        renderSidebar();
        toast(`Replaced ${plural(r.count, 'match')}`);
        run();
      } catch (e) { toast(e.message); }
    }
    finding.rep = rep.value;
    rep.addEventListener('input', () => { finding.rep = rep.value; });
    q.addEventListener('input', run);
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && last.results[0]) { e.preventDefault(); goToMatch(last.results[0]); } });
    mc.onchange = ww.onchange = run;
    body.append(
      el('div', { class: 'field' }, q),
      el('div', { class: 'field' }, rep),
      el('div', { class: 'find-opts' }, el('label', { class: 'check' }, mc, 'Match case'), el('label', { class: 'check' }, ww, 'Whole words')),
      el('div', { class: 'field' }, scope),
      el('div', { class: 'find-row' }, summary, replaceBtn),
      results);
    setTimeout(() => { q.focus(); q.select(); }, 60);
    if (finding.q) run();
  });
}

// Opens the chapter holding a match and selects it on the page.
async function goToMatch(h) {
  if (boardOpen()) await toggleBoard(false);
  if (!current || current.id !== h.chapterId) await loadChapter(h.chapterId);
  const blockEl = $(`#editor [data-id="${CSS.escape(h.blockId)}"]`);
  if (!blockEl) return;
  const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('.pb') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  let pos = 0;
  let start = null;
  let end = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.data.length;
    if (!start && h.offset <= pos + len) start = [n, h.offset - pos];
    if (start && h.offset + h.length <= pos + len) { end = [n, h.offset + h.length - pos]; break; }
    pos += len;
  }
  if (!start || !end) { blockEl.scrollIntoView({ block: 'center' }); return; }
  const range = document.createRange();
  range.setStart(...start);
  range.setEnd(...end);
  editor.root.focus({ preventScroll: true });
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  const rect = range.getBoundingClientRect();
  const box = $('#scroller').getBoundingClientRect();
  $('#scroller').scrollBy({ top: rect.top - box.top - box.height * 0.4, behavior: 'smooth' });
}

// ---------- templates (new book) ----------
let templateList = null;
async function templatePicker() {
  if (!templateList) {
    try { templateList = (await api.get('/api/templates')).templates; } catch { templateList = [{ id: 'blank', name: 'Blank book', kind: 'Any', blurb: 'One empty chapter.', chapters: ['Chapter One'] }]; }
  }
  let chosen = 'blank';
  const wrap = el('div', { class: 'tpl-grid', role: 'radiogroup', 'aria-label': 'Start from' });
  const detail = el('p', { class: 'hint tpl-detail' });
  const pick = (t, btn) => {
    chosen = t.id;
    $$('.tpl', wrap).forEach((b) => { b.classList.toggle('on', b === btn); b.setAttribute('aria-checked', String(b === btn)); });
    detail.textContent = t.id === 'blank' ? 'Start with one empty chapter.' : `${plural(t.chapters.length, 'chapter')}: ${t.chapters.join(' · ')}. Each comes with a note on what usually happens there. Rename, reorder or delete any of them.`;
  };
  for (const t of templateList) {
    const b = el('button', { type: 'button', class: 'tpl', role: 'radio', 'aria-checked': 'false', onclick: () => pick(t, b) },
      el('b', { text: t.name }), el('span', { class: 'tpl-kind', text: t.kind }), el('span', { class: 'tpl-blurb', text: t.blurb }));
    wrap.append(b);
  }
  pick(templateList[0], wrap.firstChild);
  return { node: el('div', {}, wrap, detail), value: () => chosen };
}

// ---------- importing a file ----------
const IMPORT_TYPES = '.docx,.md,.markdown,.txt';
function chooseFile() {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept: IMPORT_TYPES, class: 'hidden' });
    input.onchange = () => { resolve(input.files[0] || null); input.remove(); };
    document.body.append(input);
    input.click();
  });
}
function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
// Imports into a new book, or (with intoBook) adds the file's chapters to that book.
async function importFlow(intoBook) {
  if (api.preview) { toast('Importing files needs the full Lekhira Writes server, coming soon.'); return; }
  const file = await chooseFile();
  if (!file) return;
  if (file.size > 15 * 1024 * 1024) { toast('Please choose a file under 15 MB.'); return; }
  if (!/\.(docx|md|markdown|txt)$/i.test(file.name)) { toast('Choose a Word (.docx), Markdown (.md) or text (.txt) file.'); return; }
  toast(`Importing “${file.name}”…`);
  try {
    if (intoBook) await saver.flush();
    const data = toBase64(await file.arrayBuffer());
    const r = await api.post('/api/import', { filename: file.name, data, bookId: intoBook ? intoBook.id : undefined }, { timeout: 120000 });
    if (intoBook) {
      chapters = r.chapters;
      renderSidebar();
      if (boardOpen()) renderBoard();
      toast(`Added ${plural(r.added, 'chapter')} from “${file.name}”`);
    } else {
      toast(`Imported ${plural(r.added, 'chapter')} into “${r.book.title}”`);
      go(`/app/book/${r.book.id}`);
    }
  } catch (e) { toast(e.message); }
}

// ---------- writing sprints ----------
const sprint = { timer: null, end: 0, startWords: 0, minutes: 0, target: 0 };
function sprintWords() { return Math.max(0, bookWords() - sprint.startWords); }
async function sprintFlow() {
  if (!book) return;
  if (sprint.timer) {
    if (await confirmDialog('Stop this sprint?', `You’ve written ${plural(sprintWords(), 'word')} so far.`, 'Stop sprint')) endSprint(true);
    return;
  }
  let minutes = Number(localStorage.getItem('lw:sprint') || 15) || 15;
  const seg = el('div', { class: 'seg' }, [10, 15, 25, 45, 60].map((m) => el('button', { type: 'button', text: `${m} min`, class: m === minutes ? 'on' : '', onclick: (e) => {
    minutes = m;
    $$('button', seg).forEach((b) => b.classList.toggle('on', b === e.currentTarget));
  } })));
  const target = el('input', { inputmode: 'numeric', maxlength: '5', placeholder: 'Optional, e.g. 500' });
  const go_ = await modal({
    title: 'Writing sprint',
    sub: 'Write without stopping until the timer ends. Don’t edit, don’t look back.',
    body: el('div', {}, el('div', { class: 'field' }, el('label', { class: 'field-label', text: 'How long' }), seg),
      el('div', { class: 'field' }, el('label', { class: 'field-label', text: 'Word target' }), target)),
    actions: [{ label: 'Cancel', value: false }, { label: 'Start', kind: 'primary', value: true }],
  });
  if (!go_) return;
  try { localStorage.setItem('lw:sprint', String(minutes)); } catch { /* ignore */ }
  sprint.minutes = minutes;
  sprint.target = Math.min(99999, Number(target.value.replace(/[^\d]/g, '')) || 0);
  sprint.startWords = bookWords();
  sprint.end = Date.now() + minutes * 60_000;
  sprint.timer = setInterval(tickSprint, 1000);
  document.body.classList.add('sprinting');
  tickSprint();
  if (editor) editor.root.focus();
}
function tickSprint() {
  const left = Math.max(0, sprint.end - Date.now());
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  const w = sprintWords();
  $('#sprintBtn').textContent = `${m}:${String(s).padStart(2, '0')} · ${fmt(w)}${sprint.target ? ` / ${fmt(sprint.target)}` : ''} words`;
  if (!left) endSprint();
}
function endSprint(stopped) {
  clearInterval(sprint.timer);
  sprint.timer = null;
  document.body.classList.remove('sprinting');
  $('#sprintBtn').textContent = 'Sprint';
  const w = sprintWords();
  const mins = stopped ? Math.max(1, Math.round((Date.now() - (sprint.end - sprint.minutes * 60_000)) / 60000)) : sprint.minutes;
  modal({
    title: stopped ? 'Sprint stopped' : 'Time!',
    sub: `${plural(w, 'word')} in ${plural(mins, 'minute')}${w ? ` — about ${fmt(Math.round(w / mins))} a minute` : ''}.${sprint.target ? (w >= sprint.target ? ' You hit your target.' : ` Your target was ${fmt(sprint.target)}.`) : ''}`,
    actions: [{ label: 'Close', kind: 'primary', value: true }],
  });
}

// ---------- dates ----------
function daysUntil(day) {
  const end = new Date(day + 'T23:59:59');
  return Math.ceil((end - Date.now()) / 86400000);
}
function prettyDate(day) {
  return new Date(day + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(day).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
