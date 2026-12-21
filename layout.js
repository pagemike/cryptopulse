/* CryptoPulse – Flexibles Layout: Kacheln je Ansicht verschieben (Ziehen am Griff oder ▲/▼), Breite umschalten,
   einklappen, ausblenden. Anordnung wird je Ansicht lokal gespeichert. */
(function (root) {
  'use strict';
  const LS = 'cp_layout_v1', $ = id => document.getElementById(id);
  let L = {}, onLog = () => {};
  try { L = JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { L = {}; }
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(L)); } catch (e) { /* voll */ } };
  const containers = () => [...document.querySelectorAll('.panels[data-view]')];
  const panels = c => [...c.children].filter(x => x.matches('.card[data-panel]'));
  const titleOf = p => p.dataset.title || p.dataset.panel;
  const changed = () => { window.dispatchEvent(new Event('resize')); };

  function state(c) { const v = c.dataset.view; L[v] = L[v] || { order: [], size: {}, col: {}, hid: {} }; return L[v]; }
  function persist(c) { const s = state(c); s.order = panels(c).map(p => p.dataset.panel); panels(c).forEach(p => { const id = p.dataset.panel; s.size[id] = p.classList.contains('full') ? 'full' : 'half'; s.col[id] = p.classList.contains('collapsed'); s.hid[id] = p.classList.contains('phidden'); }); save(); }

  function apply(c) {
    const s = L[c.dataset.view]; if (!s) return;
    const byId = {}; panels(c).forEach(p => { byId[p.dataset.panel] = p; });
    (s.order || []).forEach(id => { if (byId[id]) c.appendChild(byId[id]); });
    panels(c).forEach(p => { const id = p.dataset.panel;
      if (s.size && s.size[id]) p.classList.toggle('full', s.size[id] === 'full');
      if (s.col) p.classList.toggle('collapsed', !!s.col[id]);
      if (s.hid) p.classList.toggle('phidden', !!s.hid[id]);
      sync(p); });
  }

  function sync(p) {
    const t = p.querySelector(':scope > .ptools'); if (!t) return;
    const col = p.classList.contains('collapsed');
    t.querySelector('[data-a=col]').textContent = col ? '+' : '–';
    t.querySelector('[data-a=col]').setAttribute('aria-label', (col ? 'Ausklappen: ' : 'Einklappen: ') + titleOf(p));
    t.querySelector('[data-a=col]').setAttribute('aria-expanded', String(!col));
    t.querySelector('[data-a=size]').textContent = p.classList.contains('full') ? '⇥⇤' : '⇤⇥';
  }

  function tools(p) {
    const t = document.createElement('div'); t.className = 'ptools'; const n = titleOf(p);
    t.innerHTML = '<button type="button" class="ph" data-a="drag" title="Ziehen zum Verschieben" aria-label="Verschieben: ' + n + ' (Pfeiltasten hoch/runter)">⠿</button>' +
      '<button type="button" data-a="up" title="Nach oben" aria-label="Nach oben: ' + n + '">▲</button><button type="button" data-a="down" title="Nach unten" aria-label="Nach unten: ' + n + '">▼</button>' +
      '<button type="button" data-a="size" title="Breite: halbe/volle Breite" aria-label="Breite umschalten: ' + n + '">⇤⇥</button>' +
      '<button type="button" data-a="col" title="Ein-/Ausklappen">–</button><button type="button" data-a="hide" title="Ausblenden (über „Layout“ wieder einblenden)" aria-label="Ausblenden: ' + n + '">×</button>';
    p.prepend(t);
  }

  function move(p, dir) {
    const c = p.parentNode, vis = panels(c).filter(x => !x.classList.contains('phidden')), i = vis.indexOf(p), j = i + dir;
    if (j < 0 || j >= vis.length) return;
    if (dir < 0) c.insertBefore(p, vis[j]); else c.insertBefore(p, vis[j].nextSibling);
    persist(c); changed();
  }

  function act(p, a) {
    const c = p.parentNode;
    if (a === 'up') move(p, -1); else if (a === 'down') move(p, 1);
    else if (a === 'size') { p.classList.toggle('full'); persist(c); changed(); }
    else if (a === 'col') { p.classList.toggle('collapsed'); persist(c); changed(); }
    else if (a === 'hide') { p.classList.add('phidden'); persist(c); changed(); onLog('Kachel ausgeblendet: ' + titleOf(p) + ' – über „Layout“ wieder einblenden'); }
    sync(p); renderMenu();
  }

  // Ziehen mit Zeiger (Maus/Touch/Stift)
  let drag = null;
  function startDrag(p, ev) {
    ev.preventDefault();
    drag = { p, c: p.parentNode }; p.classList.add('dragging'); document.body.classList.add('dragmode'); document.documentElement.style.overflowAnchor = 'none';
    try { ev.target.setPointerCapture(ev.pointerId); } catch (e) { /* egal */ }
    drag.raf = requestAnimationFrame(autoScroll);
  }
  function onMove(ev) { if (!drag) return; drag.x = ev.clientX; drag.y = ev.clientY; place(); }
  // Automatisch scrollen, wenn die Kachel an den oberen/unteren Fensterrand gezogen wird
  // zeitbasiert (px/s), damit die Geschwindigkeit unabhängig von Bildrate/Rechnerleistung ist
  function autoScroll(t) {
    if (!drag) return;
    const dt = drag.t ? Math.min(0.1, (t - drag.t) / 1000) : 0; drag.t = t;
    const m = 80, y = drag.y;
    if (y !== undefined && dt > 0) {
      const depth = y < m ? -(m - y) / m : y > innerHeight - m ? (y - innerHeight + m) / m : 0; // -1..1
      const v = Math.sign(depth) * Math.min(1, Math.abs(depth)) * 1400 * dt;
      if (v) { window.scrollBy(0, v); place(); }
    }
    drag.raf = requestAnimationFrame(autoScroll);
  }
  function place() {
    if (!drag || drag.y === undefined) return;
    const ev = { clientX: drag.x, clientY: drag.y };
    // elementsFromPoint: findet die Kachel auch unter der schwebenden Navigationsleiste
    let tgt = null;
    for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) { const c = el.closest && el.closest('.card[data-panel]'); if (c) { tgt = c; break; } }
    if (!tgt) { // über Kopfzeile/Navigation: an Anfang bzw. Ende setzen
      const vis = [...drag.c.children].filter(x => x.matches('.card[data-panel]') && x.offsetParent);
      if (!vis.length) return;
      const first = vis[0], last = vis[vis.length - 1], d0 = drag.p.getBoundingClientRect().top;
      if (ev.clientY < first.getBoundingClientRect().top && first !== drag.p) drag.c.insertBefore(drag.p, first);
      else if (ev.clientY > last.getBoundingClientRect().bottom && last !== drag.p) drag.c.insertBefore(drag.p, last.nextSibling);
      else return;
      const sh = drag.p.getBoundingClientRect().top - d0; if (sh) window.scrollBy(0, sh); return;
    }
    if (tgt === drag.p || tgt.parentNode !== drag.c) return;
    const r = tgt.getBoundingClientRect(), d = drag.p.getBoundingClientRect();
    const after = !!(drag.p.compareDocumentPosition(tgt) & Node.DOCUMENT_POSITION_FOLLOWING);
    const sameRow = Math.abs(r.top - d.top) < 8;
    let ok;
    if (sameRow) ok = after ? ev.clientX > r.left + Math.min(r.width, d.width) * 0.35 : ev.clientX < r.right - Math.min(r.width, d.width) * 0.35;
    // Hysterese: erst tauschen, wenn der Zeiger nach dem Tausch auf der gezogenen Kachel liegt (kein Flattern, auch bei hohen Kacheln)
    else ok = after ? ev.clientY > Math.min(r.bottom - d.height, r.top + r.height * 0.5) : ev.clientY < Math.max(r.top + d.height, r.top + r.height * 0.5);
    if (!ok) return;
    // Gezogene Kachel bleibt unter dem Zeiger (statt Browser-Scrollverankerung, die sonst zurückspringt)
    const before = d.top; drag.c.insertBefore(drag.p, after ? tgt.nextSibling : tgt);
    const shift = drag.p.getBoundingClientRect().top - before; if (shift) window.scrollBy(0, shift);
  }
  function endDrag() { if (!drag) return; cancelAnimationFrame(drag.raf); drag.p.classList.remove('dragging'); document.body.classList.remove('dragmode'); document.documentElement.style.overflowAnchor = ''; persist(drag.c); drag = null; changed(); }

  function renderMenu() {
    const m = $('layMenu'); if (!m) return;
    const view = document.querySelector('.view.on'), c = view && view.querySelector('.panels[data-view]');
    const list = $('layList');
    if (!c) { list.innerHTML = '<p class="note">Diese Ansicht hat kein anpassbares Layout.</p>'; return; }
    list.innerHTML = panels(c).map(p => '<label class="laychk"><input type="checkbox" data-id="' + p.dataset.panel + '"' + (p.classList.contains('phidden') ? '' : ' checked') + '> ' + titleOf(p) + '</label>').join('');
  }

  function reset() {
    const view = document.querySelector('.view.on'), c = view && view.querySelector('.panels[data-view]'); if (!c) return;
    delete L[c.dataset.view]; save();
    const def = (c.dataset.default || '').split(','), byId = {}; panels(c).forEach(p => { byId[p.dataset.panel] = p; });
    def.forEach(id => { if (byId[id]) c.appendChild(byId[id]); });
    panels(c).forEach(p => { p.classList.remove('collapsed', 'phidden'); p.classList.toggle('full', p.dataset.size === 'full'); sync(p); });
    renderMenu(); changed(); onLog('Layout zurückgesetzt: ' + c.dataset.view);
  }

  function init(opts) {
    onLog = (opts && opts.log) || onLog;
    containers().forEach(c => {
      c.dataset.default = panels(c).map(p => p.dataset.panel).join(',');
      panels(c).forEach(p => { p.classList.toggle('full', p.dataset.size === 'full'); tools(p); });
      apply(c);
      c.addEventListener('click', ev => { const b = ev.target.closest('.ptools button'); if (!b || b.dataset.a === 'drag') return; act(b.closest('.card[data-panel]'), b.dataset.a); });
      c.addEventListener('pointerdown', ev => { const h = ev.target.closest('.ptools .ph'); if (h) startDrag(h.closest('.card[data-panel]'), ev); });
      c.addEventListener('keydown', ev => { const h = ev.target.closest('.ptools .ph'); if (!h) return; const p = h.closest('.card[data-panel]');
        if (ev.key === 'ArrowUp' || ev.key === 'ArrowLeft') { ev.preventDefault(); move(p, -1); h.focus(); } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowRight') { ev.preventDefault(); move(p, 1); h.focus(); } });
    });
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', endDrag); window.addEventListener('pointercancel', endDrag);
    $('layBtn').addEventListener('click', () => { const m = $('layMenu'), open = m.hidden; m.hidden = !open; $('layBtn').setAttribute('aria-expanded', String(open)); if (open) renderMenu(); });
    document.addEventListener('click', ev => { const m = $('layMenu'); if (!m.hidden && !ev.target.closest('#layMenu') && !ev.target.closest('#layBtn')) { m.hidden = true; $('layBtn').setAttribute('aria-expanded', 'false'); } });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('layMenu').hidden) { $('layMenu').hidden = true; $('layBtn').focus(); } });
    $('layList').addEventListener('change', ev => { const cb = ev.target.closest('input[data-id]'); if (!cb) return; const p = document.querySelector('.view.on .card[data-panel="' + cb.dataset.id + '"]'); if (!p) return; p.classList.toggle('phidden', !cb.checked); persist(p.parentNode); changed(); });
    $('layEdit').addEventListener('change', ev => { document.body.classList.toggle('editlayout', ev.target.checked); });
    $('layReset').addEventListener('click', reset);
    $('layCollapse').addEventListener('click', () => { const c = document.querySelector('.view.on .panels[data-view]'); if (!c) return; const all = panels(c).every(p => p.classList.contains('collapsed')); panels(c).forEach(p => { p.classList.toggle('collapsed', !all); sync(p); }); persist(c); changed(); });
  }

  root.CPLayout = { init, renderMenu };
})(this);
