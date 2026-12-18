// Lekhira Writes: moving books in and out. Reads Word (.docx), Markdown and plain text into
// chapters of blocks, and writes a book out as a Word manuscript (.docx) or an EPUB 3
// e-book. No packages: .docx and .epub are ZIP files, and Node has zlib.
//
// Imported files are untrusted. Nothing from them is ever kept as markup: every file is read
// down to plain text runs with bold, italic and underline, and then passes through the same
// cleanDoc() as anything typed in the editor. The ZIP reader checks every offset it is given
// and caps how much it will unpack, so a crafted or "zip bomb" file is refused.
'use strict';
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { HttpError } = require('./security');
const docs = require('./doc');

const MAX_UNZIPPED = 60 * 1024 * 1024;   // all of a .docx's text we will unpack
const CHAPTER_CHARS = 1_200_000;         // longer imported chapters are split in parts
const CHAPTER_BLOCKS = 15_000;

// ---------- ZIP ----------
const DOS_TIME = 0;                       // 00:00:00
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;   // 1 Jan 2024: fixed, so output is stable

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const crc = zlib.crc32(raw) >>> 0;
    const body = e.store ? raw : zlib.deflateRawSync(raw, { level: 9 });
    const method = e.store ? 0 : 8;
    const flags = /^[\x20-\x7e]*$/.test(e.name) ? 0 : 0x0800;   // bit 11: the name is UTF-8
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// Returns a Map of name -> Buffer for the entries asked for.
function unzip(buf, wanted) {
  const bad = () => new HttpError(400, 'That file isn’t a Word document we can read. Try saving it again as .docx.');
  if (buf.length < 22) throw bad();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw bad();
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  let unpacked = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw bad();
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    if (p + 46 + nlen > buf.length) throw bad();
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (!wanted.has(name)) continue;
    if (flags & 1) throw new HttpError(400, 'That document is password-protected. Remove the password in Word, then try again.');
    if (csize === 0xffffffff || size === 0xffffffff || lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw bad();
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
    if (start + csize > buf.length) throw bad();
    const data = buf.subarray(start, start + csize);
    let raw;
    if (method === 0) raw = Buffer.from(data);
    else if (method === 8) {
      try { raw = zlib.inflateRawSync(data, { maxOutputLength: MAX_UNZIPPED - unpacked }); }
      catch { throw new HttpError(413, 'That document is too large to import.'); }
    } else throw bad();
    unpacked += raw.length;
    out.set(name, raw);
  }
  return out;
}

// ---------- text helpers ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  // Characters XML 1.0 doesn't allow at all.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');

// Every pattern here runs on untrusted text, so each is anchored and only tried on short
// lines; longer work is done with indexOf scans that can't backtrack.
const isBreakLine = (s) => s.length < 120 && /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,}|#|⁂|~+|(?:•\s*){3}|(?:·\s*){3})\s*$/.test(s);
const CHAPTER_LINE = /^(?:chapter|part|book|prologue|epilogue|interlude|afterword|foreword|preface|introduction)\b.{0,80}$/i;
const isChapterLine = (s) => s.length < 100 && CHAPTER_LINE.test(s);

// The contents of each <tag …>…</tag> in s, in order (self-closing ones give '').
function* children(s, tag) {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let i = 0;
  while ((i = s.indexOf(open, i)) !== -1) {
    const c = s[i + open.length];
    if (c !== ' ' && c !== '>' && c !== '/' && c !== '\n' && c !== '\r' && c !== '\t') { i += open.length; continue; }
    const gt = s.indexOf('>', i);
    if (gt === -1) return;
    if (s[gt - 1] === '/') { yield ''; i = gt + 1; continue; }
    const end = s.indexOf(close, gt);
    if (end === -1) return;
    yield s.slice(gt + 1, end);
    i = end + close.length;
  }
}

