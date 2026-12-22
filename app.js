import { fromXml, fromText, cleanMst, mstLooksValid, plain } from './extract.js';

const SITE = 'https://tracuuhoadon.mobifoneinvoice.vn/';
const $ = s => document.querySelector(s);
const el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const say = t => { $('#msg').textContent = t; };
const at = p => new URL(p, location.href).href;
let rows = [], loose = [], seq = 0;

/* ---------- lưu trong máy, vì điện thoại hay tải lại trang khi chuyển ứng dụng ---------- */
const db = new Promise(r => { try { const q = indexedDB.open('hica', 1); q.onupgradeneeded = () => q.result.createObjectStore('s'); q.onsuccess = () => r(q.result); q.onerror = () => r(null); } catch { r(null); } });
async function keep() {
  const d = await db; if (!d) return;
  const lean = s => s && { buf: s.buf, w: s.w, h: s.h };
  try { d.transaction('s', 'readwrite').objectStore('s').put({ seq, rows: rows.map(r => ({ ...r, shot: lean(r.shot) })), loose: loose.map(lean) }, 'v'); } catch (e) { console.warn(e); }
}
const live = s => s && { ...s, url: URL.createObjectURL(new Blob([s.buf], { type: 'image/jpeg' })) };
async function restore() {
  const d = await db; if (!d) return;
  const v = await new Promise(r => { const q = d.transaction('s').objectStore('s').get('v'); q.onsuccess = () => r(q.result); q.onerror = () => r(null); });
  if (v && !rows.length) { seq = v.seq; rows = v.rows.map(r => ({ ...r, shot: live(r.shot) })); loose = v.loose.map(live); draw(); }
}

/* ---------- đọc file ---------- */
let ocrP = null, pdfP = null;
const getOcr = () => ocrP ??= (async () => {
  const raw = atob((await (await fetch('lib/vie.txt')).text()).trim());
  const data = Uint8Array.from(raw, c => c.charCodeAt(0));
  return Tesseract.createWorker([{ code: 'vie', data }], 1, { workerPath: at('lib/worker.min.js'), corePath: at('lib'), workerBlobURL: false, cacheMethod: 'none' });
})().catch(e => { ocrP = null; throw e; });
const getPdf = () => pdfP ??= import('./lib/pdf.min.js').then(m => { m.GlobalWorkerOptions.workerSrc = at('lib/pdf.worker.min.js'); return m; });

