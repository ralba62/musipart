// Musipart – mode conducteur : interface
import * as pdfjsLib from './lib/pdfjs/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('lib/pdfjs/pdf.worker.min.mjs', location.href).href;

const C = window.Conducteur;
const $ = s => document.querySelector(s);
const WIDTH = 1654;                       // largeur de travail : A4 à 200 points par pouce
const LIB = new URL('lib/', location.href).href;

let pages = [];   // { w, h, staves:[{top,bot,inst}], g, ink } — g et ink sont gardés compressés (voir newPage)
let parts = [];   // { name, label (image), on }
let cur = 0;

function progress(done, total, msg) {
  $('#progress').style.width = (100 * done / total).toFixed(1) + '%';
  $('#status').textContent = msg;
}
const tick = () => new Promise(r => setTimeout(r));
// Le navigateur tarde à libérer les images : on les vide dès qu'elles ne servent plus
const release = c => { c.width = c.height = 0; };

// ---------- Images ----------
function toCanvas(g, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'), img = ctx.createImageData(w, h);
  for (let i = 0; i < g.length; i++) { img.data[4 * i] = img.data[4 * i + 1] = img.data[4 * i + 2] = g[i]; img.data[4 * i + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return c;
}
function toGray(c) {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, g = new Uint8Array(c.width * c.height);
  for (let i = 0; i < g.length; i++) g[i] = (299 * d[4 * i] + 587 * d[4 * i + 1] + 114 * d[4 * i + 2]) / 1000;
  return g;
}

// ---------- Mémoire ----------
// Un conducteur de 70 pages ne tient pas en mémoire tel quel : les pages sont compressées (suites de valeurs
// identiques) et seules les dernières utilisées sont gardées en clair.
function pack(a) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (!i || a[i] !== a[i - 1]) n++;
  const values = new a.constructor(n), ends = new Uint32Array(n);
  for (let i = 0, j = -1; i < a.length; i++) { if (!i || a[i] !== a[i - 1]) values[++j] = a[i]; ends[j] = i + 1; }
  return { values, ends, length: a.length };
}
function unpack(z) {
  const a = new z.values.constructor(z.length);
  for (let j = 0, i = 0; j < z.ends.length; j++) { a.fill(z.values[j], i, z.ends[j]); i = z.ends[j]; }
  return a;
}
const recent = new Map();             // page -> { g, ink } en clair
function open(p) {
  let c = recent.get(p);
  if (c) recent.delete(p);
  else c = { g: unpack(p.zg), ink: p.zink && { ...p.zink, lab: unpack(p.zink.lab), geo: unpack(p.zink.geo) } };
  recent.set(p, c);
  if (recent.size > 3) recent.delete(recent.keys().next().value);
  return c;
}
function newPage(g, w, h, staves) {
  const p = { w, h, staves, zg: pack(g), zink: null };
  Object.defineProperty(p, 'g', { get: () => open(p).g });
  Object.defineProperty(p, 'ink', {
    get: () => open(p).ink,
    set: v => { open(p).ink = v; p.zink = v && { ...v, lab: pack(v.lab), geo: pack(v.geo) }; },
  });
  return p;
}

async function readPage(pdf, n, width = WIDTH) {
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
  page.cleanup();
  const a = C.skewAngle(C.binarize(toGray(c), c.width, c.height), c.width, c.height);
  if (Math.abs(a) >= 0.05) {             // on redresse la page
    const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
    const tc = t.getContext('2d');
    tc.fillStyle = '#fff'; tc.fillRect(0, 0, t.width, t.height);
    tc.translate(t.width / 2, t.height / 2); tc.rotate(-a * Math.PI / 180);
    tc.drawImage(c, -c.width / 2, -c.height / 2);
    c.width = t.width; c.getContext('2d').drawImage(t, 0, 0);
  }
  const g = toGray(c);
  const staves = C.findStaves(C.binarize(g, c.width, c.height), c.width, c.height);
  // Portées très serrées (grand orchestre) : on relit la page plus finement
  const sp = C.spacing(staves);
  if (width === WIDTH && staves.length && sp < 9) return readPage(pdf, n, Math.min(2600, Math.round(WIDTH * 10 / sp)));
  return newPage(g, c.width, c.height, staves);
}
function ink(p) {
  if (!p.ink) p.ink = C.analyseInk(C.binarize(p.g, p.w, p.h), p.w, p.h, p.staves);
  return p.ink;
}

// ---------- Noms des instruments, lus sur la première page ----------
async function readNames(p) {
  const worker = await Tesseract.createWorker(['eng', 'fra'], 1, {
    workerPath: LIB + 'tesseract/worker.min.js', corePath: LIB + 'core', langPath: LIB + 'lang',
  });
  const k = ink(p), sp = k.sp;
  const right = Math.max(40, Math.round(k.x0 - 1.4 * sp));   // à gauche du trait du système
  // Colonne des noms, débarrassée des crochets et traits qui gênent la lecture
  const bin = C.binarize(p.g, p.w, p.h), col = new Uint8Array(right * p.h).fill(255);
  for (let y = 0; y < p.h; y++) for (let x = 0; x < right; x++) col[y * right + x] = p.g[y * p.w + x];
  const erase = (n, m, at, long) => {
    for (let i = 0; i < n; i++) for (let j = 0, run = 0; j <= m; j++) {
      if (j < m && bin[at(i, j)]) { run++; continue; }
      if (run > long) for (let t = j - run; t < j; t++) {
        const q = at(i, t), x = q % p.w, y = (q - x) / p.w;
        for (let d = -1; d <= 1; d++) if (x + d >= 0 && x + d < right) col[y * right + x + d] = 255;
      }
      run = 0;
    }
  };
  erase(right, p.h, (x, y) => y * p.w + x, 2.6 * sp);
  erase(p.h, right, (y, x) => y * p.w + x, 3 * sp);
  const clean = toCanvas(col, right, p.h), raw = toCanvas(p.g, p.w, p.h), zoom = 2;
  const big = document.createElement('canvas'); big.width = right * zoom; big.height = p.h * zoom;
  big.getContext('2d').drawImage(clean, 0, 0, big.width, big.height);
  await worker.setParameters({ tessedit_pageseg_mode: '11' });    // texte éparpillé
  progress(1, 2, "Lecture des noms d'instruments…");
  const { data } = await worker.recognize(big, {}, { blocks: true });
  const lines = [];
  for (const b of data.blocks || []) for (const pa of b.paragraphs) for (const l of pa.lines) {
    const text = l.text.replace(/[\[\]|{}_—«»]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (/[a-zA-Z]{2}/.test(text)) lines.push({ text, y: (l.bbox.y0 + l.bbox.y1) / 2 / zoom });
  }
  lines.sort((a, b) => a.y - b.y);
  const heads = lines.filter(l => /\bPART\s*[0-9Il]/i.test(l.text));
  await worker.setParameters({ tessedit_pageseg_mode: '6' });
  const names = p.staves.map(() => []);
  // Puis chaque nom est relu seul, portée par portée
  const mid = i => (p.staves[i].top + p.staves[i].bot) / 2;
  for (let i = 0; i < p.staves.length; i++) {
    const y0 = Math.max(0, mid(i) - 3 * sp, i ? (mid(i - 1) + mid(i)) / 2 : 0);
    const y1 = Math.min(p.h, mid(i) + 3 * sp, i + 1 < p.staves.length ? (mid(i) + mid(i + 1)) / 2 : p.h);
    // Deux lectures (image brute et image nettoyée) : on garde la plus sûre
    let best = null;
    for (const src of [raw, clean]) {
      const c = document.createElement('canvas'); c.width = right * 3; c.height = Math.round((y1 - y0) * 3);
      c.getContext('2d').drawImage(src, 0, y0, right, y1 - y0, 0, 0, c.width, c.height);
      const { data } = await worker.recognize(c);
      if (!best || data.confidence > best.confidence) best = data;
    }
    names[i] = best.text.split('\n').map(t => t.replace(/[\[\]|{}_—«»=~;:]+/g, ' ').replace(/\s+/g, ' ').trim())
      .filter(t => /[a-zA-Z]{3}/.test(t) && !/\bPART\b/i.test(t));
    progress(i + 1, p.staves.length, `Lecture des noms d'instruments ${i + 1}/${p.staves.length}…`);
  }
  const out = p.staves.map((s, i) => {
    let name = names[i].join(' ').replace(/\/ /g, '/')
      .replace(/\bB[b6°®*’']?\s(?=[A-Z])/g, 'B♭ ').replace(/\bE[b6>°®*’']\s?(?=[A-Z])/g, 'E♭ ').replace(/[.,\/\s-]+$/, '').trim() || 'Portée ' + (i + 1);
    const head = heads.filter(h => h.y < s.top).pop();
    // Les percussions ne font pas partie du dernier groupe « PART »
    if (head && !/perc|timp|drum|mallet/i.test(name)) name = 'Partie ' + head.text.match(/PART\s*([0-9Il])/i)[1].replace(/[Il]/g, '1') + ' - ' + name;
    const c = document.createElement('canvas'), h = Math.round(5 * sp);
    c.width = right; c.height = h;
    c.getContext('2d').drawImage(clean, 0, (s.top + s.bot) / 2 - h / 2, right, h, 0, 0, right, h);
    return { name, label: c.toDataURL('image/png'), on: true };
  });
  await worker.terminate();
  return out;
}

// ---------- Dépôt du fichier ----------
const drop = $('#drop'), input = $('#file');
drop.addEventListener('click', e => { if (e.target.tagName !== 'A' && e.target !== input) input.click(); });
drop.addEventListener('keydown', e => { if (e.key === 'Enter') input.click(); });
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', e => { e.preventDefault(); start(e.dataTransfer.files[0]); });
input.addEventListener('change', () => start(input.files[0]));

async function start(file) {
  if (!file) return;
  $('#step1').classList.add('hide'); $('#step2').classList.remove('hide');
  try {
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: new URL('lib/pdfjs/wasm/', location.href).href }).promise;
    pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      progress(n - 1, pdf.numPages, `Page ${n} sur ${pdf.numPages}…`);
      await tick();
      pages.push(await readPage(pdf, n));
    }
    // Nombre d'instruments : le plus grand nombre de portées qui revient le plus souvent
    const count = {};
    pages.forEach(p => { if (p.staves.length) count[p.staves.length] = (count[p.staves.length] || 0) + 1; });
    const best = Object.entries(count).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    if (!best) throw new Error('Aucune portée trouvée dans ce PDF.');
    const N = +best[0];
    // Page de référence pour les noms : la première qui a toutes les portées
    const ref = pages.findIndex(p => p.staves.length === N);
    parts = await readNames(pages[ref]);
    pages.forEach(p => p.staves.forEach((s, i) => { s.inst = p.staves.length % N === 0 ? i % N : -1; }));
    cur = ref;
    for (let n = 0; n < pages.length; n++) {
      if (!pages[n].staves.length) continue;
      progress(n, pages.length, `Analyse des portées, page ${n + 1} sur ${pages.length}…`);
      await tick();
      ink(pages[n]);
    }
    $('#title').value = file.name.replace(/\.pdf$/i, '').replace(/[_ ]*(conducteur|full[_ ]score|score)[_ ]*/i, ' ').replace(/_/g, ' ').replace(/[\s-]+$/, '').trim() || 'Parties';
    // Portées très serrées : les barres de mesure sont trop peu sûres pour refaire les lignes
    $('#engrave').checked = pages[ref].w === WIDTH;
    $('#step2').classList.add('hide'); $('#stepCheck').classList.remove('hide'); $('#stepParts').classList.remove('hide');
    showParts(); showPage();
  } catch (err) {
    console.error(err);
    $('#status').textContent = 'Erreur : ' + (err.message || err);
  }
}