// s without any <tag …>…</tag> elements.
function strip(s, tag) {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let out = '';
  let i = 0;
  for (;;) {
    let j = s.indexOf(open, i);
    while (j !== -1 && !/[\s>/]/.test(s[j + open.length] || '')) j = s.indexOf(open, j + open.length);
    if (j === -1) return out + s.slice(i);
    out += s.slice(i, j);
    const gt = s.indexOf('>', j);
    if (gt === -1) return out;
    if (s[gt - 1] === '/') { i = gt + 1; continue; }
    const end = s.indexOf(close, gt);
    if (end === -1) return out;
    i = end + close.length;
  }
}

// Items are blocks ({ t, r }) or chapter starts ({ chapter: title }). This turns them into
// chapters, keeping each one small enough to save.
function toChapters(items, fallbackTitle) {
  const chapters = [];
  let cur = null;
  const begin = (title) => { cur = { title: (title || '').slice(0, 200) || `Chapter ${chapters.length + 1}`, blocks: [], chars: 0 }; chapters.push(cur); };
  for (const it of items) {
    if (it.chapter !== undefined) { begin(it.chapter); continue; }
    const chars = it.r ? it.r.reduce((n, r) => n + r.x.length, 0) : 0;
    if (!cur) {
      if (it.t === 'break' || !chars) continue;   // nothing worth an opening chapter yet
      begin(fallbackTitle);
    }
    if (cur.chars + chars > CHAPTER_CHARS || cur.blocks.length >= CHAPTER_BLOCKS) {
      const base = cur.title.replace(/ \(part \d+\)$/, '');
      const part = chapters.filter((c) => c.title.startsWith(base)).length + 1;
      begin(`${base} (part ${part})`);
    }
    cur.blocks.push({ t: it.t, r: it.r || [] });
    cur.chars += chars;
  }
  for (const c of chapters) {
    while (c.blocks.length && (c.blocks[c.blocks.length - 1].t === 'break')) c.blocks.pop();
    c.doc = docs.cleanDoc({ v: 1, blocks: c.blocks.length ? c.blocks : [{ t: 'p', r: [] }] }).doc;
    delete c.blocks;
    delete c.chars;
  }
  return chapters;
}