async function ocr(cv) {
  const { data } = await (await getOcr()).recognize(cv, {}, { text: true, blocks: true });
  const lines = (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines);
  return { lines, text: lines.map(l => l.text.trim()).join('\n') };
}
async function readCanvas(cv) {
  const { lines, text } = await ocr(cv), r = fromText(text, true);
  const line = r.code && lines.find(l => l.text.includes(r.code)), w = line && (line.words.find(x => x.text.includes(r.code)) || line);
  if (w) {
    const b = w.bbox, c = el('canvas', { width: b.x1 - b.x0 + 16, height: b.y1 - b.y0 + 16 });
    c.getContext('2d').drawImage(cv, 8 - b.x0, 8 - b.y0); r.crop = c.toDataURL('image/png');
  }
  return { ...r, viaOcr: true };
}
// Vẽ ảnh ra canvas; iPhone giới hạn khoảng 16 triệu điểm ảnh
async function toCanvas(file, wide) {
  const url = URL.createObjectURL(file), im = new Image(); im.src = url;
  try { await im.decode(); } finally { URL.revokeObjectURL(url); }
  const W = im.naturalWidth, H = im.naturalHeight, k = Math.min(wide ? Math.min(3, wide / W) : 1, Math.sqrt(12e6 / (W * H)));
  const cv = el('canvas', { width: Math.round(W * k), height: Math.round(H * k) }), g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, cv.width, cv.height);
  return cv;
}
async function pageCanvas(page, wide) {
  const v = page.getViewport({ scale: 1 }), s = Math.min(wide / v.width, Math.sqrt(12e6 / (v.width * v.height))), vp = page.getViewport({ scale: s });
  const cv = el('canvas', { width: Math.floor(vp.width), height: Math.floor(vp.height) });
  await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; return cv;
}
const openPdf = async f => (await getPdf()).getDocument({ data: await f.arrayBuffer(), isEvalSupported: false }).promise;
async function readPdf(file) {
  const pdf = await openPdf(file); let text = '';
  for (let i = 1; i <= Math.min(pdf.numPages, 5); i++) {
    const { items } = await (await pdf.getPage(i)).getTextContent(), ls = [];
    for (const it of items) {
      if (!it.str.trim()) continue;
      const y = it.transform[5], x = it.transform[4], h = it.height || 8;
      let l = ls.find(l => Math.abs(l.y - y) < h * 0.45); if (!l) ls.push(l = { y, t: [] });
      l.t.push({ x, end: x + it.width, s: it.str, h });
    }
    ls.sort((a, b) => b.y - a.y);
    text += ls.map(l => l.t.sort((a, b) => a.x - b.x).reduce((s, t, j, a) => s + (j && t.x - a[j - 1].end > t.h * 0.18 ? ' ' : '') + t.s, '')).join('\n') + '\n';
  }
  const r = fromText(text);
  if (!r.mst || !r.code) for (const i of new Set([1, pdf.numPages])) {
    const o = await readCanvas(await pageCanvas(await pdf.getPage(i), 2200));
    if (!r.code && o.code) { r.crop = o.crop; r.viaOcr = true; }
    for (const k of ['mst', 'code', 'serial', 'number']) r[k] ||= o[k];
    r.mobifone ||= o.mobifone; if (r.mst && r.code) break;
  }
  return r;
}
async function readXml(f) {
  const b = await f.arrayBuffer(), enc = new TextDecoder('latin1').decode(b.slice(0, 200)).match(/encoding=["']([\w-]+)/i)?.[1] || 'utf-8';
  return fromXml(new TextDecoder(enc).decode(b));
}
let queue = Promise.resolve();
const enqueue = f => queue = queue.then(f).catch(e => { console.error(e); say('Có lỗi: ' + e.message); });

async function addInvoices(files) {
  const notes = [];
  for (const [i, f] of files.entries()) {
    say(`Đang đọc ${i + 1}/${files.length}: ${f.name}`);
    let r; const n = f.name.toLowerCase();
    try {
      if (/\.xml$/.test(n) || /xml/.test(f.type)) r = await readXml(f);
      else if (/\.pdf$/.test(n) || /pdf/.test(f.type)) r = await readPdf(f);
      else if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/.test(n)) r = await readCanvas(await toCanvas(f, 2200));
      else { notes.push(`${f.name}: HICA chỉ đọc XML, PDF và ảnh.`); continue; }
    } catch (e) { console.error(e); r = { mst: '', code: '', serial: '', number: '' }; notes.push(`${f.name}: ${e.name === 'PasswordException' ? 'PDF có mật khẩu' : 'không đọc được'}, hãy tự điền.`); }
    const same = rows.find(x => (r.code && x.code === r.code && x.mst === r.mst) || (r.number && r.serial && r.mst && x.number === r.number && x.serial === r.serial && x.mst === r.mst));
    if (same) {
      if (!same.code && r.code) Object.assign(same, { code: r.code, crop: r.crop, viaOcr: r.viaOcr });
      same.name += ' + ' + f.name; notes.push(`${f.name}: trùng hoá đơn đã có, gộp làm một.`);
    } else rows.push({ id: ++seq, name: f.name, ...r });
    draw();
  }
  say(notes.join('\n') || `Đã đọc xong ${files.length} file.`); keep();
}

/* ---------- ảnh chụp kết quả ---------- */
async function toShot(f) {
  const cv = /pdf/.test(f.type) || /\.pdf$/i.test(f.name) ? await pageCanvas(await (await openPdf(f)).getPage(1), 1400) : await toCanvas(f);
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.92));
  return { cv, shot: live({ buf: await blob.arrayBuffer(), w: cv.width, h: cv.height }) };
}
const squash = s => plain(s).replace(/[^a-z0-9]/g, '');
const same = s => squash(s).replace(/o/g, '0').replace(/[il]/g, '1');
// Chỉ ghép khi ảnh khớp đúng một hoá đơn; còn lại để người dùng chọn
function match(text) {
  const t = same(text), p = plain(text);
  const uniq = l => l.length === 1 ? l[0] : null;
  const byCode = uniq(rows.filter(r => r.code?.length >= 6 && t.includes(same(r.code)))); if (byCode) return byCode;
  return uniq(rows.filter(r => r.number && r.mst && t.includes(same(r.mst)) &&
    new RegExp(`(^|\\D)0*${r.number.replace(/^0+/, '')}(\\D|$)`).test(p) && (!r.serial || t.includes(same(r.serial)))));
}
async function addShots(files) {
  let hit = 0, miss = 0;
  for (const [i, f] of files.entries()) {
    say(`Đang ghép ảnh ${i + 1}/${files.length}…`);
    const { cv, shot } = await toShot(f); let r = null;
    try {
      const big = cv.width >= 1400 ? cv : await toCanvas(new Blob([shot.buf], { type: 'image/jpeg' }), 1800);
      r = match((await ocr(big)).text);
    } catch (e) { console.warn(e); }
    if (r && !r.shot) { r.shot = shot; hit++; } else { loose.push(shot); miss++; }
    draw();
  }
  say(`Đã ghép ${hit} ảnh.${miss ? ` ${miss} ảnh chưa rõ của hoá đơn nào, hãy chọn bên dưới.` : ''}`); keep();
}

