/*
 * Musipart – mode conducteur : analyse de l'image d'une page.
 * Travaille sur des tableaux de pixels en niveaux de gris, sans toucher à la page web.
 */
(function (root) {
  // Noir et blanc « adaptatif » : un pixel est de l'encre s'il est nettement plus sombre que son voisinage
  function binarize(g, w, h) {
    const I = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; }
    }
    const r = Math.max(8, Math.round(w / 80)), b = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const mean = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
        b[y * w + x] = g[y * w + x] < mean - 18 ? 1 : 0;
      }
    }
    return b;
  }

  // Inclinaison (en degrés) : l'angle pour lequel les lignes horizontales sont les plus franches
  function skewAngle(b, w, h) {
    const pts = [];
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 4) if (b[y * w + x]) pts.push(x, y);
    let best = 0, score = -1;
    for (let a = -2.5; a <= 2.5001; a += 0.05) {
      const t = Math.tan(a * Math.PI / 180), hist = new Float64Array(h + 200);
      for (let i = 0; i < pts.length; i += 2) { const k = Math.round(pts[i + 1] - pts[i] * t) + 100; if (k >= 0 && k < hist.length) hist[k]++; }
      let s = 0; for (const v of hist) s += v * v;
      if (s > score) { score = s; best = a; }
    }
    return best;
  }

  const median = a => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };

  // Portées : groupes de 5 lignes régulièrement espacées, cherchés dans plusieurs bandes verticales
  function findStaves(b, w, h) {
    const found = [], strips = [];
    for (let x = 0.15; x <= 0.83; x += 0.04) strips.push(x);
    strips.forEach((sx, si) => {
      const x0 = Math.round(w * sx), x1 = Math.round(w * (sx + 0.06));
      const p = new Float32Array(h);
      for (let y = 0; y < h; y++) { let n = 0; for (let x = x0; x < x1; x++) n += b[y * w + x] | (y + 1 < h ? b[(y + 1) * w + x] : 0); p[y] = n / (x1 - x0); }
      for (const th of [0.5, 0.7, 0.85]) {
        const lines = []; let start = -1;
        for (let y = 0; y <= h; y++) {
          const on = y < h && p[y] > th;
          if (on && start < 0) start = y;
          if (!on && start >= 0) { if (y - start <= w / 200) lines.push((start + y) / 2); start = -1; }
        }
        for (let i = 0; i + 4 < lines.length; i++) {
          const d = [1, 2, 3, 4].map(k => lines[i + k] - lines[i + k - 1]);
          const m = (lines[i + 4] - lines[i]) / 4;
          if (m >= w / 320 && m <= w / 60 && Math.max(...d) - Math.min(...d) <= Math.max(2.5, m * 0.3)) {
            found.push({ top: lines[i], bot: lines[i + 4], si }); i += 4;
          }
        }
      }
    });
    found.sort((a, c) => (a.top + a.bot) - (c.top + c.bot));
    const groups = [];
    for (const s of found) {
      const g = groups[groups.length - 1];
      if (g && (s.top + s.bot) / 2 - (g[0].top + g[0].bot) / 2 < (s.bot - s.top) * 0.7) g.push(s); else groups.push([s]);
    }
    const staves = groups.filter(g => new Set(g.map(s => s.si)).size >= strips.length * 0.35)
      .map(g => ({ top: Math.round(median(g.map(s => s.top))), bot: Math.round(median(g.map(s => s.bot))) }));
    // Les faux positifs ont un interligne différent des autres
    if (!staves.length) return [];
    const sp = median(staves.map(s => (s.bot - s.top) / 4));
    // Une page un peu courbée peut faire voir deux fois la même portée : on fusionne
    return staves.filter(s => Math.abs((s.bot - s.top) / 4 - sp) <= sp * 0.3)
      .filter((s, i, a) => !i || s.top - a[i - 1].top > 3 * sp);
  }

  const spacing = staves => staves.length ? median(staves.map(s => (s.bot - s.top) / 4)) : 10;

  // Abscisse où commencent les lignes d'une portée (les noms d'instruments sont à gauche)
  function staffStart(b, w, s) {
    const sp = (s.bot - s.top) / 4, need = Math.round(sp * 4);
    let run = 0;
    for (let x = 0; x < w; x++) {
      let n = 0;
      for (let k = 0; k < 5; k++) {
        const y = Math.round(s.top + k * sp);
        for (let d = -2; d <= 2; d++) if (b[(y + d) * w + x]) { n++; break; }
      }
      run = n >= 4 ? run + 1 : 0;
      if (run >= need) return x - run + 1;
    }
    return Math.round(w * 0.12);
  }

  // Taches d'encre d'un seul tenant (8 voisins), à droite de x = left
  function components(b, w, h, left) {
    const lab = new Int32Array(w * h), comps = [null], stack = [];
    for (let i = 0; i < w * h; i++) {
      if (!b[i] || lab[i] || i % w < left) continue;
      const id = comps.length, c = { x0: w, x1: 0, y0: h, y1: 0 };
      comps.push(c); lab[i] = id; stack.push(i);
      while (stack.length) {
        const p = stack.pop(), x = p % w, y = (p - x) / w;
        if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, q = ny * w + nx;
          if (nx >= left && nx < w && ny >= 0 && ny < h && b[q] && !lab[q]) { lab[q] = id; stack.push(q); }
        }
      }
    }
    return { lab, comps };
  }

  // Attribue chaque tache à une portée
  function analyseInk(b, w, h, staves) {
    const sp = spacing(staves);
    const starts = staves.map(s => staffStart(b, w, s));
    // Le bord gauche du système : près du début des portées les plus à gauche, le long trait vertical qui les relie
    const sorted = [...starts].sort((p, q) => p - q);
    const anchor = sorted.length ? sorted[Math.min(1, sorted.length - 1)] : 0;
    let x0 = anchor;
    if (staves.length > 1) {
      const y0 = staves[0].top, y1 = staves[staves.length - 1].bot;
      let best = 0.4;
      for (let x = Math.max(1, Math.round(anchor - 4 * sp)); x < anchor + 4 * sp; x++) {
        let n = 0;
        for (let y = y0; y <= y1; y++) if (b[y * w + x - 1] || b[y * w + x] || b[y * w + x + 1]) n++;
        if (n / (y1 - y0 + 1) > best) { best = n / (y1 - y0 + 1); x0 = x; }
      }
    }
    const left = Math.max(0, Math.round(x0 - 0.6 * sp));
    const { lab, comps } = components(b, w, h, left);
    const touch = comps.map(() => []);
    staves.forEach((s, k) => {
      for (let y = s.top - 1; y <= s.bot + 1; y++) for (let x = left; x < w; x++) {
        const id = lab[y * w + x];
        if (id && touch[id][touch[id].length - 1] !== k) touch[id].push(k);
      }
    });
    comps.forEach((c, id) => {
      if (!c) return;
      const t = touch[id];
      c.touches = t.length > 0;
      if (t.length === 1) c.owner = t[0];
      else if (t.length > 1) c.owner = -2;          // barre de mesure commune à plusieurs portées
      else {
        const cy = (c.y0 + c.y1) / 2;
        let best = -1, bd = Infinity;
        staves.forEach((s, k) => {
          // Nuances et soufflets s'écrivent sous la portée : léger avantage à la portée du dessus
          const d = cy < s.top ? (s.top - cy) * 1.25 : Math.max(0, cy - s.bot);
          if (d < bd) { bd = d; best = k; }
        });
        c.owner = best;
      }
    });
    // Les taches qui touchent plusieurs portées (reliées par les barres de mesure) sont partagées :
    // chaque pixel revient à la portée la plus proche EN SUIVANT LE DESSIN (une hampe ramène sa note à sa portée)
    const geo = new Int16Array(w * h).fill(-1);
    let front = [];
    staves.forEach((s, k) => {
      for (let y = s.top - 1; y <= s.bot + 1; y++) for (let x = left; x < w; x++) {
        const i = y * w + x, id = lab[i];
        if (id && comps[id].owner === -2 && geo[i] < 0) { geo[i] = k; front.push(i); }
      }
    });
    while (front.length) {
      const next = [];
      for (const p of front) {
        const x = p % w, y = (p - x) / w;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, q = ny * w + nx;
          if (nx >= left && nx < w && ny >= 0 && ny < h && lab[q] && geo[q] < 0 && comps[lab[q]].owner === -2) { geo[q] = geo[p]; next.push(q); }
        }
      }
      front = next;
    }
    // Les petits signes (accents, points, tirets) vont à la portée dont les notes sont les plus proches :
    // on part de toute l'encre déjà attribuée et on s'élargit pas à pas à travers le blanc
    const small = c => c && !c.touches && c.x1 - c.x0 < 2.2 * sp && c.y1 - c.y0 < 1.3 * sp;
    const near = new Int16Array(w * h).fill(-1);
    let wave = [];
    for (let i = 0; i < w * h; i++) {
      const c = comps[lab[i]];
      if (!c || small(c)) continue;
      const k = c.owner === -2 ? geo[i] : c.owner;
      if (k >= 0) { near[i] = k; wave.push(i); }
    }
    const done = new Set();
    for (let step = 0; step < 6 * sp && wave.length; step++) {
      const next = [];
      for (const p of wave) {
        const x = p % w, y = (p - x) / w;
        for (const q of [x > left ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
          if (q < 0 || near[q] >= 0) continue;
          near[q] = near[p]; next.push(q);
          const id = lab[q];
          if (id && !done.has(id) && small(comps[id])) { done.add(id); comps[id].owner = near[p]; }
        }
      }
      wave = next;
    }
    // Un accent en chapeau « ^ » s'écrit au-dessus de sa note : il va à la portée du dessous
    comps.forEach((c, id) => {
      if (!c || c.touches) return;
      const cw = c.x1 - c.x0 + 1, ch = c.y1 - c.y0 + 1;
      if (cw < 0.6 * sp || ch < 0.6 * sp || cw > 2.2 * sp || ch > 2 * sp) return;
      const ink = (xa, xb, ya, yb) => {
        for (let y = c.y0 + Math.floor(ya * ch); y < c.y0 + Math.ceil(yb * ch); y++)
          for (let x = c.x0 + Math.floor(xa * cw); x < c.x0 + Math.ceil(xb * cw); x++) if (lab[y * w + x] === id) return true;
        return false;
      };
      const hat = ink(0.33, 0.67, 0, 0.25) && !ink(0, 0.15, 0, 0.2) && !ink(0.85, 1, 0, 0.2) &&
        ink(0, 0.3, 0.75, 1) && ink(0.7, 1, 0.75, 1) && !ink(0.4, 0.6, 0.8, 1);
      const below = staves.findIndex(s => s.top > c.y1);
      if (hat && below >= 0 && staves[below].top - c.y1 < 6 * sp) c.owner = below;
    });
    // Limite entre deux portées : la ligne la moins encrée, près du milieu
    const rows = new Int32Array(h);
    for (let y = 0; y < h; y++) for (let x = left; x < w; x++) rows[y] += b[y * w + x];
    const cuts = [];
    for (let k = 0; k + 1 < staves.length; k++) {
      const a = staves[k].bot + 2, z = staves[k + 1].top - 2, mid = (a + z) / 2;
      let best = Math.round(mid), bs = Infinity;
      for (let y = a; y <= z; y++) { const s = rows[y] + Math.abs(y - mid) * 2; if (s < bs) { bs = s; best = y; } }
      cuts.push(best);
    }
    return { sp, left, x0, lab, geo, comps, cuts, staves };
  }

  // Recopie dans une image blanche les taches retenues par keep(tache, y)
  function extract(g, w, h, ink, y0, y1, keep) {
    y0 = Math.max(0, Math.round(y0)); y1 = Math.min(h, Math.round(y1));
    const H = Math.max(0, y1 - y0), out = new Uint8Array(w * H).fill(255);
    let top = H, bot = -1;
    for (let y = y0; y < y1; y++) for (let x = ink.left; x < w; x++) {
      const id = ink.lab[y * w + x];
      if (!id || !keep(ink.comps[id], y * w + x)) continue;
      const r = y - y0;
      if (r < top) top = r; if (r > bot) bot = r;
      // on reprend aussi les pixels gris voisins, pour garder des contours doux
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx;
        if (yy >= y0 && yy < y1 && xx >= 0 && xx < w) out[(yy - y0) * w + xx] = g[yy * w + xx];
      }
    }
    if (bot < 0) return null;
    top = Math.max(0, top - 1); bot = Math.min(H - 1, bot + 1);
    return { data: out.slice(top * w, (bot + 1) * w), w, h: bot - top + 1, y: y0 + top };
  }

  // La ligne de musique de la portée k
  function staffBand(g, w, h, ink, k, reach = 7) {
    const { staves, sp, cuts } = ink, s = staves[k];
    // La portée du haut emporte aussi les tempos et repères : on monte plus haut, sans les recopier à part
    const lo = k ? Math.max(staves[k - 1].bot + 2, s.top - 7 * sp) : s.top - reach * sp;
    const hi = k + 1 < staves.length ? Math.min(staves[k + 1].top - 2, s.bot + 7 * sp) : s.bot + 5 * sp;
    return extract(g, w, h, ink, lo, hi + 1, (c, i) =>
      // ce qui reste des noms d'instruments, à gauche du système, n'est pas repris
      (c.touches || c.x0 > ink.x0 + sp) && (c.owner === k || (c.owner === -2 && ink.geo[i] === k)));
  }

  // Tempos et repères écrits au-dessus du système (première portée).
  // On ne garde que ce qui a la taille d'un texte, et les petits signes (« = », points) collés à un texte :
  // les points et tirets isolés appartiennent aux notes.
  function marksAbove(g, w, h, ink, k, reach = 9.5) {
    const s = ink.staves[k], sp = ink.sp;
    const zone = ink.comps.filter(c => c && !c.touches && c.y1 < s.top - 1.1 * sp && c.y0 > s.top - reach * sp && c.x0 > ink.x0 + 2 * sp);
    const big = new Set(zone.filter(c => c.y1 - c.y0 > 0.8 * sp && (c.x1 - c.x0 < 8 * sp || c.y1 - c.y0 > 1.6 * sp)));
    const near = c => [...big].some(t => c.x0 < t.x1 + 1.5 * sp && c.x1 > t.x0 - 1.5 * sp && c.y0 < t.y1 + 0.5 * sp && c.y1 > t.y0 - 0.5 * sp);
    const keep = new Set(big);
    for (const c of zone) if (!keep.has(c) && c.x1 - c.x0 < 2 * sp && near(c)) keep.add(c);
    return extract(g, w, h, ink, s.top - reach * sp, s.top - 1.1 * sp, c => keep.has(c));
  }

  // Numéros de mesure écrits sous le système (dernière portée)
  function numbersBelow(g, w, h, ink, k) {
    const s = ink.staves[k], sp = ink.sp;
    return extract(g, w, h, ink, s.bot + 0.6 * sp, s.bot + 5 * sp, c =>
      !c.touches && c.y0 > s.bot + 0.8 * sp && c.y0 < s.bot + 3 * sp && c.x0 > ink.x0 + 5.5 * sp &&
      c.x1 - c.x0 < 2.5 * sp && c.y1 - c.y0 > 1.3 * sp && c.y1 - c.y0 < 1.9 * sp);
  }

  const api = { binarize, skewAngle, findStaves, spacing, staffStart, analyseInk, staffBand, marksAbove, numbersBelow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Conducteur = api;
})(typeof window !== 'undefined' ? window : globalThis);