// ---------- Vérification du découpage ----------
const bad = p => p.staves.length % parts.length !== 0 || p.staves.some(s => s.inst < 0);
function showNav() {
  const nav = $('#pageNav'); nav.innerHTML = '';
  pages.forEach((p, i) => {
    const b = document.createElement('button');
    b.textContent = i + 1; b.title = `Page ${i + 1} : ${p.staves.length} portées`;
    b.className = (i === cur ? 'on' : '') + (bad(p) ? ' bad' : '');
    b.addEventListener('click', () => { cur = i; showPage(); });
    nav.appendChild(b);
  });
}
function showPage() {
  showNav();
  const p = pages[cur], view = $('#view');
  view.innerHTML = '';
  view.appendChild(toCanvas(p.g, p.w, p.h));
  p.staves.forEach((s, i) => {
    const box = document.createElement('div');
    box.className = 'box';
    box.style.top = 100 * s.top / p.h + '%'; box.style.height = 100 * (s.bot - s.top) / p.h + '%';
    const sel = document.createElement('select');
    sel.add(new Option('— ignorer —', -1));
    parts.forEach((pt, k) => sel.add(new Option(pt.name, k)));
    sel.value = s.inst;
    sel.addEventListener('change', () => { s.inst = +sel.value; showNav(); });
    const x = document.createElement('button');
    x.textContent = '✕'; x.title = 'Retirer cette portée';
    x.addEventListener('click', () => { p.staves.splice(i, 1); changed(p); });
    box.append(sel, x);
    view.appendChild(box);
  });
}
function changed(p) {
  p.ink = null;
  p.staves.sort((a, b) => a.top - b.top);
  if (p.staves.length % parts.length === 0) p.staves.forEach((s, i) => { s.inst = i % parts.length; });
  showPage();
}
let drag = null;
$('#view').addEventListener('pointerdown', e => {
  if (e.target.tagName !== 'CANVAS') return;
  const r = $('#view').getBoundingClientRect();
  const el = document.createElement('div'); el.className = 'draft';
  $('#view').appendChild(el);
  drag = { y0: e.clientY - r.top, y1: e.clientY - r.top, el, H: r.height };
  $('#view').setPointerCapture(e.pointerId);
});
$('#view').addEventListener('pointermove', e => {
  if (!drag) return;
  drag.y1 = e.clientY - $('#view').getBoundingClientRect().top;
  drag.el.style.top = Math.min(drag.y0, drag.y1) + 'px'; drag.el.style.height = Math.abs(drag.y1 - drag.y0) + 'px';
});
$('#view').addEventListener('pointerup', () => {
  if (!drag) return;
  const p = pages[cur], k = p.h / drag.H;
  const top = Math.round(Math.min(drag.y0, drag.y1) * k), bot = Math.round(Math.max(drag.y0, drag.y1) * k);
  drag.el.remove(); drag = null;
  if (bot - top > 12) { p.staves.push({ top, bot, inst: -1 }); changed(p); }
});

