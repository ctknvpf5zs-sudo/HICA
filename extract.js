// Tách mã số thuế bên bán, số bảo mật, ký hiệu, số hoá đơn từ XML hoặc văn bản.

// Bỏ dấu tiếng Việt, giữ nguyên độ dài chuỗi để còn đối chiếu vị trí.
export function plain(s) {
  return Array.from(s.normalize('NFC'), c => {
    if (c === 'đ' || c === 'Đ') return 'd';
    const b = c.normalize('NFD')[0];
    const l = b.toLowerCase();
    return (l.length === c.length ? l : c);
  }).join('');
}
const key = s => plain(s || '').replace(/[^a-z0-9]/g, '');

export const cleanMst = s => (s || '').replace(/[^\d-]/g, '');

// Số kiểm tra của MST 10 số (hoặc 13 số của chi nhánh)
export function mstLooksValid(mst) {
  const d = mst.replace(/\D/g, '');
  if (d.length === 12) return true;
  if (d.length !== 10 && d.length !== 13) return false;
  const w = [31, 29, 23, 19, 17, 13, 7, 5, 3];
  const sum = w.reduce((a, x, i) => a + x * +d[i], 0);
  return 10 - (sum % 11) === +d[9];
}

const CODE_KEY = /^(so|ma)?baomat|sobaomat|mabaomat|^sbm(at)?$|securitycode|^matracuu|masobimat|^mabimat/;

export function fromXml(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('File XML bị lỗi, không đọc được');
  const all = [...doc.getElementsByTagName('*')];
  const leaf = all.filter(e => !e.children.length);
  const inside = (e, name) => { for (let p = e.parentElement; p; p = p.parentElement) if (p.localName === name) return true; return false; };
  const val = e => (e ? e.textContent.trim() : '');
  const byName = (...names) => leaf.find(e => names.includes(e.localName.toLowerCase()) && val(e));

  const mst = val(leaf.find(e => e.localName === 'MST' && inside(e, 'NBan'))) ||
              val(byName('sellertaxcode', 'mstnban', 'mstnguoiban'));
  let code = '';
  // Thông tin mở rộng: <TTin><TTruong>tên</TTruong><DLieu>giá trị</DLieu></TTin>
  const extras = all.filter(e => e.localName === 'TTin').map(t => {
    const g = n => val([...t.children].find(c => c.localName === n));
    return [key(g('TTruong')), g('DLieu')];
  }).filter(x => x[1]);
  const rank = k => /baomat|^sbm/.test(k) ? 0 : 1;
  const hits = extras.concat(leaf.map(e => [key(e.localName), val(e)]))
    .filter(([k, v]) => CODE_KEY.test(k) && v && v.length <= 60)
    .sort((a, b) => rank(a[0]) - rank(b[0]));
  if (hits.length) code = hits[0][1];
  return {
    mst: cleanMst(mst), code,
    serial: (val(byName('khmshdon')) + val(byName('khhdon'))) || val(byName('invoiceseries')),
    number: val(byName('shdon', 'invoicenumber')),
    mobifone: /mobifone|0100686209/i.test(xmlText) || hits.some(h => rank(h[0]) === 0)
  };
}

export function fromText(raw, ocr = false) {
  const text = raw.normalize('NFC');
  const p = plain(text);
  const digits = ocr ? '[0-9oil]' : '\\d';
  const num = `${digits}(?:[ .]?${digits}){9}(?:\\s?-\\s?${digits}(?:\\s?${digits}){2}|${digits}{2,3})?(?![0-9])`;
  const label = l => new RegExp(`(?:${l})[^0-9\\n]{0,45}?\\s*(${num})`, 'g');
  const fix = s => cleanMst(ocr ? s.replace(/o/g, '0').replace(/[il]/g, '1') : s);
  const pick = re => [...p.matchAll(re)].map(m => fix(m[1]));
  // "Mã đơn vị" ở dòng hướng dẫn tra cứu là thứ trang web cần, nên ưu tiên trước
  const cands = [...pick(label('ma don vi')), ...pick(label('ma so thue|\\bmst\\b|tax code'))];
  const mst = cands.find(mstLooksValid) || cands[0] || '';

  let code = '', labelHit = '';
  const reCode = /(so bao mat|ma so bao mat|ma so bi mat|ma bao mat|security code|ma tra cuu(?: hoa don)?)\s*(?:\([^)\n]{0,40}\)?)?\s*([:.;\-]?)\s*([a-z0-9][a-z0-9_-]{3,59})/g;
  const cc = [];
  for (const m of p.matchAll(reCode)) {
    const end = m.index + m[0].length, tok = text.slice(end - m[3].length, end);
    const colon = m[2] ? 2 : 0, odd = /\d/.test(tok) || tok === tok.toUpperCase() ? 2 : 0;
    if (!colon && !odd) continue;
    cc.push({ s: colon + odd + (m[1].includes('tra cuu') ? 0 : 1), tok, label: m[1] });
  }
  cc.sort((a, b) => b.s - a.s);
  if (cc.length && cc[0].s >= 3) { code = cc[0].tok; labelHit = cc[0].label; }
  const ser = p.match(/ky hieu[^:\n]{0,40}:?\s*([1-9]?\s?[ck]\s?\d{2}\s?[a-z]{3})\b/);
  const no = p.match(/\bso(?: hoa don)?\s*(?:\([^)\n]{0,20}\))?\s*:\s*(\d{1,8})\b/);
  return {
    mst, code,
    serial: ser ? ser[1].replace(/\s/g, '').toUpperCase() : '',
    number: no ? no[1] : '',
    mobifone: /mobifone/.test(p) || /bao mat/.test(labelHit)
  };
}
