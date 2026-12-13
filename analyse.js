/*
 * Musipart : analyse des en-têtes OCR pour découper un PDF de partitions en parties.
 * Fonctionne dans le navigateur (window.Musipart) et dans Node (module.exports) pour les tests.
 *
 * Entrée : une liste de pages { width, height, lines: [{ text, x0, x1, y0, y1 }] } (OCR du haut de chaque page).
 * Sortie : { title, composer, parts: [{ name, start, end, unsure }] } (pages numérotées à partir de 1).
 *
 * Mises en page reconnues :
 *  - classique : 1re page avec grand titre, « 1st FLUTE      By Leroy Anderson »,
 *    pages suivantes avec un petit en-tête centré « 1st Flute - 2 » ;
 *  - « flex » : 1re page avec « PART 1      Arranged by X » puis « Flute » en dessous,
 *    pages suivantes avec « PART 1 » / « Flute » centrés.
 */
(function (root) {
  'use strict';

  // ---------- Nettoyage des noms ----------

  const FLAT_MARKS = "(?:b»|bb»|bb|b>|b|»|>|’|'|\\*|:|;|®|P|p|s|♭|6|§)";
  const RE_FLAT = new RegExp('^([BEFAD])' + FLAT_MARKS + '$');

  // Corrige un segment (« Bb» CLARINET », « EP Alto Saxophone »…).
  function cleanSegment(seg) {
    let words = seg.trim().split(/\s+/).filter(Boolean);
    words = words.map((w, i) => {
      if (/^(Ist|lst|Ist\.|1st\.)$/i.test(w)) return '1st';
      if (/^(2nd\.|2na)$/i.test(w)) return '2nd';
      if (/^(3rd\.|3ra)$/i.test(w)) return '3rd';
      if (w === 'FHORN') return 'F Horn';
      // Signe bémol mal lu, seulement s'il est suivi d'un mot (pas « Es » isolé)
      if (RE_FLAT.test(w) && i < words.length - 1 && w !== 'Bass' ) return w[0] + '♭';
      if (/^(Bb|Eb)$/.test(w)) return w[0] + '♭';
      return w;
    });
    // « B Clarinet » : le bémol a disparu à la lecture (pas de clarinette en si naturel)
    if (/^[BE]$/.test(words[0] || '') && /^(Clarinet|Trumpet|Cornet|Saxophone|Alto|Tenor|Baritone|Bass|Euphonium|Trombone|Horn|Tuba)/i.test(words[1] || '')) words[0] += '♭';
    return words.join(' ');
  }

  function titleCase(s) {
    return s.split(' ').map(w => {
      if (/^[123](st|nd|rd|th)$/i.test(w)) return w.toLowerCase();
      if (/^([A-Z]\.)+[A-Z]?\.?$/.test(w)) return w;             // T.C., B.C.
      if (/^[A-Z]♭$/.test(w)) return w;
      return w.split('/').map(p => p === p.toUpperCase() && /[A-Z]{2,}/.test(p) ? p[0] + p.slice(1).toLowerCase() : p).join('/');
    }).join(' ');
  }

  function cleanInstrument(raw) {
    let s = (raw || '').replace(/[|“”"‘`~_©°•{}\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.replace(/([,.])[,.]+/g, '$1');
    s = s.split(/\s*\/\s*/).map(cleanSegment).join('/');
    // Déchets de début : chiffres ou signes isolés (sauf 1st, 2nd…)
    s = s.replace(/^((?![123](st|nd|rd)\b)[^A-Za-z♭]{1,4}\s+)+/, '');
    // Déchets de fin : petits mots parasites (« Oboe + », « Violin a », « Cello 8s »)
    s = s.replace(/[\s\-–—,:;+=]+$/, '');
    s = s.replace(/(\s+((?!T\.C\.|B\.C\.)[^\s]{1,2}|[a-z]{1,3}))+$/, '');
    s = s.replace(/[\s\-–—.,:;+=]+$/, '').replace(/([A-Z]\.[A-Z])$/, '$1.');
    return titleCase(s.trim());
  }

  // Clé de comparaison entre deux lectures d'un même nom
  function key(name) {
    return cleanInstrument(name).toLowerCase().replace(/♭/g, 'b').replace(/[^a-z0-9]/g, '');
  }

  // « PART 1 », « PARTS » (= PART 5), « PART§ », « PARTIE 2 », « PERCUSSION 1 »
  const RE_GENERIC = /^(PART(?:IE)?|Part(?:ie)?|PERCUSSION|Percussion)\s*([0-9SsIl§|]{1,2})?\s*$/;
  function genericLabel(t) {
    const m = t.trim().match(RE_GENERIC);
    if (!m) return null;
    let n = (m[2] || '').replace(/[Ss§]/, '5').replace(/[Il|]/, '1');
    if (/^PART/i.test(m[1]) && !n) return null;
    const word = /^PART/i.test(m[1]) ? (/IE$/i.test(m[1]) ? 'Partie' : 'Part') : 'Percussion';
    return (word + ' ' + n).trim();
  }

  // ---------- Lecture d'une page ----------

  const RE_CONT = /^(.*[A-Za-z].*?)\s*[-–—]\s*(\d{1,2})\s*$/;
  // Mention d'auteur : « By X », « Arranged by X », « Transcribed by X », « Arr. X », « Par X »…
  const RE_CREDIT = /(?:^|\s)((?:Music |Words and Music |Musique )?[Bb]y|BY|Par|PAR|Musique de|Arranged by|ARRANGED BY|Arr\.|arr\.|Transcribed by|Orchestrated by|Arrangement\s*:?|Arrangé par|Arr\. par)\s+([A-Za-zÀ-ÿ].+)$/;

  function letterRatio(t) {
    const s = t.replace(/\s/g, '');
    return s ? (s.match(/[A-Za-zÀ-ÿ♭\/.,()]/g) || []).length / s.length : 0;
  }
  function looksLabel(t) {
    return /[A-Za-z]{3,}/.test(t) && letterRatio(t) > 0.8 && t.length <= 70;
  }
  function isCentered(l, width) {
    return Math.abs((l.x0 + l.x1) / 2 - width / 2) < width * 0.14;
  }
  function credit(text) {
    const m = text.match(RE_CREDIT);
    if (!m) return null;
    const kind = /arr|transcri|orches/i.test(m[1]) ? 'arranger' : 'composer';
    return { label: text.slice(0, m.index).trim(), person: m[2].trim(), kind };
  }

  function analysePage(p) {
    const res = { kind: 'unknown' };
    const lines = p.lines.filter(l => l.text && l.text.trim()).map(l => Object.assign({}, l, { text: l.text.trim() }))
      .sort((a, b) => a.y0 - b.y0);
    const top = lines.filter(l => l.y0 < p.height * 0.6);
    const heights = top.map(l => l.y1 - l.y0).sort((a, b) => a - b);
    const med = heights.length ? heights[Math.floor(heights.length / 2)] : 0;

    // Ligne juste en dessous, alignée à gauche ou centrée comme `l`
    const below = (l, centered) => top.find(o => o !== l && o.y0 > l.y0 + (l.y1 - l.y0) * 0.6 && o.y0 - l.y1 < (l.y1 - l.y0) * 1.6 &&
      (centered ? isCentered(o, p.width) : Math.abs(o.x0 - l.x0) < p.width * 0.05));

    // 1) Page de suite : en-tête centré « Nom - 2 » ou « PART 1 » + « Flute »
    for (const l of top) {
      if (!isCentered(l, p.width) || l.y0 > p.height * 0.45) continue;
      const m = l.text.match(RE_CONT);
      if (m && Number(m[2]) >= 2 && looksLabel(m[1])) {
        return { kind: 'cont', name: m[1], num: Number(m[2]) };
      }
      const g = genericLabel(l.text);
      if (g) {
        const nxt = below(l, true);
        const instr = nxt && looksLabel(nxt.text) && !credit(nxt.text) ? nxt.text : '';
        return { kind: 'cont', name: instr, group: g };
      }
    }

    // 2) Première page : mention d'auteur à droite, partie à gauche, grand titre centré au-dessus
    let firstCredit = null;
    for (const l of top) {
      const c = credit(l.text);
      if (!c) continue;
      if (!res.person || (c.kind === 'composer' && res.personKind !== 'composer')) {
        res.person = c.person; res.personKind = c.kind;
      }
      if (!firstCredit) firstCredit = l;
      if (res.label === undefined && c.label && l.x0 < p.width * 0.3) {
        const g = genericLabel(c.label);
        if (g) {
          const nxt = below(l, false);
          res.group = g;
          res.label = nxt && looksLabel(nxt.text) && !credit(nxt.text) ? nxt.text : '';
        } else if (looksLabel(c.label) && !/maestoso|andante|allegro|moderato|tempo|waltz|swing/i.test(c.label)) {
          res.label = c.label;
        }
      }
    }
    // Partie seule à gauche sans mention sur la même ligne (« TIMPANI » sous le titre)
    let best = null;
    for (const l of top) {
      if (firstCredit && l.y0 >= firstCredit.y0) continue;      // le titre est au-dessus des mentions
      if (l.y0 > p.height * 0.5) continue;
      if (l.x1 - l.x0 > p.width * 0.2 && /[A-Za-z]{3,}/.test(l.text) && (!best || l.y1 - l.y0 > best.y1 - best.y0)) best = l;
    }
    if (best && (best.y1 - best.y0) >= Math.max(med, 1) * 1.15 && isCentered(best, p.width)) res.title = best.text;
    if (res.title || res.label !== undefined) res.kind = 'start';
    return res;
  }

  // ---------- Assemblage ----------

  // Vote majoritaire sur les mots : élimine le bruit OCR (tampons, annotations…)
  function consensus(texts) {
    texts = texts.filter(Boolean).map(t => t.replace(/[|“”"‘’`~_*•»]/g, ' ').replace(/\s+/g, ' ').trim());
    if (!texts.length) return '';
    const count = new Map();
    for (const t of texts) for (const w of new Set(t.split(' '))) count.set(w, (count.get(w) || 0) + 1);
    const min = Math.max(1, Math.ceil(texts.length * 0.5));
    let bestLine = texts[0], bestScore = -1;
    for (const t of texts) {
      const s = t.split(' ').filter(w => count.get(w) >= min).length;
      if (s > bestScore) { bestScore = s; bestLine = t; }
    }
    return bestLine.split(' ').filter(w => count.get(w) >= min).join(' ') || bestLine;
  }

  function nice(s) {
    // Titre ou nom tout en capitales → « Un Titre Lisible »
    const small = new Set(['a', 'an', 'the', 'of', 'and', 'de', 'du', 'des', 'la', 'le', 'les', 'et']);
    if (s !== s.toUpperCase()) return s;
    return s.toLowerCase().split(' ').map((w, i) => (i > 0 && small.has(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }

  function mostCommon(names) {
    const m = new Map();
    for (const n of names) { const c = cleanInstrument(n); if (c && /[A-Za-z]{3,}/.test(c)) m.set(c, (m.get(c) || 0) + 1); }
    let best = '', bc = 0;
    for (const [n, c] of m) if (c > bc || (c === bc && n.length > best.length)) { best = n; bc = c; }
    return best;
  }

  function words(s) { return new Set(key(s).length ? cleanInstrument(s).toLowerCase().replace(/♭/g, 'b').split(/[^a-z0-9]+/).filter(w => w.length >= 3) : []); }

  function analyse(pages) {
    const info = pages.map(analysePage);
    const parts = [];
    let cur = null;
    const sig = r => key((r.group || '') + ' ' + (r.name || ''));
    info.forEach((r, i) => {
      const n = i + 1;
      let newPart = r.kind === 'start' || !cur;
      // Page de suite dont l'en-tête change : nouvelle partie (PDF sans page de titre)
      if (!newPart && r.kind === 'cont' && cur.conts.length) {
        const last = cur.conts[cur.conts.length - 1];
        if (sig(r) !== sig(last) && (r.num === undefined || r.num <= 2)) newPart = true;
      }
      if (newPart) {
        cur = { start: n, end: n, first: r.kind === 'start' ? r : null, conts: [] };
        parts.push(cur);
      } else cur.end = n;
      if (r.kind === 'cont') cur.conts.push(r);
    });

    const out = parts.map(p => {
      const f = p.first || {};
      const startName = cleanInstrument(f.label || '');
      const contName = mostCommon(p.conts.map(c => c.name || ''));
      const groups = [f.group, ...p.conts.map(c => c.group)].filter(Boolean);
      const gc = new Map();
      for (const g of groups) gc.set(g, (gc.get(g) || 0) + 1);
      const group = [...gc].sort((a, b) => b[1] - a[1]).map(e => e[0])[0] || '';
      // La 1re page est souvent plus complète (« 1st B♭ Clarinet ») mais plus bruitée (tampons).
      // On la garde si elle concorde avec les pages de suite, sinon on préfère les pages de suite.
      let name = startName;
      if (contName) {
        const a = words(startName), b = words(contName);
        const common = [...b].filter(w => a.has(w)).length;
        if (!startName || startName.length < 3 || common < Math.max(1, Math.ceil(b.size / 2))) name = contName;
      }
      let unsure = !name;
      if (group) name = name ? `${name} (${group})` : group;
      return { name: name || ('Partie p. ' + p.start), start: p.start, end: p.end, unsure: unsure || !p.first };
    });

    const title = nice(consensus(info.filter(r => r.title).map(r => r.title)));
    const persons = info.filter(r => r.person);
    const composers = persons.filter(r => r.personKind === 'composer');
    let composer = consensus((composers.length ? composers : persons).map(r => r.person));
    composer = nice(composer.replace(/[^A-Za-zÀ-ÿ.\-' ]/g, '').replace(/\s+/g, ' ').trim());
    return { title, composer, parts: out, pages: info };
  }


  // ---------- Familles d'instruments ----------

  const FAMILIES = [
    { key: 'wood', icon: '🪈', label: 'Bois' },
    { key: 'sax', icon: '🎷', label: 'Saxophones' },
    { key: 'brass', icon: '🎺', label: 'Cuivres' },
    { key: 'perc', icon: '🥁', label: 'Percussions' },
    { key: 'str', icon: '🎻', label: 'Cordes' },
  ];
  const OTHER = { key: 'other', icon: '🎵', label: 'Autre' };
  // Noms d'instruments (le nom principal, pas la tessiture : « Alto », « Bass », « Tenor » ne suffisent pas)
  const NOUNS = [
    ['perc', /percussion|drum|timpani|timbale|cym|bells|mallet|xylo|glock|chimes|triangle|caisse|batterie|vibraphone|marimba|tambourine|tambourin|claves|wood ?block|clochette|grosse caisse/],
    ['wood', /flute|flûte|piccolo|oboe|hautbois|bassoon|basson|clarinet|clarinette|recorder|fl[uû]te/],
    ['sax', /sax/],
    ['brass', /trumpet|trompette|cornet|horn|\bcor\b|trombone|tuba|euphonium|baritone|baryton|bugle|flugel|sousaphone/],
    ['str', /violin|violon|viola|cello|violoncelle|string|contrebasse|double bass|harp|harpe|guitar|guitare|piano|keyboard|clavier/],
  ];
  function family(name) {
    // On regarde le premier instrument cité (« B♭ Clarinet/B♭ Trumpet » → Bois)
    const seg = (name || '').toLowerCase().replace(/\(.*?\)/g, ' ').split('/')[0].trim();
    let best = null, pos = -1;
    if (/english horn|cor anglais/.test(seg)) best = 'wood';
    else if (/sax/.test(seg)) best = 'sax';   // « Saxophone baryton », « Baritone Sax »
    else for (const [k, re] of NOUNS) {
      const r = new RegExp(re.source, 'g'); let m;
      while ((m = r.exec(seg))) if (m.index > pos || (m.index === pos && !best)) { pos = m.index; best = k; }
    }
    if (!best && /\bbass\b|\bbasse\b/.test(seg)) best = /[be]♭|\b[be]b\b/.test(seg) ? 'brass' : 'str'; // « E♭ Bass » = tuba, « Bass » = contrebasse
    if (!best && /^alto$/.test(seg)) best = 'str';
    if (!best && /percussion/.test((name || '').toLowerCase())) best = 'perc';
    return FAMILIES.find(f => f.key === best) || OTHER;
  }

  const api = { analyse, analysePage, cleanInstrument, consensus, family, FAMILIES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Musipart = api;
})(typeof window !== 'undefined' ? window : globalThis);