// ---------- Parties ----------
// Pendant un calcul : bouton « en cours », les autres bloqués, et message en cas d'erreur
let working = false;
async function busy(button, job) {
  if (working) return;
  working = true;
  const label = button.textContent;
  button.disabled = true; button.textContent = 'En cours…';
  await new Promise(r => setTimeout(r, 30));
  try { await job(); } catch (e) { console.error(e); alert(e.message || e); }
  button.disabled = false; button.textContent = label; working = false;
}
function showParts() {
  const box = $('#parts'); box.innerHTML = '';
  parts.forEach((pt, k) => {
    const row = document.createElement('div'); row.className = 'st';
    row.innerHTML = `<span>${k + 1}</span><img alt="Nom lu sur la partition"><input type="text" aria-label="Nom de la partie">
      <button class="ghost small see">👁 Aperçu</button><button class="small dl">Télécharger</button>`;
    row.querySelector('img').src = pt.label;
    const name = row.querySelector('input');
    name.value = pt.name;
    name.addEventListener('input', () => { pt.name = name.value; });
    name.addEventListener('change', showPage);
    row.querySelector('.see').addEventListener('click', e => busy(e.target, async () => {
      const sheets = await layout(k), out = $('#out');
      out.querySelectorAll('canvas').forEach(release); out.innerHTML = '';
      sheets.forEach(s => out.appendChild(s));
      out.scrollIntoView({ behavior: 'smooth' });
    }));
    row.querySelector('.dl').addEventListener('click', e => busy(e.target, async () => {
      download(await buildPdf(k), fileName(k), 'application/pdf');
    }));
    box.appendChild(row);
  });
}

