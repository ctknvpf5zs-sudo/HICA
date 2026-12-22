// Chạy trong trang tra cứu: tìm ô nhập, điền, bấm nút, nhận biết kết quả.
(() => {
  if (window.__HICA) return;
  const plain = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
  const visible = e => {
    if (!e || !e.isConnected) return false;
    const r = e.getBoundingClientRect(), c = getComputedStyle(e);
    return r.width > 3 && r.height > 3 && c.visibility !== 'hidden' && c.display !== 'none' && +c.opacity > 0.05;
  };
  const inputs = () => [...document.querySelectorAll('input,textarea')].filter(e =>
    !['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'image'].includes(e.type) && !e.disabled && !e.readOnly);
  const textFields = () => inputs().filter(visible);

  function describe(el) {
    let near = '';
    if (el.id) near += ' ' + [...document.querySelectorAll('label')].filter(l => l.htmlFor === el.id).map(l => l.textContent).join(' ');
    const lab = el.closest('label'); if (lab) near += ' ' + lab.textContent;
    if (!near.trim()) {
      for (let p = el, i = 0; p.parentElement && i < 4; i++) {
        const prev = p.previousElementSibling;
        if (prev && !prev.querySelector('input') && prev.tagName !== 'INPUT' && prev.textContent.trim() && prev.textContent.length < 90) { near += ' ' + prev.textContent; break; }
        p = p.parentElement;
        if (inputs().filter(x => p.contains(x)).length > 1) break;
      }
    }
    const own = [el.placeholder, el.name, el.id, el.title, el.getAttribute('aria-label'), el.getAttribute('formcontrolname'), el.getAttribute('data-original-title')].join(' ');
    return plain(own + ' ' + near);
  }
  const RULES = {
    mst: [[/ma so thue|masothue|\bmst|mst\b|_mst|ma ?don ?vi|tax_?code|taxcode/, 3], [/nguoi mua|ben mua|buyer/, -4]],
    code: [[/so ?bao ?mat|sobaomat|\bsbm/, 5], [/ma ?tra ?cuu|matracuu|securit|bi ?mat/, 3], [/ma ?bao ?mat/, 2], [/captcha|xac (nhan|thuc)|kiem tra/, -5], [/mat khau|password/, -5]],
    captcha: [[/captcha|ma xac (nhan|thuc)|ma kiem tra|maxacnhan|maxacthuc|nhap (ma|ky tu) (ben|trong|hien)/, 4]]
  };
  const score = (el, k) => { const d = describe(el); return RULES[k].reduce((a, [re, n]) => a + (re.test(d) ? n : 0), 0); };
  const best = (k, not = []) => textFields().filter(e => !not.includes(e)).map(e => [score(e, k), e]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0])[0]?.[1];
  const q = s => { try { const e = s && document.querySelector(s); return visible(e) ? e : null; } catch { return null; } };

  function findButton(codeEl, saved) {
    const s = q(saved); if (s) return s;
    const y0 = codeEl.getBoundingClientRect().bottom, form = codeEl.closest('form');
    return [...document.querySelectorAll('button,input[type=submit],input[type=button],input[type=image],a,[role=button],[onclick],.btn,.button')]
      .filter(e => visible(e) && !e.closest('[data-hica]'))
      .map(e => {
        const t = plain(e.innerText || e.value || e.title || '');
        if (t.length > 40) return null;
        let v = /xem hoa don/.test(t) ? 6 : /^(tra cuu|tim kiem|tim|xem|search)$/.test(t) ? 5 : /tra cuu|tim kiem|xem/.test(t) ? 3 : e.type === 'submit' ? 2 : 0;
        if (!v) return null;
        if (form && form.contains(e)) v += 3;
        if (/BUTTON|INPUT/.test(e.tagName)) v += 1;
        const dy = e.getBoundingClientRect().top - y0;
        if (dy < -80) v -= 4;
        return [v - Math.min(Math.abs(dy) / 300, 3), e];
      }).filter(Boolean).sort((a, b) => b[0] - a[0])[0]?.[1];
  }
  function fields(saved = {}) {
    const code = q(saved.code) || best('code');
    const captcha = best('captcha', [code]);
    const mst = q(saved.mst) || best('mst', [code, captcha]);
    return { mst, code, captcha };
  }
  function openCodeTab() {
    const t = [...document.querySelectorAll('a,button,li,label,[role=tab],input[type=radio],span')]
      .filter(e => visible(e) && !e.closest('[data-hica]'))
      .find(e => { const s = plain(e.innerText); return s.length < 60 && /so bao mat|ma tra cuu/.test(s); });
    if (t) t.click();
    return !!t;
  }
  function setVal(el, v) {
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: v }));
    for (const t of ['keydown', 'keyup']) el.dispatchEvent(new KeyboardEvent(t, { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }
  const robotFrame = () => [...document.querySelectorAll('iframe')].some(f => visible(f) && /recaptcha\/(api2|enterprise)\/anchor|hcaptcha|turnstile/.test(f.src) && f.getBoundingClientRect().height > 50 && !/size=invisible/.test(f.src));

  function cssPath(el) {
    if (el.id && !/\d{4,}/.test(el.id)) return '#' + CSS.escape(el.id);
    if (el.name) return `${el.tagName.toLowerCase()}[name="${CSS.escape(el.name)}"]`;
    const parts = [];
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      const same = [...e.parentElement.children].filter(x => x.tagName === e.tagName);
      parts.unshift(e.tagName.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ''));
    }
    return 'body > ' + parts.join(' > ');
  }

  let bar, action = '', learn = {}, lastClick = null, manual = null, submitBtn = null, tries = 0;
  document.addEventListener('click', e => {
    if (!e.isTrusted || e.target.closest?.('[data-hica]')) return;
    const b = e.target.closest?.('button,input[type=submit],input[type=button],a,[role=button],[onclick],.btn');
    if (b) { lastClick = cssPath(b); tries++; }
  }, true);
  document.addEventListener('input', e => {
    if (!manual || !e.isTrusted) return;
    const v = e.target.value?.trim();
    if (v && v === manual.mst) learn.mst = cssPath(e.target);
    if (v && v === manual.code) learn.code = cssPath(e.target);
  }, true);

  function hideBar() { bar?.remove(); bar = null; }
  function showBar(msg, inv, buttons) {
    hideBar(); action = '';
    bar = document.createElement('div'); bar.dataset.hica = '1';
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647';
    const s = bar.attachShadow({ mode: 'open' });
    s.innerHTML = `<style>
      div{font:15px/1.45 "Segoe UI",Arial,sans-serif;background:#003f3d;color:#fff;padding:12px 18px;display:flex;gap:10px 14px;flex-wrap:wrap;align-items:center}
      p{margin:0;flex:1 1 340px} button{font:600 14px "Segoe UI",Arial;padding:8px 14px;border-radius:6px;border:1px solid #7fb5b2;background:transparent;color:#fff;cursor:pointer}
      button.m{background:#ffc62f;border-color:#ffc62f;color:#002e2c}</style><div><p></p></div>`;
    const d = s.querySelector('div'); s.querySelector('p').textContent = msg;
    const add = (t, f, m) => { const b = document.createElement('button'); b.textContent = t; if (m) b.className = 'm'; b.onclick = () => f(b); d.append(b); };
    if (buttons) {
      for (const [n, v] of [['MST', inv.mst], ['số bảo mật', inv.code]])
        add(`Chép ${n}: ${v}`, async b => { await navigator.clipboard.writeText(v).catch(() => {}); b.style.background = '#1d6b68'; });
      add('Chụp kết quả này', () => action = 'capture', true);
    }
    add('Bỏ qua hoá đơn này', () => action = 'skip');
    document.documentElement.append(bar);
  }

  const NOTFOUND = /khong (tim thay|ton tai|hop le|dung|chinh xac|co (du lieu|hoa don|thong tin))|chua (ton tai|co hoa don)|sai (ma|so|thong tin)|not found/g;
  function state() {
    const text = plain(document.body?.innerText);
    const big = [...document.querySelectorAll('iframe,embed,object,canvas,img')].filter(e => {
      if (!visible(e)) return false; const r = e.getBoundingClientRect(); return r.width >= 320 && r.height >= 280;
    }).length;
    const loading = [...document.querySelectorAll('[class*=loading i],[class*=spinner i],[class*=blockui i],[id*=loading i]')].some(e => visible(e) && !e.closest('[data-hica]'));
    const alertMsg = document.documentElement.dataset.hicaAlert || '';
    const errs = (text.match(NOTFOUND) || []).length;
    const lines = (document.body?.innerText || '').split('\n').concat(alertMsg).map(plain);
    const cap = lines.some(l => /(captcha|ma xac (nhan|thuc)|ma kiem tra).{0,20}(sai|khong (dung|hop le|chinh xac|khop)|het han)|(sai|khong dung).{0,10}(captcha|ma xac (nhan|thuc))/.test(l));
    return { url: location.href, ready: document.readyState === 'complete', len: text.length, big, loading, errs, alertMsg, capErr: cap, action, learn, lastClick, tries };
  }

  let scroller = null, fixedEls = [], css = null;
  window.__HICA = {
    probe(saved) {
      let f = fields(saved);
      if (!f.code) { openCodeTab(); f = fields(saved); }
      return { ok: !!(f.mst && f.code), n: textFields().length, captcha: !!f.captcha || robotFrame() };
    },
    fill(inv, saved) {
      const f = fields(saved);
      if (!f.mst || !f.code) return { ok: false };
      setVal(f.mst, inv.mst); setVal(f.code, inv.code);
      submitBtn = findButton(f.code, saved?.submit);
      if (!submitBtn) return { ok: false };
      const human = !!f.captcha || robotFrame();
      if (f.captcha) {
        f.captcha.focus();
        f.captcha.addEventListener('keydown', e => {
          if (e.key !== 'Enter' || !e.isTrusted) return;
          const n = tries; setTimeout(() => { if (tries === n) { tries++; submitBtn.click(); } }, 250);
        });
      }
      return { ok: true, human, stuck: f.mst.value.trim() !== inv.mst || f.code.value.trim() !== inv.code };
    },
    submit() { submitBtn?.click(); return true; },
    state, showBar, hideBar,
    manual(inv) { manual = inv; },
    scrollInfo() {
      hideBar(); document.activeElement?.blur?.();
      css = document.createElement('style'); css.textContent = '*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}';
      document.head?.append(css);
      const vh = innerHeight, vw = innerWidth;
      const c = [...document.querySelectorAll('body *')].filter(e => {
        if (e.scrollHeight - e.clientHeight < 40 || e.clientHeight < 200 || e.clientWidth < 300) return false;
        if (!/auto|scroll|overlay/.test(getComputedStyle(e).overflowY) || !visible(e)) return false;
        const r = e.getBoundingClientRect();
        const x = Math.min(vw - 2, Math.max(1, (r.left + r.right) / 2)), y = (Math.max(0, r.top) + Math.min(vh, r.bottom)) / 2;
        const top = document.elementFromPoint(x, y); return top && e.contains(top);
      }).sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0];
      const modalOpen = [...document.querySelectorAll('[role=dialog],[class*=modal i],[class*=dialog i],[class*=popup i]')].some(e => visible(e) && getComputedStyle(e).position === 'fixed');
      const doc = document.scrollingElement;
      if (c) scroller = c; else if (!modalOpen && doc.scrollHeight - vh > 8) scroller = doc; else scroller = null;
      if (!scroller) return { vh, steps: 0 };
      scroller.style.scrollBehavior = 'auto'; scroller.scrollTop = 0;
      const isDoc = scroller === doc, r = scroller.getBoundingClientRect();
      const top = isDoc ? 0 : Math.max(0, r.top), bottom = isDoc ? vh : Math.min(vh, r.bottom);
      return { vh, vw, left: isDoc ? 0 : Math.max(0, r.left), right: isDoc ? vw : Math.min(vw, r.right), top, bottom, max: scroller.scrollHeight - scroller.clientHeight, isDoc };
    },
    scrollTo(y) {
      if (y > 0 && scroller === document.scrollingElement && !fixedEls.length)
        for (const e of document.querySelectorAll('body *')) if (/fixed|sticky/.test(getComputedStyle(e).position)) { fixedEls.push([e, e.style.visibility]); e.style.visibility = 'hidden'; }
      scroller.scrollTop = y; return scroller.scrollTop;
    },
    restore() { css?.remove(); fixedEls.forEach(([e, v]) => e.style.visibility = v); fixedEls = []; if (scroller) scroller.scrollTop = 0; },
    // Cấu trúc trang để chỉnh HICA; không ghi nội dung đã nhập hay nội dung hoá đơn
    diagnose() {
      const box = e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); };
      return {
        host: location.host + location.pathname, view: innerWidth + 'x' + innerHeight,
        inputs: [...document.querySelectorAll('input,select,textarea')].map(e => ({ tag: e.tagName, type: e.type, id: e.id, name: e.name, ph: e.placeholder, desc: describe(e).slice(0, 120), vis: visible(e), box: box(e) })),
        buttons: [...document.querySelectorAll('button,a,[role=button],[role=tab],input[type=submit],input[type=button]')].filter(visible).slice(0, 80).map(e => ({ tag: e.tagName, id: e.id, cls: String(e.className).slice(0, 80), text: (e.innerText || e.value || '').trim().slice(0, 50), box: box(e) })),
        frames: [...document.querySelectorAll('iframe,embed,object,canvas')].map(e => ({ tag: e.tagName, id: e.id, cls: String(e.className).slice(0, 80), src: String(e.src || e.data || '').split('?')[0].slice(0, 120), vis: visible(e), box: box(e) })),
        dialogs: [...document.querySelectorAll('[role=dialog],[class*=modal i],[class*=popup i],[class*=window i]')].filter(visible).slice(0, 20).map(e => ({ tag: e.tagName, id: e.id, cls: String(e.className).slice(0, 80), box: box(e) }))
      };
    }
  };
})();
