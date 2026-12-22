import { fromXml, fromText, cleanMst, mstLooksValid, plain } from './extract.js';
import * as pdfjs from './lib/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.mjs';

const $ = s => document.querySelector(s);
const DEF = { url: 'https://tracuuhoadon.mobifoneinvoice.vn/', orient: 'auto', wait: 1.5, cap: true, nf: false };
let opt = { ...DEF, ...(await chrome.storage.local.get('opt')).opt };
let learned = (await chrome.storage.local.get('learned')).learned || {};
let rows = [], running = false, stopped = false, seq = 0;
let win = null, mainTab = null, extraTabs = [];

/* ---------- tiện ích ---------- */
const timer = new Worker('timer.js'), waits = new Map(); let tid = 0;
timer.onmessage = e => { waits.get(e.data)(); waits.delete(e.data); };
const sleep = ms => new Promise(r => { waits.set(++tid, r); timer.postMessage({ id: tid, ms }); });
const say = t => { $('#msg').textContent = t; };
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const stamp = d => d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
const fileStamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`; };

/* ---------- đọc hoá đơn ---------- */
let ocr = null;
async function getOcr() {
  const u = p => chrome.runtime.getURL(p);
  return ocr ??= await Tesseract.createWorker('vie', 1, {
    workerPath: u('lib/worker.min.js'), corePath: u('lib/tess'), langPath: u('lib/tess'), workerBlobURL: false
  });
}
async function readCanvas(cv) {
  const w = await getOcr();
  const { data } = await w.recognize(cv, {}, { text: true, blocks: true });
  const lines = (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines);
  const r = fromText(lines.map(l => l.text.trim()).join('\n') || data.text, true);
  const crop = v => {
    const line = v && lines.find(l => l.text.includes(v));
    const word = line?.words.find(x => x.text.includes(v)) || line; if (!word) return '';
    const b = word.bbox, m = 8, c = el('canvas', { width: b.x1 - b.x0 + 2 * m, height: b.y1 - b.y0 + 2 * m });
    c.getContext('2d').drawImage(cv, -(b.x0 - m), -(b.y0 - m));
    return c.toDataURL('image/png');
  };
  return { ...r, crop: crop(r.code), viaOcr: true };
}
async function readImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(3, Math.max(0.3, 2400 / Math.max(bmp.width, 1)));
  const cv = el('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, cv.width, cv.height);
  return readCanvas(cv);
}
async function readPdf(file) {
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), cMapUrl: 'lib/cmaps/', cMapPacked: true, standardFontDataUrl: 'lib/standard_fonts/', isEvalSupported: false });
  const pdf = await task.promise;
  let text = '';
  for (let i = 1; i <= Math.min(pdf.numPages, 5); i++) {
    const { items } = await (await pdf.getPage(i)).getTextContent();
    // Ghép chữ theo dòng để nhãn đứng cạnh giá trị
    const ls = [];
    for (const it of items) {
      if (!it.str.trim()) continue;
      const y = it.transform[5], x = it.transform[4], h = it.height || 8;
      let l = ls.find(l => Math.abs(l.y - y) < h * 0.45); if (!l) ls.push(l = { y, t: [] });
      l.t.push({ x, end: x + it.width, s: it.str, h });
    }
    ls.sort((a, b) => b.y - a.y);
    text += ls.map(l => l.t.sort((a, b) => a.x - b.x).reduce((s, t, j, a) => s + (j && t.x - a[j - 1].end > t.h * 0.18 ? ' ' : '') + t.s, '')).join('\n') + '\n';
  }
  let r = fromText(text);
  if (!r.mst || !r.code) { // PDF scan hoặc phông chữ lạ
    for (const i of new Set([1, pdf.numPages])) {
      const page = await pdf.getPage(i), vp = page.getViewport({ scale: 2400 / page.getViewport({ scale: 1 }).width });
      const cv = el('canvas', { width: vp.width, height: vp.height });
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      const o = await readCanvas(cv);
      if (!r.code && o.code) { r.crop = o.crop; r.viaOcr = true; }
      for (const k of ['mst', 'code', 'serial', 'number']) r[k] ||= o[k];
      r.mobifone ||= o.mobifone;
      if (r.mst && r.code) break;
    }
  }
  return r;
}
async function readXml(file) {
  const buf = await file.arrayBuffer();
  const enc = new TextDecoder('latin1').decode(buf.slice(0, 200)).match(/encoding=["']([\w-]+)/i)?.[1] || 'utf-8';
  return fromXml(new TextDecoder(enc).decode(buf));
}
let queue = Promise.resolve();
function addFiles(files) { queue = queue.then(() => doAdd([...files])); return queue; }
async function doAdd(files) {
  const notes = [];
  for (const [i, f] of files.entries()) {
    say(`Đang đọc ${i + 1}/${files.length}: ${f.name}`);
    let r;
    try {
      const n = f.name.toLowerCase();
      if (/\.xml$/.test(n)) r = await readXml(f);
      else if (/\.pdf$/.test(n)) r = await readPdf(f);
      else if (/\.(jpe?g|png|webp|bmp)$/.test(n)) r = await readImage(f);
      else { notes.push(`${f.name}: HICA chỉ đọc XML, PDF, JPG, PNG.`); continue; }
    } catch (e) { console.error(e); r = { mst: '', code: '', serial: '', number: '', err: e.name === 'PasswordException' ? 'PDF có mật khẩu' : 'Không đọc được file' }; }
    // XML và PDF của cùng một hoá đơn chỉ tra một lần
    const same = rows.find(x => (r.code && x.code === r.code && x.mst === r.mst) ||
      (r.number && r.serial && r.mst && x.number === r.number && x.serial === r.serial && x.mst === r.mst));
    if (same) {
      if (!same.code && r.code) Object.assign(same, { code: r.code, crop: r.crop, viaOcr: r.viaOcr });
      same.name += ' + ' + f.name; notes.push(`${f.name}: trùng hoá đơn đã có, gộp làm một.`); draw(); continue;
    }
    rows.push({ id: ++seq, name: f.name, ...r, status: 'new' }); draw();
  }
  const miss = rows.filter(r => !ready(r)).length;
  if (miss) notes.push(`${miss} hoá đơn chưa đủ mã số thuế hoặc số bảo mật. Hãy điền vào ô viền đỏ.`);
  say(notes.join('\n') || `Đã đọc xong ${files.length} file.`);
}
const ready = r => r.mst && r.code;

/* ---------- bảng ---------- */
const ST = { new: ['Chưa tra', ''], run: ['Đang tra…', 'run'], ok: ['Đã chụp', 'ok'], nf: ['Không tìm thấy', 'bad'], skip: ['Bỏ qua', 'bad'], err: ['Lỗi', 'bad'] };
function draw() {
  $('#work').hidden = !rows.length;
  $('#rows').replaceChildren(...rows.map((r, i) => {
    const inp = (k, lbl) => {
      const e = el('input', { value: r[k], disabled: running, spellcheck: false });
      e.setAttribute('aria-label', `${lbl}, dòng ${i + 1}`);
      e.className = !r[k] ? 'miss' : (k === 'code' && r.viaOcr && !r.seen) || (k === 'mst' && !mstLooksValid(r.mst)) ? 'check' : '';
      e.onchange = () => { r[k] = k === 'mst' ? cleanMst(e.value) : e.value.trim(); if (k === 'code') r.seen = true; r.status = 'new'; r.shot = null; draw(); };
      return e;
    };
    const mst = el('td', {}, inp('mst', 'Mã số thuế'));
    if (r.mst && !mstLooksValid(r.mst)) mst.append(el('span', { className: 'hint', textContent: 'Mã số thuế có vẻ sai, hãy xem lại' }));
    const code = el('td', {}, inp('code', 'Số bảo mật'));
    if (r.crop) code.append(el('img', { className: 'crop', src: r.crop, alt: 'Số bảo mật cắt từ ảnh' }));
    if (r.viaOcr && r.code && !r.seen) code.append(el('span', { className: 'hint', textContent: 'Đọc từ ảnh, hãy so với hình trên (dễ nhầm 0/O, 1/I)' }));
    else if (r.code && r.mobifone === false) code.append(el('span', { className: 'hint', textContent: 'Có thể không phải hoá đơn MobiFone' }));
    const [t, c] = ST[r.status];
    const st = el('td', {}, el('span', { className: 'st ' + c, textContent: r.err && r.status === 'new' ? r.err : t }));
    if (r.note) st.append(el('span', { className: 'hint', textContent: r.note }));
    if (r.shot) {
      const b = el('button', { className: 'thumb', title: 'Xem ảnh lớn' }, el('img', { src: r.shot.url, alt: `Kết quả dòng ${i + 1}` }));
      b.onclick = () => { $('#view img').src = r.shot.url; $('#view').showModal(); }; st.append(b);
    }
    const act = el('td');
    if (!running) {
      if (r.status !== 'new') { const b = el('button', { className: 'quiet', textContent: 'Tra lại' }); b.onclick = () => run([r]); act.append(b); }
      const d = el('button', { className: 'quiet', textContent: 'Xoá' }); d.onclick = () => { rows = rows.filter(x => x !== r); draw(); }; act.append(d);
    }
    return el('tr', {}, el('td', { textContent: i + 1 }), el('td', { textContent: r.name }), mst, code,
      el('td', { textContent: [r.serial, r.number && 'số ' + r.number].filter(Boolean).join(' ') }), st, act);
  }));
  const todo = rows.filter(r => ready(r) && r.status !== 'ok').length, ok = rows.filter(r => r.status === 'ok').length;
  $('#run').textContent = `Tra cứu ${todo} hoá đơn`; $('#run').disabled = running || !todo;
  $('#run').hidden = running; $('#stop').hidden = !running; $('#clear').hidden = running;
  $('#word').disabled = running || !printable().length;
  $('#count').textContent = `${rows.length} hoá đơn, đã chụp ${ok}`;
}
const printable = () => rows.filter(r => r.shot && (r.status === 'ok' || (opt.nf && r.status === 'nf')));

/* ---------- tra cứu ---------- */
class Halt extends Error {}
const check = () => { if (stopped) throw new Halt(); };
async function inject(tabId, frameIds) {
  await chrome.scripting.executeScript({ target: frameIds ? { tabId, frameIds } : { tabId, allFrames: true }, files: ['page.js'] });
}
async function call(tabId, frameId, fn, ...args) {
  const go = () => chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, args: [fn, args], func: (f, a) => window.__HICA ? { v: window.__HICA[f](...a) } : null });
  let [r] = await go();
  if (!r.result) { await inject(tabId, [frameId]); [r] = await go(); }
  return r.result?.v;
}
async function ensureWindow() {
  if (win) { try { await chrome.windows.get(win); await chrome.tabs.get(mainTab); return; } catch { win = null; } }
  const h = Math.min(screen.availHeight, 1400), w = Math.min(screen.availWidth, 1240);
  const at = { left: (screen.availLeft || 0) + Math.max(0, screen.availWidth - w), top: screen.availTop || 0 };
  const base = { url: 'about:blank', focused: true };
  const x = await chrome.windows.create({ ...base, ...at, width: w, height: h })
    .catch(() => chrome.windows.create({ ...base, width: w, height: h })).catch(() => chrome.windows.create(base));
  win = x.id; mainTab = x.tabs[0].id;
}
chrome.tabs.onCreated.addListener(t => { if (running && t.id !== mainTab && (t.openerTabId === mainTab || t.windowId === win)) extraTabs.push(t.id); });
async function closeExtras() { for (const t of extraTabs.splice(0)) await chrome.tabs.remove(t).catch(() => {}); }

async function openForm(row) {
  await chrome.tabs.update(mainTab, { url: opt.url, active: true });
  await sleep(400);
  let last = null;
  for (let t = 0; t < 40; t++) {
    check();
    const tab = await chrome.tabs.get(mainTab);
    if (tab.status === 'complete' || t > 12) {
      try {
        await inject(mainTab);
        const res = await chrome.scripting.executeScript({ target: { tabId: mainTab, allFrames: true }, args: [learned], func: s => window.__HICA?.probe(s) });
        last = res.find(r => r.result?.ok);
        if (last) return last.frameId;
      } catch (e) { last = e; if (t > 20 && /error page|Cannot access/i.test(e.message)) throw new Error('Không mở được trang tra cứu. Kiểm tra mạng rồi thử lại.'); }
    }
    await sleep(500);
  }
  return -1;
}
async function armAlert(frameId) {
  // Thông báo dạng alert() sẽ treo trang; ghi lại nội dung thay vì bật hộp thoại
  await chrome.scripting.executeScript({ target: { tabId: mainTab, frameIds: [frameId] }, world: 'MAIN', func: () => { window.alert = m => { document.documentElement.dataset.hicaAlert = String(m); }; } });
}
const stateOf = (tab, frame = 0) => call(tab, frame, 'state').catch(() => null);

// Đợi đến khi trang hiện kết quả. Trả về 'ok' | 'nf' | 'skip' | 'timeout' cùng tab chứa kết quả.
async function waitResult(base, frame, { human, manual, limit }) {
  const t0 = Date.now(); let prev = '', calm = 0, tries0 = base.tries;
  for (;;) {
    check(); await sleep(500);
    if (extraTabs.length && !manual) {
      const id = extraTabs.at(-1), t = await chrome.tabs.get(id).catch(() => null);
      if (t && t.status === 'complete' && t.url !== 'about:blank') return { kind: 'ok', tab: id };
      if (t) continue;
    }
    const s = await stateOf(mainTab, frame) || await stateOf(mainTab, 0);
    if (s?.action === 'skip') return { kind: 'skip', s };
    if (manual) {
      if (s?.action === 'capture') return { kind: 'ok', tab: extraTabs.at(-1) || mainTab, s };
      if (!await chrome.tabs.get(mainTab).catch(() => null)) return { kind: 'skip' };
      continue;
    }
    if (s && s.ready && !s.loading) {
      const moved = s.url.split('#')[0] !== base.url.split('#')[0];
      const good = s.big > base.big || s.len > base.len + 300 || (moved && s.len > 200);
      const bad = !s.capErr && (s.errs > base.errs || (s.alertMsg && !base.alertMsg));
      const sig = [s.url, s.big, s.len, s.errs].join('|');
      const acted = !human || s.tries > tries0 || good;
      if (acted && (good || bad)) { calm = sig === prev ? calm + 1 : 0; if (calm >= 2) return { kind: good ? 'ok' : 'nf', tab: mainTab, s }; }
      prev = sig;
    }
    if (Date.now() - t0 > limit) return { kind: 'timeout' };
  }
}
let lastShot = 0;
async function snap() { // trình duyệt giới hạn 2 lần chụp mỗi giây
  await sleep(Math.max(0, 600 - (Date.now() - lastShot))); lastShot = Date.now();
  return createImageBitmap(await (await fetch(await chrome.tabs.captureVisibleTab(win, { format: 'png' }))).blob());
}
async function capture(tab) {
  const t = await chrome.tabs.get(tab);
  if (t.windowId !== win) await chrome.tabs.move(tab, { windowId: win, index: -1 });
  await chrome.tabs.update(tab, { active: true });
  let info = null; try { info = await call(tab, 0, 'scrollInfo'); } catch { /* trình xem PDF: chụp nguyên khung */ }
  await sleep(opt.wait * 1000);
  const first = await snap(), W = first.width, H = first.height;
  const cv = el('canvas', { width: W, height: H });
  if (!info?.max) cv.getContext('2d').drawImage(first, 0, 0);
  else {
    const k = H / info.vh, page = info.bottom - info.top, max = Math.min(info.max, page * 5);
    cv.height = H + Math.round(max * k); const g = cv.getContext('2d');
    g.drawImage(first, 0, 0);
    const sx = info.left * k, sw = (info.right - info.left) * k;
    // Phần kéo dài thêm: tô nền hai bên theo hàng điểm ảnh sát đáy khung, tránh lặp nội dung nền
    g.drawImage(first, 0, info.bottom * k - 2, W, 1, 0, info.bottom * k, W, max * k);
    let shot = first;
    for (let y = 0; y < max;) {
      check();
      const got = await call(tab, 0, 'scrollTo', Math.min(y + page, max)); if (got <= y) break;
      await sleep(250); shot = await snap();
      const sy = info.top * k;
      g.drawImage(shot, sx, sy, sw, page * k, sx, sy + got * k, sw, page * k); y = got;
    }
    const b = Math.round(info.bottom * k); if (H - b > 1) g.drawImage(shot, 0, b, W, H - b, 0, b + max * k, W, H - b);
  }
  if (info) await call(tab, 0, 'restore');
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  return { blob, url: URL.createObjectURL(blob), w: cv.width, h: cv.height, at: new Date() };
}
async function lookup(row) {
  await closeExtras(); await ensureWindow();
  const inv = { mst: row.mst, code: row.code };
  const frame = await openForm(row);
  let res, base;
  if (frame >= 0) {
    await armAlert(frame);
    const f = await call(mainTab, frame, 'fill', inv, learned);
    if (f?.ok) {
      base = await stateOf(mainTab, frame);
      if (f.human) {
        await chrome.windows.update(win, { focused: true });
        await call(mainTab, frame, 'showBar', 'HICA đã điền sẵn thông tin. Bạn nhập mã xác nhận rồi nhấn Enter, HICA sẽ tự chụp kết quả.', inv, false);
        res = await waitResult(base, frame, { human: true, limit: 300000 });
      } else {
        await call(mainTab, frame, 'submit');
        res = await waitResult(base, frame, { limit: 25000 });
      }
    }
  }
  if (!res || res.kind === 'timeout') { // chưa tự làm được: người dùng làm một lần, HICA học theo
    await inject(mainTab, [0]).catch(() => { throw new Error('Không mở được trang tra cứu. Kiểm tra mạng rồi thử lại.'); });
    await call(mainTab, 0, 'manual', inv);
    await call(mainTab, 0, 'showBar', 'HICA chưa tự tra được hoá đơn này. Bạn điền và bấm xem trên trang, khi kết quả hiện ra thì bấm nút trắng.', inv, true);
    await chrome.windows.update(win, { focused: true });
    res = await waitResult(base || {}, 0, { manual: true });
    if (res.kind === 'ok' && res.s?.learn?.mst && res.s.learn.code) {
      learned = { ...res.s.learn, submit: res.s.lastClick }; await chrome.storage.local.set({ learned });
    }
  }
  if (res.kind === 'skip') { row.status = 'skip'; return; }
  row.shot = await capture(res.tab);
  row.status = res.kind; row.note = res.kind === 'nf' ? (res.s?.alertMsg || 'Trang báo không có hoá đơn khớp. Kiểm tra lại hai mã.') : '';
}
async function run(list) {
  if (running) return;
  running = true; stopped = false;
  const hosts = [new URL(opt.url).hostname];
  for (const h of hosts) for (const s of ['http', 'https']) await chrome.contentSettings?.popups.set({ primaryPattern: `${s}://${h}/*`, setting: 'allow' }).catch(() => {});
  let i = 0;
  for (const r of list) {
    say(`Đang tra ${++i}/${list.length}. Đừng đóng hoặc thu nhỏ cửa sổ tra cứu.`);
    r.status = 'run'; r.note = ''; r.shot = null; draw();
    try { await lookup(r); }
    catch (e) {
      if (e instanceof Halt || stopped) { r.status = 'new'; break; }
      console.error(e); r.status = 'err'; r.note = e.message;
    }
    draw(); await sleep(800);
  }
  running = false; await closeExtras().catch(() => {});
  if (win && !stopped) { await chrome.windows.remove(win).catch(() => {}); win = null; }
  const me = await chrome.tabs.getCurrent(); chrome.windows.update(me.windowId, { focused: true });
  const n = k => rows.filter(r => r.status === k).length, bad = n('nf') + n('skip') + n('err');
  say(stopped ? 'Đã dừng.' : `Xong. Đã chụp ${n('ok')} hoá đơn${bad ? `, ${bad} hoá đơn cần xem lại` : ''}.`); draw();
}

