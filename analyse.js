/*
 * Musipart : analyse des en-têtes OCR pour découper un PDF de partitions en parties.
 * Fonctionne dans le navigateur (window.Musipart) et dans Node (module.exports) pour les tests.
 *
 * Entrée : une liste de pages { width, lines: [{ text, x0, x1, y0, y1 }] } (OCR du haut de chaque page).
 * Sortie : { title, composer, parts: [{ name, start, end }] } (pages numérotées à partir de 1).
 */
(function (root) {
  'use strict';

  // Corrige les confusions OCR fréquentes dans un nom d'instrument.
  function cleanInstrument(raw) {
    let s = ' ' + raw.replace(/[|“”"‘’'`~_*©®°•]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
    s = s.replace(/ (Ist|lst|Ist\.|1 st) /gi, ' 1st ')
      .replace(/ (2 nd|2nd\.) /gi, ' 2nd ')
      .replace(/ (3 rd|3rd\.) /gi, ' 3rd ')
      .replace(/ ([BEF])\s?(b»|»|>|b>|bb»|bb|b|♭|6) /g, ' $1♭ ')
      .replace(/ (Bb|Eb) /g, (m, k) => ' ' + k[0] + '♭ ')
      .replace(/ FHORN /gi, ' F HORN ')
      .replace(/ Es /g, ' E♭ ');
    s = s.trim();
    // Retire les déchets de début (chiffres, ponctuation isolée) sans toucher à "1st", "2nd"…
    s = s.replace(/^((?![123](st|nd|rd)\b)[^A-Za-z]{1,4}\s+)+/, '');
    s = s.replace(/[\s\-–—.,:;]+$/, '');
    return titleCase(s);
  }

  function titleCase(s) {
    return s.split(' ').map(w => {
      if (/^[123](st|nd|rd|th)$/i.test(w)) return w.toLowerCase();
      if (/^[A-Z]\.[A-Z]\.?$/.test(w)) return w; // T.C.
      if (/^[A-Z]♭$/.test(w)) return w;
      if (w === w.toUpperCase() && w.length > 1) return w[0] + w.slice(1).toLowerCase();
      return w;
    }).join(' ');
  }

  // Normalise un nom pour comparer deux variantes OCR ("Ist Flute" ~ "1st Flute").
  function key(name) {
    return cleanInstrument(name).toLowerCase().replace(/[♭]/g, 'b').replace(/[^a-z0-9]/g, '');
  }

  const RE_CONT = /^(.*[A-Za-z].*?)\s*[-–—]\s*(\d{1,2})\s*$/;
  const RE_BY = /^(.*?)\s*\b(?:By|BY|Par|PAR|Music by|Musique de)\s+(.+)$/;
  const RE_CREDIT = /(transcri|arrang|arr\.|orchestr|adapt|edited|harmoni)/i;

  function isCentered(l, width) {
    const c = (l.x0 + l.x1) / 2;
    return Math.abs(c - width / 2) < width * 0.16;
  }

  // Analyse une page : en-tête de suite ("Flute - 2") ou première page d'une partie.
  function analysePage(p) {
    const res = { kind: 'unknown' };
    const lines = p.lines.filter(l => l.text && l.text.trim());
    const heights = lines.map(l => l.y1 - l.y0).sort((a, b) => a - b);
    const med = heights.length ? heights[Math.floor(heights.length / 2)] : 0;

    // 1) En-tête de suite, petit, centré, du type "Nom - 2"
    for (const l of lines) {
      const t = l.text.trim();
      const m = t.match(RE_CONT);
      if (m && isCentered(l, p.width) && Number(m[2]) >= 2 && l.y0 < p.height * 0.6) {
        res.kind = 'cont';
        res.name = m[1];
        res.num = Number(m[2]);
        return res;
      }
    }
    // 2) Première page : une ligne "INSTRUMENT By Compositeur" et un grand titre centré
    for (const l of lines) {
      const m = l.text.trim().match(RE_BY);
      if (m && l.x0 < p.width * 0.35 && !RE_CREDIT.test(m[1])) {
        res.kind = 'start';
        res.name = m[1];
        res.composer = m[2];
        res.byY = l.y0;
        break;
      }
    }
    let best = null;
    for (const l of lines) {
      const h = l.y1 - l.y0;
      if (res.byY !== undefined && l.y0 >= res.byY) continue; // le titre est au-dessus de la ligne « By »
      if (l.y0 > p.height * 0.5) continue;
      if (l.x1 - l.x0 > p.width * 0.2 && /[A-Za-z]{3,}/.test(l.text) && (!best || h > best.y1 - best.y0)) best = l;
    }
    if (best && (best.y1 - best.y0) >= Math.max(med, 1) * 1.15 && isCentered(best, p.width)) {
      res.title = best.text.trim();
      if (res.kind !== 'start') { res.kind = 'start'; res.name = ''; }
    }
    return res;
  }

  // Vote majoritaire sur les mots : élimine le bruit OCR (annotations manuscrites…).
  function consensus(texts) {
    texts = texts.filter(Boolean).map(t => t.replace(/[|“”"‘’`~_]/g, ' ').replace(/\s+/g, ' ').trim());
    if (!texts.length) return '';
    const count = new Map();
    for (const t of texts) for (const w of new Set(t.split(' '))) count.set(w, (count.get(w) || 0) + 1);
    const min = Math.max(1, Math.ceil(texts.length * 0.5));
    // Ligne qui contient le plus de mots "majoritaires", puis on garde ces mots dans l'ordre.
    let bestLine = texts[0], bestScore = -1;
    for (const t of texts) {
      const s = t.split(' ').filter(w => count.get(w) >= min).length;
      if (s > bestScore) { bestScore = s; bestLine = t; }
    }
    const out = bestLine.split(' ').filter(w => count.get(w) >= min).join(' ');
    return out || bestLine;
  }

  function mostCommon(names) {
    const m = new Map();
    for (const n of names) { const c = cleanInstrument(n); if (c) m.set(c, (m.get(c) || 0) + 1); }
    let best = '', bc = 0;
    for (const [n, c] of m) if (c > bc || (c === bc && n.length > best.length)) { best = n; bc = c; }
    return best;
  }

  function analyse(pages) {
    const info = pages.map(analysePage);
    const parts = [];
    let cur = null;
    info.forEach((r, i) => {
      const n = i + 1;
      const newPart = r.kind === 'start' ||
        !cur ||
        (r.kind === 'cont' && cur.contNames.length && key(r.name) !== key(cur.contNames[cur.contNames.length - 1]) &&
          r.num <= 2);
      if (newPart) {
        cur = { start: n, end: n, startName: r.kind === 'start' ? r.name : '', contNames: [], unsure: r.kind !== 'start' };
        if (r.kind === 'cont') cur.contNames.push(r.name);
        parts.push(cur);
      } else {
        cur.end = n;
        if (r.kind === 'cont') cur.contNames.push(r.name);
      }
    });

    const out = parts.map(p => {
      // Le nom de la première page est le plus complet (ex. « 1st B♭ Clarinet ») ;
      // les en-têtes de suite (« 1st Clarinet - 2 ») servent de secours.
      let name = p.startName ? cleanInstrument(p.startName) : '';
      const contName = p.contNames.length ? mostCommon(p.contNames) : '';
      if (!name || name.length < 3 || !/[A-Za-z]{3,}/.test(name)) name = contName;
      return { name: name || ('Partie p. ' + p.start), start: p.start, end: p.end, unsure: p.unsure || !name };
    });

    const title = consensus(info.filter(r => r.title).map(r => r.title));
    let composer = consensus(info.filter(r => r.composer).map(r => r.composer));
    composer = composer.replace(/[^A-Za-zÀ-ÿ.\-' ]/g, '').trim();
    return { title, composer, parts: out, pages: info };
  }

  const api = { analyse, analysePage, cleanInstrument, consensus };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Musipart = api;
})(typeof window !== 'undefined' ? window : globalThis);
