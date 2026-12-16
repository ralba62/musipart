/*
 * Musipart – mise en page « partie séparée » à partir des portées d'un conducteur :
 * les mesures sont découpées puis replacées sur des lignes neuves (clé au début de chaque ligne,
 * numéro de la première mesure, silences regroupés).
 */
(function (root) {
  const C = typeof require !== 'undefined' && typeof window === 'undefined' ? require('./conducteur-moteur.js') : root.Conducteur;

  // Barres de mesure : colonnes encrées sur toute la hauteur de la plupart des portées (une hampe n'en couvre qu'une)
  function barlines(p, ink, staves, target = staves[0], need = 0.65, from = 0, to = p.w) {
    const { sp, x0 } = ink, w = p.w, dark = (x, y) => x >= 0 && x < w && ink.lab[y * w + x] > 0;
    const y0 = staves[0].top;
    // Sur un scan, les barres sont souvent un peu penchées : x = x en haut + pente × hauteur
    const find = slope => {
      const xs = [];
      for (let x = Math.max(from, Math.round(x0 + 4 * sp)); x < to; x++) {
        let n = 0, left = staves.length;
        for (const s of staves) {
          if (n + left-- < staves.length * need) break;
          const slack = Math.round((s.bot - s.top) * 0.12);
          let miss = 0;
          for (let y = s.top + 1; y < s.bot && miss <= slack; y++) {
            const c = Math.round(x + slope * (y - y0));
            if (!(dark(c - 1, y) || dark(c, y) || dark(c + 1, y))) miss++;
          }
          if (miss <= slack) n++;
        }
        if (n >= Math.max(1, staves.length * need)) xs.push(x);
      }
      const bars = [];
      for (const x of xs) {
        const b = bars[bars.length - 1];
        if (b && x - b.b <= 1.6 * sp) b.b = x; else bars.push({ a: x, b: x });
      }
      return bars;
    };
    let best = [], bs = 0;
    for (let slope = -0.014; slope <= 0.0141; slope += 0.002) {
      const bars = find(slope);
      const score = bars.length * 100 - Math.abs(slope) * 1000;
      if (score > (best.length ? best.score : -1e9)) { best = bars; best.score = score; bs = slope; }
    }
    const dy = (target.top + target.bot) / 2 - y0;
    return best.map(b => {
      const x = Math.round((b.a + b.b) / 2 + bs * dy);
      // Double barre : deux traits distincts sur la portée
      let traits = 0, on = false;
      for (let c = Math.round(x - 1.3 * sp); c <= x + 1.3 * sp; c++) {
        let n = 0;
        for (let y = target.top + 1; y < target.bot; y++) if (dark(c, y)) n++;
        const full = n > (target.bot - target.top) * 0.75;
        if (full && !on) traits++;
        on = full;
      }
      return { x, double: traits > 1 };
    });
  }

  // Image d'une bande : pixels gris + position verticale dans la page
  const at = (band, x, y) => { const r = y - band.y; return r >= 0 && r < band.h ? band.data[r * band.w + x] : 255; };

  // Position locale de la 1re ligne de la portée (les scans sont souvent un peu penchés)
  function localTop(p, s, xa, xb) {
    const sp = (s.bot - s.top) / 4;
    let best = s.top, score = -1;
    for (let d = -Math.round(sp * 0.6); d <= Math.round(sp * 0.6); d++) {
      let n = 0;
      for (let k = 0; k < 5; k++) {
        const y = Math.round(s.top + k * sp) + d;
        for (let x = xa; x < xb; x += 2) if (p.g[y * p.w + x] < 170) n++;
      }
      if (n > score + (Math.abs(d) ? 0 : -1)) { score = n; best = s.top + d; }
    }
    return best;
  }

  // Amas d'encre (colonnes) sur la portée, lignes de portée effacées
  function columns(p, s, xa, xb) {
    const sp = (s.bot - s.top) / 4, cols = [];
    for (let x = xa; x < xb; x++) {
      let n = 0;
      for (let y = Math.round(s.top - 1.5 * sp); y <= s.bot + 1.5 * sp; y++) {
        if (p.g[y * p.w + x] >= 150) continue;
        const t = Math.round(sp * 0.3);
        // un trait de portée est fin : au-dessus et au-dessous, c'est blanc
        if (p.g[(y - t) * p.w + x] >= 150 && p.g[(y + t) * p.w + x] >= 150) continue;
        n++;
      }
      cols.push(n > 1);
    }
    const runs = [];
    cols.forEach((on, i) => {
      if (!on) return;
      const r = runs[runs.length - 1];
      if (r && xa + i - r.b <= 2) r.b = xa + i; else runs.push({ a: xa + i, b: xa + i });
    });
    return runs;
  }

  // Fin de la clé et de l'armure au début d'un système
  function prefixEnd(p, ink, s, limit) {
    const sp = ink.sp;
    const runs = columns(p, s, Math.round(ink.x0 + 0.8 * sp), limit).filter(r => r.b - r.a > 0.3 * sp);
    if (!runs.length) return Math.round(ink.x0 + 4.5 * sp);
    let end = runs[0].b;                                   // la clé
    for (const r of runs.slice(1)) {                       // puis les altérations de l'armure, serrées
      if (r.a - end > 1.5 * sp || r.b - r.a > 1.3 * sp) break;
      end = r.b;
    }
    return Math.round(end + 0.45 * sp);
  }

  // Mesure vide : rien sur la portée qu'un petit rectangle (la pause)
  function isRest(band, p, s, top, xa, xb) {
    const sp = (s.bot - s.top) / 4, m = Math.round(1.2 * sp);
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    for (let x = xa + m; x < xb - m; x++) for (let y = Math.round(top - 2.5 * sp); y <= top + 6.5 * sp; y++) {
      if (at(band, x, y) >= 140) continue;
      const k = Math.round((y - top) / sp);
      if (k >= 0 && k <= 4 && Math.abs(y - top - k * sp) <= 0.22 * sp) continue;   // ligne de portée
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 >= 0 && x1 - x0 < 2.2 * sp && y1 - y0 < 1.1 * sp && y0 > top + 0.6 * sp && y1 < top + 2.6 * sp;
  }

  // Toutes les mesures d'une partie, dans l'ordre
  function measures(pages, k, N, marks) {
    const list = [], prefixes = [], header = [];
    let number = 1;
    for (let n = 0; n < pages.length; n++) {
      const p = pages[n], info = p.ink;
      for (let i = 0; i < p.staves.length; i++) {
        const s = p.staves[i];
        if (s.inst !== k) continue;
        const first = i - (i % N), system = p.staves.slice(first, first + N), sp = info.sp;
        let bars = barlines(p, info, system, s);
        // Page un peu courbée : une mesure anormalement large cache sans doute une barre. On la recherche
        // avec les seules portées voisines, qui sont presque à la même hauteur.
        const widths = bars.slice(1).map((b, j) => b.x - bars[j].x).sort((a, b) => a - b);
        const usual = widths.length ? widths[widths.length >> 2] : 20 * sp;
        const j0 = Math.max(0, Math.min(system.length - 4, i - first - 1)), near = system.slice(j0, j0 + 4);
        const extra = [];
        let left = info.x0 + 8 * sp;
        for (const b of bars) {
          if (b.x - left > 1.5 * usual)
            extra.push(...barlines(p, info, near, s, 1, Math.round(left + 7 * sp), Math.round(b.x - 7 * sp)));
          left = b.x;
        }
        bars = bars.concat(extra).sort((a, b) => a.x - b.x);
        if (!bars.length) continue;
        const band = C.staffBand(p.g, p.w, p.h, info, i);
        const top0 = C.marksAbove(p.g, p.w, p.h, info, first, n ? 9.5 : 6.5);
        // Portée du haut : on retire de la bande les textes, replacés à part (sinon ils sont en double ou coupés)
        if (top0 && i === first) for (let y = 0; y < top0.h; y++) for (let x = 0; x < top0.w; x++) {
          if (top0.data[y * top0.w + x] >= 235) continue;
          const r = top0.y + y - band.y;
          if (r >= 0 && r < band.h) band.data[r * band.w + x] = 255;
        }
        const end = prefixEnd(p, info, s, bars[0].x);
        prefixes.push({ p, s, band, xa: Math.max(0, Math.round(info.x0 + 0.4 * sp)), xb: end });
        let xa = end;
        const before = list.length;
        bars.forEach(bar => {
          // Trop étroit pour une mesure : chiffrage, armure de fin de ligne… on le joint à la mesure voisine
          if (bar.x - xa < 7 * sp) {
            const prev = list[list.length - 1];
            if (list.length > before) { prev.xb = Math.min(p.w, bar.x + 2); prev.double = prev.double || bar.double; xa = prev.xb; }
            return;
          }
          const xb = bar.x;
          const top = localTop(p, s, xa, xb);
          const m = { p, s, band, xa, xb: Math.min(p.w, xb + Math.round(bar.double ? 0.8 * sp : 2)), top, number: number++,
            system: prefixes.length - 1, double: bar.double, marks: null };
          m.rest = isRest(band, p, s, top, xa, xb);
          list.push(m);
          xa = m.xb;
        });
        // Tempos et repères : rattachés à la mesure où ils commencent, sans être coupés
        if (marks && top0) for (const g of textGroups(top0, sp)) {
          // Pour les autres parties, on ne reprend que les tempos et repères, pas les liaisons ou « a2 » de la portée du haut
          if (i !== first && (g.h < 1.3 * sp || (g.x1 - g.x0 > 5 * sp && density(top0, g) < 0.12))) continue;
          const own = list.filter(m => m.system === prefixes.length - 1);
          const m = own.find(m => g.x0 < m.xb - 5 * sp) || own[own.length - 1];
          // La signature en haut à droite de la 1re page (arrangeur) va dans le titre, pas dans la musique
          if (!n && g.x1 > p.w * 0.85 && g.x0 > p.w * 0.6) { header.push({ band: top0, ...g }); continue; }
          if (m) (m.marks || (m.marks = [])).push({ band: top0, ...g, dx: g.x0 - m.xa, dy: g.y0 - system[0].top });
        }
      }
    }
    return { list, prefixes, header };
  }

  // Regroupe les lettres d'une bande de texte en blocs (un titre, un repère…)
  function textGroups(band, sp) {
    const used = [];
    for (let x = 0; x < band.w; x++) {
      let a = -1, b = -1;
      for (let y = 0; y < band.h; y++) if (band.data[y * band.w + x] < 170) { if (a < 0) a = y; b = y; }
      if (a < 0) continue;
      const g = used[used.length - 1];
      if (g && x - g.x1 <= 2 * sp) { g.x1 = x; g.a = Math.min(g.a, a); g.b = Math.max(g.b, b); }
      else used.push({ x0: x, x1: x, a, b });
    }
    return used.map(g => ({ x0: g.x0, x1: g.x1, y0: band.y + g.a, h: g.b - g.a + 1 }));
  }

  function density(band, g) {
    let n = 0;
    for (let y = g.y0 - band.y; y < g.y0 - band.y + g.h; y++) for (let x = g.x0; x <= g.x1; x++) if (band.data[y * band.w + x] < 170) n++;
    return n / ((g.x1 - g.x0 + 1) * g.h);
  }

  // Répartition des mesures en lignes
  function lines(list, room) {
    // Les mesures vides qui se suivent sont regroupées (sauf au passage d'un repère ou d'une double barre)
    const items = [];
    for (const m of list) {
      const prev = items[items.length - 1];
      if (m.rest && !m.marks && prev && prev.rest && !prev.m.double) { prev.count++; prev.last = m; continue; }
      items.push({ m, last: m, rest: m.rest, count: 1 });
    }
    for (const it of items) {
      const sp = (it.m.s.bot - it.m.s.top) / 4;
      it.w = it.count > 1 ? 16 * sp : it.m.xb - it.m.xa;
    }
    const out = [];
    let line = [], used = 0;
    for (const it of items) {
      const mark = it.m.marks && it.m.marks.some(g => g.h > 1.7 * (it.m.s.bot - it.m.s.top) / 4);
      if (line.length && (used + it.w > room * 1.04 || (mark && used > room * 0.72))) { out.push({ items: line, used }); line = []; used = 0; }
      line.push(it); used += it.w;
    }
    if (line.length) out.push({ items: line, used });
    return out;
  }

  const api = { barlines, prefixEnd, measures, lines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Gravure = api;
})(typeof window !== 'undefined' ? window : globalThis);