// Mise en page « partie » : mesures replacées sur des lignes neuves
async function engrave(k) {
  const W = WIDTH, H = Math.round(WIDTH * Math.SQRT2), M = 90;
  for (const p of pages) if (p.staves.some(s => s.inst === k)) { await tick(); ink(p); }
  const { list, prefixes, header } = window.Gravure.measures(pages, k, parts.length, $('#marks').checked);
  if (!list.length) return null;
  const sp = ink(list[0].p).sp;
  const Z = 12 / sp;                                  // taille de portée voulue sur la page
  const hz = WIDTH / list[0].p.w;
  const preW = Math.max(...prefixes.map(q => q.xb - q.xa)) * Z;
  const rows = window.Gravure.lines(list, (W - 2 * M - preW) / Z);
  const cache = new Map();
  const image = b => { if (!cache.has(b)) cache.set(b, toCanvas(b.data, b.w, b.h)); return cache.get(b); };
  const sheets = []; let ctx, y;
  const newSheet = () => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000'; ctx.textAlign = 'center';
    if (!sheets.length) {
      ctx.font = 'bold 60px Georgia, serif'; ctx.fillText($('#title').value.toUpperCase(), W / 2, M + 40, W - 2 * M);
      ctx.textAlign = 'left'; ctx.font = 'bold 28px Georgia, serif'; ctx.fillText(parts[k].name, M, M + 120, W - 2 * M);
      for (const g of header) ctx.drawImage(image(g.band), g.x0, g.y0 - g.band.y, g.x1 - g.x0 + 1, g.h, W - M - (g.x1 - g.x0 + 1) * hz, M + 100, (g.x1 - g.x0 + 1) * hz, g.h * hz);
      y = M + 150;
    } else {
      ctx.font = 'bold 26px Georgia, serif'; ctx.fillText(`${parts[k].name} – ${sheets.length + 1}`, W / 2, M);
      y = M + 55;
    }
    sheets.push(c);
  };
  newSheet();
  // « darken » : les bandes se superposent sans s'effacer
  const put = (band, sx, sy, sw, sh, dx, dy, dw, dh) => {
    ctx.globalCompositeOperation = 'darken';
    ctx.drawImage(image(band), sx, sy - band.y, sw, sh, dx, dy, dw, dh);
    ctx.globalCompositeOperation = 'source-over';
  };
  const above = 6, below = 6;                          // en interlignes
  let keyFrom = 0;
  rows.forEach((row, r) => {
    const first = row.items[0].m;
    // Si l'armure a changé (double barre) dans le système d'origine, on prend celle du système suivant
    // (armure différente au système suivant et double barre avant cette ligne)
    const next = prefixes[first.system + 1], now = prefixes[first.system];
    const changed = next && Math.abs((next.xb - next.xa) - (now.xb - now.xa)) > 0.6 * sp &&
      list.some(m => m.system === first.system && m.number < first.number && m.double);
    keyFrom = changed && prefixes[first.system + 1] ? first.system + 1 : first.system;
    const pre = prefixes[keyFrom];
    const rowH = (4 + above + below) * 12;
    if (y + rowH > H - M * 0.6) newSheet();
    const top = y + above * 12;
    const hi = above * sp, span = (4 + above + below) * sp;
    const preTop = pre.s.top;
    put(pre.band, pre.xa, preTop - hi, pre.xb - pre.xa, span, M, y, (pre.xb - pre.xa) * Z, span * Z);
    let x = M + (pre.xb - pre.xa) * Z;
    const room = W - M - x, natural = row.used * Z;
    const stretch = r === rows.length - 1 && natural < room * 0.7 ? 1 : room / natural;
    ctx.fillStyle = '#000'; ctx.textAlign = 'left';
    if (r) { ctx.font = '20px Georgia, serif'; ctx.fillText(first.number, M - 30, top + 6); }
    for (const it of row.items) {
      const m = it.m, dw = it.w * Z * stretch;
      if (it.count > 1) {                              // silence de plusieurs mesures
        ctx.fillStyle = '#000';
        for (let l = 0; l < 5; l++) ctx.fillRect(x, top + l * 12, dw, 1.5);
        ctx.fillRect(x + 18, top + 18, dw - 36, 12);
        ctx.fillRect(x + 18, top + 8, 3, 32); ctx.fillRect(x + dw - 21, top + 8, 3, 32);
        ctx.fillRect(x + dw - 2, top, 2, 49);
        ctx.textAlign = 'center'; ctx.font = 'bold 34px Georgia, serif'; ctx.fillText(it.count, x + dw / 2, top - 8);
        ctx.textAlign = 'left';
      } else put(m.band, m.xa, m.top - hi, m.xb - m.xa, span, x, y, dw + 0.6, span * Z);
      for (const g of m.marks || []) {
        const gx = Math.max(M, Math.min(W - M - (g.x1 - g.x0) * Z, x + g.dx * Z));
        put(g.band, g.x0, g.y0, g.x1 - g.x0 + 1, g.h, gx, top + g.dy * Z, (g.x1 - g.x0 + 1) * Z, g.h * Z);
      }
      x += dw;
    }
    y += rowH + 8;
  });
  cache.forEach(release);
  return sheets;
}