// ---------- Markdown ----------
function inlineMarkdown(s) {
  const runs = [];
  let m = 0;
  let buf = '';
  const flush = () => { if (buf) { runs.push(m ? { x: buf, m } : { x: buf }); buf = ''; } };
  const toggle = (bit) => { flush(); m ^= bit; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && /[\\`*_[\]#<>()!.+-]/.test(s[i + 1])) { buf += s[++i]; continue; }
    if (s.startsWith('<u>', i)) { toggle(4); i += 2; continue; }
    if (s.startsWith('</u>', i)) { toggle(4); i += 3; continue; }
    if (s.startsWith('**', i) || s.startsWith('__', i)) { toggle(1); i += 1; continue; }
    if (c === '*') { toggle(2); continue; }
    if (c === '_') {
      const before = s[i - 1] || ' ';
      const after = s[i + 1] || ' ';
      if (!(/[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after))) { toggle(2); continue; }
    }
    buf += c;
  }
  flush();
  return runs;
}

function fromMarkdown(text, fallbackTitle) {
  const lines = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n');
  const items = [];
  let para = [];
  let quote = false;
  const endPara = () => {
    if (para.length) items.push({ t: quote ? 'quote' : 'p', r: inlineMarkdown(para.join(' ')) });
    para = [];
    quote = false;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const h = line.length < 400 ? /^(#{1,6})[ \t]+(.*)$/.exec(line) : null;
    if (h) {
      endPara();
      const level = h[1].length;
      let title = h[2].trimEnd();
      while (title.endsWith('#')) title = title.slice(0, -1);
      title = title.trim();
      if (level === 1) items.push({ chapter: inlineMarkdown(title).map((r) => r.x).join('') });
      else items.push({ t: level === 2 ? 'h1' : level === 3 ? 'h2' : 'h3', r: inlineMarkdown(title) });
      continue;
    }
    if (!line.trim()) { endPara(); continue; }
    if (isBreakLine(line)) { endPara(); items.push({ t: 'break' }); continue; }
    const q = /^>\s?(.*)$/.exec(line);
    if (q) {
      if (para.length && !quote) endPara();
      quote = true;
      para.push(q[1]);
      continue;
    }
    if (quote) endPara();
    para.push(line.replace(/^\s{0,3}(?:[-+*]|\d+[.)])\s+(?=\S)/, (m) => (/\d/.test(m) ? m.trim() + ' ' : '• ')));
  }
  endPara();
  // A file of "## Chapter" headings and no "#": treat its top headings as chapters.
  if (!items.some((it) => it.chapter !== undefined)) {
    const top = ['h1', 'h2', 'h3'].find((t) => items.some((it) => it.t === t));
    if (top && items.filter((it) => it.t === top).length > 1) {
      for (const it of items) if (it.t === top) { it.chapter = it.r.map((r) => r.x).join(''); delete it.t; delete it.r; }
    }
  }
  return { title: null, chapters: toChapters(items, fallbackTitle) };
}

// ---------- plain text ----------
function fromText(text, fallbackTitle) {
  const t = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  // Paragraphs are separated by blank lines when there are any, otherwise one per line.
  const lines = t.split('\n').map((l) => l.trim());
  const paras = [];
  if (lines.some((l, i) => !l && i > 0 && lines[i - 1])) {
    let cur = [];
    for (const l of lines) { if (l) cur.push(l); else if (cur.length) { paras.push(cur.join(' ')); cur = []; } }
    if (cur.length) paras.push(cur.join(' '));
  } else paras.push(...lines);
  const items = [];
  for (const raw of paras) {
    const p = raw.replace(/\t/g, ' ').trim();
    if (!p) continue;
    if (isBreakLine(p)) { items.push({ t: 'break' }); continue; }
    if (isChapterLine(p)) { items.push({ chapter: p }); continue; }
    items.push({ t: 'p', r: [{ x: p }] });
  }
  // A short first line just before the first chapter heading is the book's title.
  let title = null;
  if (items[0] && items[0].r && items[1] && items[1].chapter !== undefined) {
    const first = items[0].r[0].x;
    if (first.length <= 80 && !/[.!?,;:]$/.test(first)) { title = first; items.shift(); }
  }
  return { title, chapters: toChapters(items, fallbackTitle) };
}

// ---------- Word (.docx) ----------
function styleNames(stylesXml) {
  const names = new Map();
  for (const chunk of stylesXml.split('<w:style ').slice(1)) {
    const id = /w:styleId="([^"]+)"/.exec(chunk);
    const name = /<w:name w:val="([^"]+)"/.exec(chunk.split('</w:style>')[0]);
    if (id && name) names.set(id[1], decodeEntities(name[1]).toLowerCase());
  }
  return names;
}

function flag(rPr, tag) {
  const m = new RegExp(`<w:${tag}(\\s[^>]*)?/?>`).exec(rPr);
  if (!m) return false;
  const v = /w:val="([^"]*)"/.exec(m[1] || '');
  return !v || !/^(0|false|off|none)$/i.test(v[1]);
}

function fromDocx(buf, fallbackTitle) {
  const files = unzip(buf, new Set(['word/document.xml', 'word/styles.xml']));
  const docXml = files.get('word/document.xml');
  if (!docXml) throw new HttpError(400, 'That file isn’t a Word document we can read. Try saving it again as .docx.');
  const names = styleNames(files.has('word/styles.xml') ? files.get('word/styles.xml').toString('utf8') : '');
  // Tracked deletions, text boxes and duplicate fallbacks would repeat or nest text.
  let body = docXml.toString('utf8');
  for (const tag of ['w:del', 'mc:Fallback', 'w:txbxContent']) body = strip(body, tag);
  const items = [];
  let title = null;
  for (const inner of children(body, 'w:p')) {
    const styleId = (/<w:pStyle w:val="([^"]{1,100})"/.exec(inner) || [])[1] || '';
    const style = names.get(styleId) || styleId.toLowerCase();
    const runs = [];
    for (const r of children(inner, 'w:r')) {
      const rPr = [...children(r, 'w:rPr')][0] || '';
      const m = (flag(rPr, 'b') ? 1 : 0) | (flag(rPr, 'i') ? 2 : 0) | (flag(rPr, 'u') ? 4 : 0);
      let x = '';
      const tokRe = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>|<w:noBreakHyphen\/>/g;
      let tm;
      while ((tm = tokRe.exec(r))) {
        if (tm[1] !== undefined) x += decodeEntities(tm[1]);
        else if (tm[0].startsWith('<w:noBreakHyphen')) x += '‑';
        else x += tm[0].startsWith('<w:tab') ? '\t' : ' ';
      }
      if (x) runs.push(m ? { x, m } : { x });
    }
    const text = runs.map((r) => r.x).join('');
    if (!text.trim()) continue;
    const front = !items.length;
    if (style === 'title' && !title && front) { title = text.trim().slice(0, 200); continue; }
    // The subtitle and byline under a title page belong to the book, not to a chapter.
    if (title && front && (style === 'subtitle' || style === 'byline' || /^by\s/i.test(text.trim()))) continue;
    if (isBreakLine(text)) { items.push({ t: 'break' }); continue; }
    if (style === 'heading 1' || style === 'heading1') { items.push({ chapter: text.trim() }); continue; }
    const t = /^heading ?2$/.test(style) ? 'h1'
      : /^heading ?3$/.test(style) ? 'h2'
        : /^heading ?[4-9]$/.test(style) || style === 'subtitle' ? 'h3'
          : /quote|block text/.test(style) ? 'quote' : 'p';
    items.push({ t, r: runs });
  }
  // No Heading 1 anywhere: use "Chapter …" lines, then the highest heading used, as chapters.
  if (!items.some((it) => it.chapter !== undefined)) {
    let found = false;
    for (const it of items) {
      const text = it.r ? it.r.map((r) => r.x).join('').trim() : '';
      if (it.r && isChapterLine(text)) { it.chapter = text; delete it.t; delete it.r; found = true; }
    }
    if (!found) {
      const top = ['h1', 'h2'].find((t) => items.filter((it) => it.t === t).length > 1);
      if (top) for (const it of items) if (it.t === top) { it.chapter = it.r.map((r) => r.x).join('').trim(); delete it.t; delete it.r; }
    }
  }
  return { title, chapters: toChapters(items, fallbackTitle) };
}

// ---------- reading any supported file ----------
function importFile(filename, buf) {
  const ext = (/\.([a-z0-9]{1,5})$/i.exec(filename) || [])[1]?.toLowerCase();
  const base = filename.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 200) || 'Imported book';
  let out;
  if (ext === 'docx') out = fromDocx(buf, 'Chapter One');
  else if (ext === 'md' || ext === 'markdown') out = fromMarkdown(buf.toString('utf8'), 'Chapter One');
  else if (ext === 'txt' || ext === 'text') out = fromText(buf.toString('utf8'), 'Chapter One');
  else throw new HttpError(400, 'Choose a Word (.docx), Markdown (.md) or text (.txt) file.');
  if (!out.chapters.length || out.chapters.every((c) => !c.doc.blocks.some((b) => b.r.length))) {
    throw new HttpError(400, 'That file has no text we could find.');
  }
  return { title: out.title || base, chapters: out.chapters };
}

// ---------- writing a .docx manuscript ----------
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function wRuns(runs) {
  return runs.map((r) => {
    const m = r.m || 0;
    const pr = (m & 1 ? '<w:b/>' : '') + (m & 2 ? '<w:i/>' : '') + (m & 4 ? '<w:u w:val="single"/>' : '');
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${xml(r.x)}</w:t></w:r>`;
  }).join('');
}
const wPara = (style, inner) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${inner}</w:p>`;

function toDocx(book, chapters) {
  const body = [];
  body.push(wPara('Title', wRuns([{ x: book.title }])));
  if (book.subtitle) body.push(wPara('Subtitle', wRuns([{ x: book.subtitle }])));
  if (book.author) body.push(wPara('Byline', wRuns([{ x: `by ${book.author}` }])));
  chapters.forEach((c) => {
    body.push(wPara('Heading1', wRuns([{ x: c.title }])));
    let first = true;
    for (const b of c.doc.blocks) {
      if (b.t === 'break') { body.push(wPara('SceneBreak', wRuns([{ x: '#' }]))); first = true; continue; }
      if (b.t === 'h1' || b.t === 'h2' || b.t === 'h3') { body.push(wPara({ h1: 'Heading2', h2: 'Heading3', h3: 'Heading4' }[b.t], wRuns(b.r))); first = true; continue; }
      if (!b.r.length) continue;
      body.push(wPara(b.t === 'quote' ? 'Quote' : first ? 'FirstParagraph' : 'Normal', wRuns(b.r)));
      first = false;
    }
  });
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W_NS}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const st = (id, name, ppr, rpr, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${extra}<w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W_NS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="480" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
${st('Normal', 'Normal', '<w:ind w:firstLine="720"/>', '', '<w:qFormat/>').replace('w:type="paragraph"', 'w:type="paragraph" w:default="1"')}
${st('FirstParagraph', 'First Paragraph', '<w:ind w:firstLine="0"/>', '', '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>')}
${st('Title', 'Title', '<w:spacing w:before="2880" w:after="240"/><w:jc w:val="center"/><w:ind w:firstLine="0"/>', '<w:b/><w:sz w:val="40"/>', '<w:basedOn w:val="Normal"/><w:qFormat/>')}
${st('Subtitle', 'Subtitle', '<w:spacing w:after="240"/><w:jc w:val="center"/><w:ind w:firstLine="0"/>', '<w:i/><w:sz w:val="28"/>', '<w:basedOn w:val="Normal"/><w:qFormat/>')}
${st('Byline', 'Byline', '<w:jc w:val="center"/><w:ind w:firstLine="0"/>', '', '<w:basedOn w:val="Normal"/>')}
${st('Heading1', 'heading 1', '<w:pageBreakBefore/><w:spacing w:before="2400" w:after="480"/><w:jc w:val="center"/><w:ind w:firstLine="0"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="32"/>', '<w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>')}
${st('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="240"/><w:ind w:firstLine="0"/><w:outlineLvl w:val="1"/>', '<w:b/><w:sz w:val="28"/>', '<w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>')}
${st('Heading3', 'heading 3', '<w:keepNext/><w:ind w:firstLine="0"/><w:outlineLvl w:val="2"/>', '<w:b/>', '<w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>')}
${st('Heading4', 'heading 4', '<w:keepNext/><w:ind w:firstLine="0"/><w:outlineLvl w:val="3"/>', '<w:i/>', '<w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/><w:qFormat/>')}
${st('Quote', 'Quote', '<w:ind w:left="720" w:right="720" w:firstLine="0"/>', '', '<w:basedOn w:val="Normal"/><w:qFormat/>')}
${st('SceneBreak', 'Scene Break', '<w:jc w:val="center"/><w:ind w:firstLine="0"/>', '', '<w:basedOn w:val="Normal"/><w:next w:val="FirstParagraph"/>')}
</w:styles>`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  return zip([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(book.title)}</dc:title><dc:creator>${xml(book.author || '')}</dc:creator><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>` },
    { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'word/document.xml', data: document },
    { name: 'word/styles.xml', data: styles },
  ]);
}

// ---------- writing an EPUB 3 ----------
function xhtmlRuns(runs) {
  return runs.map((r) => {
    let s = xml(r.x);
    const m = r.m || 0;
    if (m & 4) s = `<span class="u">${s}</span>`;
    if (m & 2) s = `<em>${s}</em>`;
    if (m & 1) s = `<strong>${s}</strong>`;
    return s;
  }).join('');
}

const xhtml = (title, body, lang) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}">
<head><meta charset="utf-8"/><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>${body}</body>
</html>`;

function bookUuid(id) {
  const h = crypto.createHash('sha256').update(`lekhira-book:${id}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function toEpub(book, chapters) {
  const lang = 'en';
  const uid = `urn:uuid:${bookUuid(book.id)}`;
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files = [];
  const titleBody = `<section epub:type="titlepage" class="titlepage"><h1 class="title">${xml(book.title)}</h1>${book.subtitle ? `<p class="subtitle">${xml(book.subtitle)}</p>` : ''}${book.author ? `<p class="author">${xml(book.author)}</p>` : ''}</section>`;
  files.push({ name: 'OEBPS/title.xhtml', data: xhtml(book.title, titleBody, lang) });
  chapters.forEach((c, i) => {
    const parts = [`<section epub:type="chapter" role="doc-chapter" aria-labelledby="h"><h1 id="h">${xml(c.title)}</h1>`];
    let first = true;
    for (const b of c.doc.blocks) {
      if (b.t === 'break') { parts.push('<hr class="scene"/>'); first = true; continue; }
      if (b.t === 'h1' || b.t === 'h2' || b.t === 'h3') { const tag = { h1: 'h2', h2: 'h3', h3: 'h4' }[b.t]; parts.push(`<${tag}>${xhtmlRuns(b.r)}</${tag}>`); first = true; continue; }
      if (!b.r.length) continue;
      if (b.t === 'quote') parts.push(`<blockquote><p>${xhtmlRuns(b.r)}</p></blockquote>`);
      else parts.push(`<p${first ? ' class="first"' : ''}>${xhtmlRuns(b.r)}</p>`);
      first = false;
    }
    parts.push('</section>');
    files.push({ name: `OEBPS/ch${String(i + 1).padStart(3, '0')}.xhtml`, data: xhtml(c.title, parts.join(''), lang) });
  });
  const chapterItems = chapters.map((c, i) => ({ id: `ch${String(i + 1).padStart(3, '0')}`, title: c.title }));
  const nav = xhtml('Contents', `<nav epub:type="toc" role="doc-toc" id="toc"><h1>Contents</h1><ol>${chapterItems.map((c) => `<li><a href="${c.id}.xhtml">${xml(c.title)}</a></li>`).join('')}</ol></nav>`, lang);
  const ncx = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${uid}"/></head><docTitle><text>${xml(book.title)}</text></docTitle><navMap>${chapterItems.map((c, i) => `<navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${xml(c.title)}</text></navLabel><content src="${c.id}.xhtml"/></navPoint>`).join('')}</navMap></ncx>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">${uid}</dc:identifier>
<dc:title>${xml(book.title)}</dc:title>
${book.author ? `<dc:creator>${xml(book.author)}</dc:creator>` : ''}
<dc:language>${lang}</dc:language>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>
${chapterItems.map((c) => `<item id="${c.id}" href="${c.id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n')}
</manifest>
<spine toc="ncx">
<itemref idref="title"/>
<itemref idref="nav" linear="no"/>
${chapterItems.map((c) => `<itemref idref="${c.id}"/>`).join('\n')}
</spine>
</package>`;
  const css = `body{font-family:Georgia,serif;line-height:1.5;margin:0 5%}
h1{text-align:center;font-weight:normal;margin:3em 0 1.5em;page-break-before:always}
h2,h3,h4{margin:1.5em 0 .5em}
p{margin:0;text-indent:1.5em;text-align:justify}
p.first,h1+p,h2+p,h3+p,h4+p,hr+p{text-indent:0}
blockquote{margin:1em 2em}blockquote p{text-indent:0}
hr.scene{border:0;text-align:center;margin:1.2em 0}hr.scene:after{content:"* * *"}
.u{text-decoration:underline}
.titlepage{text-align:center;margin-top:30%}.title{font-size:2em;page-break-before:auto}.subtitle{font-style:italic;text-indent:0;text-align:center}.author{margin-top:2em;text-indent:0;text-align:center}`;
  return zip([
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'META-INF/container.xml', data: `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>` },
    { name: 'OEBPS/content.opf', data: opf },
    { name: 'OEBPS/nav.xhtml', data: nav },
    { name: 'OEBPS/toc.ncx', data: ncx },
    { name: 'OEBPS/style.css', data: css },
    ...files,
  ]);
}

module.exports = { importFile, fromMarkdown, fromText, fromDocx, toDocx, toEpub, zip, unzip };
