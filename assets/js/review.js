/* CS 복습 횟수 체크: 브라우저 localStorage에 저장한다. 저장 키는 글 파일명에서 날짜를 뺀 slug라서 날짜가 바뀌어도 기록이 유지된다. */
(() => {
  'use strict';

  const STORAGE_KEY = 'csReview.v1';
  const MAX_REVIEWS = 5;
  // n회 복습한 뒤 다음 복습까지의 간격(일). 인덱스 0은 1회 복습 직후.
  const GAPS = [3, 7, 14, 30];

  const pad = n => String(n).padStart(2, '0');
  const fmt = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const today = () => fmt(new Date());
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return fmt(d); };
  const isDateString = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

  function sanitize(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(slug => {
      const dates = raw[slug] && raw[slug].dates;
      if (!Array.isArray(dates)) return;
      const clean = dates.filter(isDateString).slice(0, MAX_REVIEWS);
      if (clean.length) out[slug] = { dates: clean };
    });
    return out;
  }

  function load() {
    try { return sanitize(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')); }
    catch (e) { return {}; }
  }

  function save(data) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); return true; }
    catch (e) { return false; }
  }

  function datesOf(data, slug) { return data[slug] ? data[slug].dates : []; }

  // 체크는 순서대로만 가능하다: 다음 회차를 체크하거나, 마지막으로 체크한 회차를 해제한다.
  function toggle(slug, index) {
    const data = load();
    const dates = datesOf(data, slug).slice();
    if (index === dates.length + 1 && index <= MAX_REVIEWS) dates.push(today());
    else if (index === dates.length) dates.pop();
    else return data;
    const next = Object.assign({}, data);
    if (dates.length) next[slug] = { dates }; else delete next[slug];
    save(next);
    return next;
  }

  function summarize(dates) {
    const count = dates.length;
    const last = count ? dates[count - 1] : null;
    let next = null;
    if (count === 0) next = today();
    else if (count < MAX_REVIEWS) next = addDays(last, GAPS[count - 1]);
    const done = count >= MAX_REVIEWS;
    const due = !done && next !== null && next <= today();
    return { count, last, next, done, due };
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderBoxes(container, slug, onChange) {
    const data = load();
    const dates = datesOf(data, slug);
    container.textContent = '';
    for (let i = 1; i <= MAX_REVIEWS; i++) {
      const label = el('label', 'review-check' + (i <= dates.length ? ' is-done' : ''));
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = i <= dates.length;
      input.disabled = !(i === dates.length + 1 || i === dates.length);
      input.setAttribute('aria-label', i + '회차 복습' + (dates[i - 1] ? ' (' + dates[i - 1] + ')' : ''));
      input.addEventListener('change', () => {
        toggle(slug, i);
        renderBoxes(container, slug, onChange);
        if (onChange) onChange();
      });
      label.appendChild(input);
      label.appendChild(el('span', 'review-check-n', String(i)));
      if (dates[i - 1]) label.title = dates[i - 1];
      container.appendChild(label);
    }
  }

  function statusText(s) {
    if (s.done) return '복습 완료 (마지막 ' + s.last + ')';
    if (s.count === 0) return '아직 복습하지 않았습니다. 지금 시작하세요.';
    return '복습 ' + s.count + '회 · 마지막 ' + s.last + ' · 다음 복습 ' + s.next + (s.due ? ' (복습할 차례)' : '');
  }

  function initPostBox() {
    const box = document.querySelector('[data-review-slug]');
    if (!box) return;
    const slug = box.getAttribute('data-review-slug');
    const boxes = box.querySelector('.review-boxes');
    const meta = box.querySelector('.review-meta');
    const refresh = () => { meta.textContent = statusText(summarize(datesOf(load(), slug))); };
    renderBoxes(boxes, slug, refresh);
    refresh();
  }

  function exportData() {
    const blob = new Blob([JSON.stringify({ version: 1, exportedAt: today(), data: load() }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cs-review-' + today() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // 가져오기: 같은 글은 복습 기록이 더 긴 쪽을 남긴다. 기록을 지우지 않는다.
  function importData(text) {
    const parsed = JSON.parse(text);
    const incoming = sanitize(parsed && parsed.data ? parsed.data : parsed);
    const current = load();
    const merged = Object.assign({}, current);
    Object.keys(incoming).forEach(slug => {
      if (!merged[slug] || incoming[slug].dates.length > merged[slug].dates.length) merged[slug] = incoming[slug];
    });
    if (!save(merged)) throw new Error('저장하지 못했습니다.');
    return Object.keys(incoming).length;
  }

  window.CSReview = { load, toggle, summarize, renderBoxes, exportData, importData, today, MAX_REVIEWS };
  document.addEventListener('DOMContentLoaded', initPostBox);
})();