/* ---------- hiển thị ---------- */
async function copy(v, b) {
  try { await navigator.clipboard.writeText(v); b.textContent = 'Đã chép'; b.classList.add('done'); }
  catch { const i = b.previousElementSibling.querySelector('input'); i.focus(); i.select(); i.setSelectionRange(0, 99); say('Trình duyệt không cho chép tự động. Mã đã được bôi đen, hãy nhấn giữ và chọn Sao chép.'); }
}
function draw() {
  const any = rows.length > 0;
  $('#how').hidden = any; $('#foot').hidden = !any; $('#bar').hidden = !any;
  const n = rows.filter(r => r.shot).length; $('#word').disabled = !n; $('#word').textContent = n ? `Tạo Word (${n}/${rows.length})` : 'Tạo Word';
  $('#list').replaceChildren(...rows.map((r, i) => {
    const a = el('article', {}, el('h2', { textContent: `${i + 1}. ${r.name}` }));
    a.append(el('span', { className: 'sub', textContent: [r.serial, r.number && 'số ' + r.number].filter(Boolean).join(' ') || 'Chưa rõ ký hiệu, số' }));
    const field = (k, label) => {
      const inp = el('input', { id: `${k}-${r.id}`, value: r[k] || '', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', className: r[k] ? '' : 'miss' });
      if (k === 'mst') inp.inputMode = 'numeric';
      inp.onchange = () => { r[k] = k === 'mst' ? cleanMst(inp.value) : inp.value.trim(); if (k === 'code') r.seen = true; draw(); keep(); };
      const b = el('button', { textContent: 'Chép', disabled: !r[k] }); b.setAttribute('aria-label', `Chép ${label.toLowerCase()} hoá đơn ${i + 1}`); b.onclick = () => copy(r[k], b);
      return el('div', { className: 'f' }, el('label', {}, label, inp), b);
    };
    if (r.shot) {
      a.append(el('div', { className: 'ok', textContent: 'Đã có ảnh kết quả' }), el('img', { className: 'shot', src: r.shot.url, alt: `Ảnh kết quả hoá đơn ${i + 1}` }));
      const x = el('button', { textContent: 'Bỏ ảnh này' }); x.onclick = () => { r.shot = null; draw(); keep(); };
      a.append(el('div', { className: 'acts' }, x));
    } else {
      a.append(field('mst', 'Mã số thuế bên bán'));
      if (r.mst && !mstLooksValid(r.mst)) a.append(el('p', { className: 'hint', textContent: 'Mã số thuế có vẻ sai, hãy xem lại.' }));
      a.append(field('code', 'Số bảo mật'));
      if (r.crop) a.append(el('img', { className: 'crop', src: r.crop, alt: 'Số bảo mật cắt từ ảnh' }));
      if (r.viaOcr && r.code && !r.seen) a.append(el('p', { className: 'hint', textContent: 'Đọc từ ảnh, hãy so với hình trên (dễ nhầm 0/O, 1/I).' }));
      else if (r.code && r.mobifone === false) a.append(el('p', { className: 'hint', textContent: 'Có thể không phải hoá đơn MobiFone.' }));
      const add = el('input', { type: 'file', accept: 'image/*,.pdf' });
      add.onchange = () => { const f = add.files[0]; if (f) enqueue(async () => { r.shot = (await toShot(f)).shot; draw(); say(`Đã thêm ảnh cho hoá đơn ${i + 1}.`); keep(); }); };
      const del = el('button', { className: 'quiet', textContent: 'Xoá' }); del.onclick = () => { rows = rows.filter(x => x !== r); draw(); keep(); };
      a.append(el('div', { className: 'acts' }, el('a', { className: 'btn main', href: SITE, target: '_blank', rel: 'noopener', textContent: 'Mở trang tra cứu' }), el('label', { className: 'btn', textContent: 'Thêm ảnh' }, add), del));
    }
    return a;
  }));
  $('#loose').hidden = !loose.length;
  $('#loose').replaceChildren(el('strong', { textContent: 'Ảnh này của hoá đơn nào?' }), ...loose.map((s, i) => {
    const sel = el('select', {}, el('option', { textContent: 'Chọn hoá đơn', value: '' }),
      ...rows.filter(r => !r.shot).map(r => el('option', { value: r.id, textContent: `${rows.indexOf(r) + 1}. ${r.number ? 'Số ' + r.number + ', ' : ''}${r.name}` })), el('option', { value: 'x', textContent: 'Bỏ ảnh này' }));
    sel.setAttribute('aria-label', `Ảnh chưa ghép ${i + 1}`);
    sel.onchange = () => { const r = rows.find(r => r.id == sel.value); if (!r && sel.value !== 'x') return; if (r) r.shot = s; loose = loose.filter(x => x !== s); draw(); keep(); };
    return el('div', {}, el('img', { src: s.url, alt: `Ảnh chưa ghép ${i + 1}` }), sel);
  }));
}

/* ---------- Word ---------- */
async function makeWord(list) {
  const D = window.docx, mm = x => Math.round(x * 56.6929), px = x => x * 96 / 25.4;
  return D.Packer.toBlob(new D.Document({ creator: 'HICA', title: 'Kết quả tra cứu hoá đơn', sections: list.map(r => {
    const land = r.shot.w > r.shot.h * 1.05, k = Math.min(px((land ? 297 : 210) - 20) / r.shot.w, px((land ? 210 : 297) - 34) / r.shot.h);
    const name = [r.serial, r.number && 'số ' + r.number, r.name.length > 70 ? r.name.slice(0, 67) + '…' : r.name].filter(Boolean).join(' | ');
    return { properties: { type: D.SectionType.NEXT_PAGE, page: { size: { width: mm(210), height: mm(297), orientation: land ? 'landscape' : 'portrait' }, margin: { top: mm(10), bottom: mm(8), left: mm(10), right: mm(10), header: 0, footer: 0 } } }, children: [
      new D.Paragraph({ alignment: 'center', children: [new D.ImageRun({ type: 'jpg', data: r.shot.buf.slice(0), transformation: { width: Math.floor(r.shot.w * k), height: Math.floor(r.shot.h * k) }, altText: { name, title: name, description: 'Kết quả tra cứu' } })] }),
      new D.Paragraph({ alignment: 'center', spacing: { before: 60 }, children: [new D.TextRun({ text: name, size: 16, font: 'Arial', color: '444444' })] })] };
  }) }));
}
const dl = Promise.resolve(window.claude?.use?.('downloads')).catch(() => null);
$('#word').onclick = async () => {
  const l = rows.filter(r => r.shot), d = new Date(), p = n => String(n).padStart(2, '0');
  say('Đang tạo file Word…');
  try {
    const data = await makeWord(l), filename = `HICA_KetQuaTraCuu_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.docx`;
    const s = await dl;
    if (s) await s.save({ filename, data });
    else if (window.claude) return say('Không lưu được file ở đây. Hãy mở HICA trong ứng dụng Claude hoặc đăng nhập claude.ai trên trình duyệt.');
    else el('a', { href: URL.createObjectURL(data), download: filename }).click();
    say(`Đã tạo file Word ${l.length} trang.${rows.length > l.length ? ` Còn ${rows.length - l.length} hoá đơn chưa có ảnh.` : ''}`);
  } catch (e) {
    console.error(e);
    say(e.code === 'declined' ? 'Bạn chưa lưu file. Bấm Tạo Word để thử lại.' : e.code === 'host_unavailable' ? 'Ứng dụng này không lưu được file. Hãy mở link HICA bằng trình duyệt.' : 'Chưa tạo được file Word, hãy thử lại. ' + (e.message || ''));
  }
};
const pick = (id, fn) => { $(id).onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) enqueue(() => fn(f)); }; };
pick('#file', addInvoices); pick('#shots', addShots);
$('#clear').onclick = () => $('#ask').showModal(); $('#no').onclick = () => $('#ask').close();
$('#yes').onclick = () => { rows = []; loose = []; draw(); keep(); say('Đã xoá.'); $('#ask').close(); };
draw(); restore();
