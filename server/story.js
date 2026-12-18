// Lekhira Writes: the story bible. Characters, places, objects, lore and research notes that
// belong to one book, each with the chapters it appears in (found by its name or aliases).
// Like the rest of the API, every lookup is scoped to the signed-in writer.
'use strict';
const { HttpError, limit, newId, isId } = require('./security');
const docs = require('./doc');

const KINDS = new Set(['character', 'place', 'object', 'lore', 'note']);
const MAX_ELEMENTS = 1000;
const STRIP = /[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩﻿]/g;

function line(v, field, max, { required = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw new HttpError(400, `The ${field} could not be read.`, { field });
  const s = v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩﻿]/g, ' ').replace(/\s+/g, ' ').trim();
  if (required && !s) throw new HttpError(400, `Please add a ${field}.`, { field });
  if (s.length > max) throw new HttpError(400, `Please keep the ${field} under ${max} characters.`, { field });
  return s;
}
// Longer text keeps its line breaks.
function longText(v, field, max) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw new HttpError(400, `The ${field} could not be read.`, { field });
  const s = v.replace(/\r\n?/g, '\n').replace(STRIP, '').replace(/[ \t]+\n/g, '\n').trimEnd();
  if (s.length > max) throw new HttpError(400, `Please keep the ${field} under ${max.toLocaleString('en')} characters.`, { field });
  return s;
}
function aliasList(v) {
  const raw = Array.isArray(v) ? v.join(',') : v;
  const list = line(raw, 'other names', 600).split(',').map((s) => s.trim()).filter(Boolean);
  return [...new Set(list)].slice(0, 20).join(', ');
}

function elementRow(r) {
  return {
    id: r.id, kind: r.kind, name: r.name, aliases: r.aliases ? r.aliases.split(', ') : [],
    summary: r.summary, body: r.body, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

// For each element, the ids of the chapters that mention its name or one of its aliases as
// a whole word, ignoring case. Each chapter's words go in a set first, so a name is only
// searched for in chapters that contain all of its words.
const WORDS = /[\p{L}\p{N}_]+/gu;
function appearances(elements, chapters) {
  const texts = chapters.map((c) => {
    const text = JSON.parse(c.doc).blocks.map((b) => docs.blockText(b)).join('\n').toLowerCase();
    return { id: c.id, text, words: new Set(text.match(WORDS) || []) };
  });
  const out = new Map();
  for (const e of elements) {
    const names = [e.name, ...(e.aliases ? e.aliases.split(', ') : [])]
      .map((n) => n.toLowerCase()).filter((n) => n.length >= 2)
      .map((n) => ({ n, words: n.match(WORDS) || [] })).filter((x) => x.words.length);
    const found = [];
    for (const c of texts) {
      for (const { n, words } of names) {
        if (!words.every((w) => c.words.has(w)) || !c.text.includes(n)) continue;
        const re = docs.finder(n, { matchCase: true, wholeWord: true });
        if (re && re.test(c.text)) { found.push(c.id); break; }
      }
    }
    out.set(e.id, found);
  }
  return out;
}

function register(r, { db, limiter, ownBook }) {
  async function ownElement(userId, id) {
    if (!isId(id)) throw new HttpError(404, 'That entry was not found.');
    const row = await db.get(`SELECT e.* FROM elements e JOIN books b ON b.id = e.book_id
      WHERE e.id = ? AND e.user_id = ? AND b.deleted_at IS NULL`, id, userId);
    if (!row) throw new HttpError(404, 'That entry was not found.');
    return row;
  }
  const touch = (bookId) => db.run('UPDATE books SET updated_at = ? WHERE id = ?', Date.now(), bookId);

  r.get('/api/books/:id/elements', {}, async (req) => {
    const b = await ownBook(db, req.user.id, req.params.id);
    limit(limiter, `bible:${req.user.id}`, 30, 60_000);
    const rows = await db.all('SELECT * FROM elements WHERE book_id = ? ORDER BY kind, name', b.id);
    const chapters = await db.all('SELECT id, doc FROM chapters WHERE book_id = ? ORDER BY position', b.id);
    const seen = appearances(rows, chapters);
    return { elements: rows.map((e) => ({ ...elementRow(e), appearsIn: seen.get(e.id) || [] })) };
  });

  r.post('/api/books/:id/elements', {}, async (req, res, body) => {
    limit(limiter, `element:${req.user.id}`, 300, 3600_000);
    const b = await ownBook(db, req.user.id, req.params.id);
    const count = (await db.get('SELECT COUNT(*) n FROM elements WHERE book_id = ?', b.id)).n;
    if (count >= MAX_ELEMENTS) throw new HttpError(403, `A book can have up to ${MAX_ELEMENTS} story bible entries.`);
    const kind = KINDS.has(body.kind) ? body.kind : 'character';
    const name = line(body.name, 'name', 120, { required: true });
    const now = Date.now();
    const id = newId();
    await db.run(`INSERT INTO elements (id, book_id, user_id, kind, name, aliases, summary, body, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, b.id, req.user.id, kind, name, aliasList(body.aliases),
    line(body.summary, 'summary', 300), longText(body.body, 'notes', 20000), now, now);
    await touch(b.id);
    return { status: 201, body: { element: { ...elementRow(await db.get('SELECT * FROM elements WHERE id = ?', id)), appearsIn: [] } } };
  });

  r.patch('/api/elements/:id', { bodyLimit: 128 * 1024 }, async (req, res, body) => {
    const e = await ownElement(req.user.id, req.params.id);
    limit(limiter, `bible-edit:${req.user.id}`, 600, 60_000);
    const kind = body.kind !== undefined && KINDS.has(body.kind) ? body.kind : e.kind;
    const name = body.name !== undefined ? line(body.name, 'name', 120, { required: true }) : e.name;
    const aliases = body.aliases !== undefined ? aliasList(body.aliases) : e.aliases;
    const summary = body.summary !== undefined ? line(body.summary, 'summary', 300) : e.summary;
    const text = body.body !== undefined ? longText(body.body, 'notes', 20000) : e.body;
    await db.run('UPDATE elements SET kind = ?, name = ?, aliases = ?, summary = ?, body = ?, updated_at = ? WHERE id = ?', kind, name, aliases, summary, text, Date.now(), e.id);
    const row = await db.get('SELECT * FROM elements WHERE id = ?', e.id);
    const chapters = await db.all('SELECT id, doc FROM chapters WHERE book_id = ? ORDER BY position', e.book_id);
    return { element: { ...elementRow(row), appearsIn: appearances([row], chapters).get(row.id) } };
  });

  r.delete('/api/elements/:id', {}, async (req) => {
    const e = await ownElement(req.user.id, req.params.id);
    await db.run('DELETE FROM elements WHERE id = ?', e.id);
    await touch(e.book_id);
    return { ok: true };
  });
}

module.exports = { register, longText, line, KINDS, appearances };