// Mise en page « comme le conducteur » : une ligne par système
async function layout(k) {
  if ($('#engrave').checked) { const s = await engrave(k); if (s) return s; }
  const W = WIDTH, H = Math.round(WIDTH * Math.SQRT2), M = 70;
  const marks = $('#marks').checked;
  const rows = [];
  for (const p of pages) {
    await tick();
    const info = ink(p), N = parts.length;
    p.staves.forEach((s, i) => {
      if (s.inst !== k) return;
      const first = i - (i % N), last = Math.min(p.staves.length - 1, first + N - 1);
      // La première page porte le grand titre : on monte moins haut
      const reach = p === pages[0] ? 6.5 : 9.5;
      const bands = [
        marks && i !== first ? C.marksAbove(p.g, p.w, p.h, info, first, reach) : null,
        C.staffBand(p.g, p.w, p.h, info, i, i === 0 ? reach : 7),
        marks ? C.numbersBelow(p.g, p.w, p.h, info, last) : null,
      ].filter(Boolean);
      rows.push({ bands, x: info.left, w: p.w - info.left });
    });
  }
  if (!rows.length) throw new Error('Aucune portée attribuée à cette partie.');
  const sheets = []; let ctx, y;
  const newSheet = () => {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000'; ctx.textAlign = 'center';
    if (!sheets.length) {
      ctx.font = 'bold 46px Georgia, serif'; ctx.fillText($('#title').value, W / 2, M + 30, W - 2 * M);
      ctx.font = '32px Georgia, serif'; ctx.fillText(parts[k].name, W / 2, M + 82, W - 2 * M);
      y = M + 130;
    } else {
      ctx.font = '26px Georgia, serif'; ctx.fillText(`${parts[k].name} – ${sheets.length + 1}`, W / 2, M);
      y = M + 30;
    }
    sheets.push(c);
  };
  newSheet();
  for (const r of rows) {
    const scale = (W - 2 * M) / r.w;
    const total = r.bands.reduce((a, b) => a + (b.h + 3) * scale, 0);
    if (y + total > H - M) newSheet();
    for (const b of r.bands) {
      ctx.globalCompositeOperation = 'darken';
      const band = toCanvas(b.data, b.w, b.h);
      ctx.drawImage(band, r.x, 0, r.w, b.h, M, y, W - 2 * M, b.h * scale);
      release(band);
      ctx.globalCompositeOperation = 'source-over';
      y += (b.h + 3) * scale;
    }
    y += 34;
  }
  return sheets;
}