/* ---------- xuất Word ---------- */
export async function makeWord(list) {
  const D = window.docx, mm = x => Math.round(x * 56.6929), px = x => x * 96 / 25.4;
  const sections = [];
  for (const r of list) {
    const land = opt.orient === 'landscape' || (opt.orient === 'auto' && r.shot.w > r.shot.h * 1.05);
    const boxW = px((land ? 297 : 210) - 20), boxH = px((land ? 210 : 297) - 20 - (opt.cap ? 12 : 4));
    const k = Math.min(boxW / r.shot.w, boxH / r.shot.h);
    const kids = [new D.Paragraph({ alignment: 'center', spacing: { before: 0, after: 0 }, children: [
      new D.ImageRun({ type: 'png', data: await r.shot.blob.arrayBuffer(), transformation: { width: Math.floor(r.shot.w * k), height: Math.floor(r.shot.h * k) }, altText: { name: r.name, title: r.name, description: `Kết quả tra cứu ${r.name}` } })] })];
    if (opt.cap) kids.push(new D.Paragraph({ alignment: 'center', spacing: { before: 60, after: 0 }, children: [
      new D.TextRun({ text: `${r.name.length > 80 ? r.name.slice(0, 77) + '…' : r.name} | ${new URL(opt.url).hostname} | ${stamp(r.shot.at)}`, size: 16, font: 'Arial', color: '444444' })] }));
    sections.push({ properties: { type: D.SectionType.NEXT_PAGE, page: {
      size: { width: mm(210), height: mm(297), orientation: land ? D.PageOrientation.LANDSCAPE : D.PageOrientation.PORTRAIT },
      margin: { top: mm(10), bottom: mm(8), left: mm(10), right: mm(10), header: 0, footer: 0 } } }, children: kids });
  }
  return D.Packer.toBlob(new D.Document({ creator: 'HICA', title: 'Kết quả tra cứu hoá đơn', sections }));
}
function save(blob, name) { const a = el('a', { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }

/* ---------- giao diện ---------- */
$('#file').onchange = e => { addFiles(e.target.files).then(() => { e.target.value = ''; }); };
for (const t of ['dragover', 'drop']) addEventListener(t, e => e.preventDefault());
$('#drop').ondragover = () => $('#drop').classList.add('over');
$('#drop').ondragleave = () => $('#drop').classList.remove('over');
$('#drop').ondrop = e => { $('#drop').classList.remove('over'); addFiles(e.dataTransfer.files); };
$('#run').onclick = () => run(rows.filter(r => ready(r) && r.status !== 'ok'));
$('#stop').onclick = () => { stopped = true; say('Đang dừng…'); };
$('#clear').onclick = () => { if (!rows.some(r => r.shot) || confirm('Xoá toàn bộ danh sách và ảnh đã chụp?')) { rows = []; draw(); say(''); } };
$('#word').onclick = async () => {
  const l = printable(); say('Đang tạo file Word…');
  save(await makeWord(l), `HICA_KetQuaTraCuu_${fileStamp()}.docx`);
  const left = rows.length - l.length;
  say(`Đã tạo file Word ${l.length} trang.${left ? ` Còn ${left} hoá đơn chưa có trong file.` : ''}`);
};
$('#view button').onclick = () => $('#view').close();
const O = { url: '#o-url', orient: '#o-orient', wait: '#o-wait', cap: '#o-cap', nf: '#o-nf' };
for (const [k, s] of Object.entries(O)) {
  const e = $(s), chk = e.type === 'checkbox'; e[chk ? 'checked' : 'value'] = opt[k];
  e.onchange = () => {
    let v = chk ? e.checked : e.value;
    if (k === 'wait') v = Math.min(20, Math.max(0, +v || 0));
    if (k === 'url') { try { if (!/^https?:$/.test(new URL(v).protocol)) throw 0; } catch { v = DEF.url; } e.value = v; }
    opt[k] = v; chrome.storage.local.set({ opt }); draw();
  };
}
$('#forget').onclick = () => { learned = {}; chrome.storage.local.remove('learned'); say('Đã quên. Lần tra tới HICA sẽ tự dò lại.'); };
$('#diag').onclick = async () => {
  if (running) return;
  try {
    await ensureWindow();
    const t = await chrome.tabs.get(mainTab);
    if (!t.url?.startsWith('http')) { await chrome.tabs.update(mainTab, { url: opt.url }); await sleep(5000); }
    await inject(mainTab);
    const res = await chrome.scripting.executeScript({ target: { tabId: mainTab, allFrames: true }, func: () => window.__HICA.diagnose() });
    save(new Blob([JSON.stringify({ v: chrome.runtime.getManifest().version, ua: navigator.userAgent, frames: res.map(r => r.result) }, null, 1)], { type: 'text/plain' }), 'HICA_chan_doan.txt');
    say('Đã lưu HICA_chan_doan.txt.');
  } catch (e) { say('Không đọc được trang tra cứu: ' + e.message); }
};
addEventListener('beforeunload', e => { if (running || rows.some(r => r.shot)) e.preventDefault(); });
draw();