async function buildPdf(k) {
  const out = await PDFLib.PDFDocument.create();
  for (const c of await layout(k)) {
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
    release(c);
    const jpg = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    out.addPage([595.28, 841.89]).drawImage(jpg, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  out.setTitle(fileName(k).replace(/\.pdf$/, '')); out.setCreator('Musipart');
  return out.save();
}
const safe = s => s.replace(/♭/g, 'b').replace(/♯/g, '#').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
const fileName = k => [$('#title').value, parts[k].name].map(safe).filter(Boolean).join(' - ') + '.pdf';
function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
$('#zip').addEventListener('click', async e => {
  if (working) return;
  working = true;
  const b = e.target; b.disabled = true;
  try {
    const zip = new JSZip(), used = new Set();
    for (let k = 0; k < parts.length; k++) {
      if (!pages.some(p => p.staves.some(s => s.inst === k))) continue;
      b.textContent = `Création ${k + 1}/${parts.length}…`; await tick();
      let name = fileName(k);
      while (used.has(name)) name = name.replace(/\.pdf$/, ' (2).pdf');
      used.add(name); zip.file(name, await buildPdf(k));
    }
    download(await zip.generateAsync({ type: 'uint8array' }), safe($('#title').value || 'parties') + '.zip', 'application/zip');
  } catch (err) { alert(err.message || err); }
  b.disabled = false; b.textContent = '⬇ Toutes les parties (ZIP)'; working = false;
});
