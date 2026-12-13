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
    if (p.half) return analysePageSpread(p);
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
    const cap = w => w.charAt(0).toUpperCase() + w.slice(1);
    return s.toLowerCase().split(' ').map((w, i) => {
      const m = w.match(/^([a-z]')(.+)$/);                     // « l'arbre » → « l'Arbre »
      if (m) return (i > 0 ? m[1] : cap(m[1])) + cap(m[2]);
      return (i > 0 && small.has(w)) ? w : cap(w);
    }).join(' ');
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
    if (pages.some(p => p.half)) return analyseSpread(pages);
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


  // ---------- Livrets scannés : feuilles A3 coupées en deux pages A4 ----------
  // En-têtes du type « 4 PICCOLO C » (page de gauche) ou « PICCOLO C 3 » (page de droite),
  // 1re page avec grand titre centré, nom de la partie en dessous à gauche, compositeur à droite.

  const RE_TEMPO = /moder|allegr|andant|lento|adagio|largo|presto|tempo|maestoso|vivace|\(\s*[J♩|]?\s*=|=\s*\d/i;
  const RE_FLATTOK = /^[A-G]b$/;
  function romanTok(t) { return /^[I1l|!i]{1,3}$/.test(t) ? 'I'.repeat(t.length) : null; }

  // Nom de partie lu sur un en-tête → mots nettoyés (numéro de page et bruit retirés)
  function spreadTokens(raw) {
    let t = (raw || '').replace(/[“”"‘`~_©°•{}\[\]]/g, ' ').replace(/’/g, "'").replace(/\s*\+\s*/g, ' + ').replace(/\)(?=[A-Za-z])/g, ') ').trim().split(/\s+/).filter(Boolean);
    t = t.map(w => romanTok(w) || w);
    const junk = w => !/[A-Za-zÀ-ÿ0-9]/.test(w) || (/^[a-zà-ÿ]{1,2}[^A-Za-z]*$/.test(w) && !/^(ut|sib)$/.test(w));
    let lead = false;
    while (t.length && (/^\d{1,2}[.,;:]?$/.test(t[0]) || (junk(t[0]) && !RE_FLATTOK.test(t[0])))) { if (/\d/.test(t[0])) lead = true; t.shift(); }
    for (;;) {
      const w = t[t.length - 1];
      if (w === undefined) break;
      if (junk(w) || (!lead && /^\d{1,2}$/.test(w) && +w >= 2)) { t.pop(); continue; }
      break;
    }
    return t.map(w => RE_FLATTOK.test(w) ? w[0] + '♭' : w);
  }
  function spreadKey(toks) { return toks.map(w => w.toLowerCase().replace(/♭/g, 'b').replace(/[^a-z0-9à-ÿ]/g, '')).filter(Boolean); }
  function spreadDisplay(toks) {
    return toks.map(w => {
      if (/^I{1,3}$/.test(w) || /^[A-G]♭$/.test(w) || /^[A-Z]$/.test(w)) return w;
      if (w === w.toUpperCase() && /[A-Z]{2,}/.test(w)) return w.replace(/[A-ZÀ-Ý]+/g, (m, i) => i === w.search(/[A-ZÀ-Ý]/) ? m[0] + m.slice(1).toLowerCase() : m.toLowerCase());
      return w;
    }).join(' ').replace(/\b1 \+ 11\b/, 'I + II');
  }
  function editDist(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  const isNum = w => /^(i{1,3}|\d+)$/.test(w);
  // Deux noms lus sont-ils la même partie ? (numéros I/II/III comparés à part)
  function sameName(a, b, ignoreNumbers) {
    if (!a.length || !b.length || a.length !== b.length) return false;
    return a.every((w, i) => {
      const v = b[i];
      if (w === v) return true;
      if (isNum(w) || isNum(v)) return !!ignoreNumbers && isNum(w) && isNum(v);
      return w.length >= 4 && editDist(w, v) <= (w.length >= 7 ? 2 : 1);
    });
  }
  const upperRatio = t => { const l = t.match(/[A-Za-zÀ-ÿ]/g) || []; return l.length ? (t.match(/[A-ZÀ-Ý]/g) || []).length / l.length : 0; };

  function analysePageSpread(p) {
    if (p.blank) return { kind: 'blank' };
    const W = p.width;
    const lines = p.lines.filter(l => l.text && l.text.trim()).map(l => Object.assign({}, l, { text: l.text.trim() }))
      .sort((a, b) => a.y0 - b.y0);
    // En-tête de page de suite (nom de la partie tout en haut)
    let head = null;
    for (const l of lines) {
      if (l.y0 > W * 0.2) break;
      if (RE_TEMPO.test(l.text)) continue;
      const toks = spreadTokens(l.text);
      const firstWord = toks.find(w => !/^[A-G]♭$/.test(w));
      if (!firstWord || !/^[A-ZÀ-Ý][A-ZÀ-Ý']{2,}/.test(firstWord)) continue;
      if ((toks.join('').match(/[A-Za-zÀ-ÿ]/g) || []).length < 4) continue;
      head = { line: l, toks }; break;
    }
    // Page de début : grand titre centré en capitales, au-dessus de tout le reste
    let title = null;
    for (const l of lines) {
      if (l.y0 > W * 0.3 || !isCentered(l, W)) continue;
      if (letterRatio(l.text) < 0.8 || upperRatio(l.text) < 0.8 || l.text.split(/\s+/).length < 2) continue;
      if (!/[A-ZÀ-Ý]{5,}/.test(l.text)) continue;
      if (!title || l.y1 - l.y0 > title.y1 - title.y0) title = l;
    }
    if (title && (!head || title.y0 < head.line.y0)) {
      const res = { kind: 'start', title: title.text, people: [] };
      const th = title.y1 - title.y0;
      const cands = lines.filter(l => l.y0 > title.y1 - th * 0.3 && l.y0 < title.y1 + W * 0.12 && l.x0 < W * 0.3 &&
        !RE_TEMPO.test(l.text) && /[A-Za-z]{3,}/.test(l.text));
      const used = [];
      if (cands[0]) {
        used.push(cands[0]);
        const h = cands[0].y1 - cands[0].y0;
        const second = cands.find(o => o !== cands[0] && o.y0 > cands[0].y0 && o.y0 - cands[0].y1 < h * 1.6 && Math.abs(o.x0 - cands[0].x0) < W * 0.04);
        if (second) used.push(second);
      }
      const toks = spreadTokens(used.map(l => l.text).join(' '));
      if (toks.length && /[A-Za-z]{3,}/.test(toks.join(''))) { res.toks = toks; res.key = spreadKey(toks); res.name = spreadDisplay(toks); }
      const labelWords = new Set((res.key || []));
      for (const l of lines) {
        if (l.y0 < title.y1 - th * 0.3 || used.includes(l) || l === title) continue;
        for (const m of l.text.matchAll(/\b([A-ZÀ-Ý]{3,}(?:[ -][A-ZÀ-Ý]{3,}){1,2})\b/g)) {
          if (m[1].split(/[ -]/).some(w => labelWords.has(w.toLowerCase()))) continue;
          res.people.push(m[1]);
        }
      }
      return res;
    }
    // Page de suite : nom de la partie en haut, avec le numéro de page avant ou après
    if (head) return { kind: 'cont', toks: head.toks, key: spreadKey(head.toks), name: spreadDisplay(head.toks) };
    return { kind: 'unknown' };
  }

  // « 3, 4, 5, 2, 1 » → « 3-5, 2, 1 »
  function rangeText(list) {
    const out = [];
    for (let i = 0; i < list.length;) {
      let j = i;
      while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
      out.push(j > i ? `${list[i]}-${list[j]}` : `${list[i]}`);
      i = j + 1;
    }
    return out.join(', ');
  }

  function analyseSpread(pages) {
    const info = pages.map(analysePage);
    // Titre collé au nom de la partie par l'OCR (« ALT SAXOFOON LE CHANT DE L'ARBRE ») : c'est une page de début
    const titles = info.filter(r => r.title).map(r => r.title.replace(/[’‘`]/g, "'").replace(/'\s+/g, "'"));
    const titleWords = new Set(consensus(titles).toLowerCase().split(/[^a-zà-ÿ]+/).filter(w => w.length >= 4));
    if (titleWords.size >= 2) info.forEach((r, i) => {
      if (r.kind !== 'cont') return;
      const k = r.key.map(w => w.replace(/^[a-z]'/, ''));
      const at = k.findIndex(w => titleWords.has(w));
      if (at < 0 || k.filter(w => titleWords.has(w)).length < 2) return;
      const toks = r.toks.slice(0, at);
      info[i] = { kind: 'start', people: [] };
      if (toks.length) Object.assign(info[i], { toks, key: spreadKey(toks), name: spreadDisplay(toks) });
    });
    const sheets = [];
    pages.forEach((p, i) => {
      const s = sheets[sheets.length - 1];
      if (s && s.id === p.sheet) s.items.push(i); else sheets.push({ id: p.sheet, items: [i] });
    });
    const parts = [];
    let cur = null;
    for (const s of sheets) {
      const music = s.items.filter(i => info[i].kind !== 'blank');
      if (!music.length) continue;                      // feuille vide ou couverture
      const named = music.filter(i => info[i].kind === 'cont');
      const hasStart = music.some(i => info[i].kind === 'start');
      let join = false;
      if (cur) {
        // On compare les en-têtes des pages de suite (le nom sous le titre est souvent mal lu)
        if (!cur.keys.length || !named.length) join = true;
        else join = named.some(i => cur.keys.some(k => sameName(info[i].key, k)));
        // La page de début qui manquait à la partie, malgré un I/II mal lu
        if (!join && hasStart && !cur.hasStart && named.some(i => cur.keys.some(k => sameName(info[i].key, k, true)))) join = true;
        if (hasStart && cur.hasStart) join = false;    // une seule page de début par partie
      }
      if (!join) { cur = { items: [], keys: [], hasStart: false }; parts.push(cur); }
      for (const i of music) cur.items.push(i);
      for (const i of named) cur.keys.push(info[i].key);
      if (hasStart) cur.hasStart = true;
    }

    const out = parts.map(p => {
      // Ordre du livret : pages avant la 1re page = fin de la partie (à l'envers), pages après = suite
      const si = p.items.findIndex(i => info[i].kind === 'start');
      const order = si < 0 ? p.items.slice() : [p.items[si], ...p.items.slice(si + 1), ...p.items.slice(0, si).reverse()];
      const pool = p.items.filter(i => info[i].kind === 'cont');
      const src = pool.length ? pool : p.items.filter(i => info[i].key);
      let best = null, bc = 0;
      for (const i of src) {
        const same = src.filter(j => sameName(info[i].key, info[j].key));
        const c = same.length + same.filter(j => info[j].name === info[i].name).length / 100;
        if (c > bc) { bc = c; best = i; }
      }
      const list = order.map(i => i + 1);
      const variants = [];
      for (const i of p.items) if (info[i].key) {
        const v = variants.find(x => x.key.join(' ') === info[i].key.join(' '));
        if (v) v.n++; else variants.push({ key: info[i].key, name: info[i].name, n: 1 });
      }
      return {
        key: best !== null ? info[best].key : null, votes: bc, variants,
        name: best !== null ? info[best].name : 'Partie p. ' + Math.min(...list),
        start: Math.min(...list), end: Math.max(...list), range: rangeText(list),
        unsure: best === null || si < 0
      };
    });

    // Deux parties du même nom (I lu II…) : l'une prend la variante qu'elle est seule à porter
    const byName = new Map();
    out.forEach(o => { const k = o.key ? o.key.join(' ') : ''; if (k) byName.set(k, (byName.get(k) || []).concat([o])); });
    const taken = new Set(byName.keys());
    for (const group of byName.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => b.votes - a.votes);
      for (const o of group.slice(1)) {
        const alt = o.variants.filter(v => !taken.has(v.key.join(' ')) && sameName(v.key, o.key, true)).sort((a, b) => b.n - a.n)[0];
        if (alt) { o.name = alt.name; taken.add(alt.key.join(' ')); }
      }
    }
    out.forEach(o => { delete o.key; delete o.votes; delete o.variants; });
    const title = nice(consensus(titles));
    const count = new Map();
    for (const r of info) for (const n of r.people || []) count.set(n, (count.get(n) || 0) + 1);
    let composer = '', cc = 0;
    for (const [n, c] of count) if (c > cc) { composer = n; cc = c; }
    if (cc < 2 && titles.length > 1) composer = '';
    return { title, composer: nice(composer), parts: out, pages: info, spread: true };
  }

  // ---------- Noms en français ----------
  // « 2nd B♭ Clarinet » → « Clarinette 2 », « Hoorn I F » → « Cor 1 en fa », « Pauken Timpani » → « Timbales ».
  // Renvoie '' si l'instrument n'est pas reconnu (on garde alors le nom d'origine).
  const ORD_NUM = { first: '1', second: '2', third: '3' };
  function frSegment(seg, whole) {
    const s = ' ' + seg.toLowerCase().replace(/♭/g, 'b').replace(/[^a-zà-ÿ0-9.+]+/g, ' ') + ' ';
    const has = re => re.test(s);
    const flat = (has(/ eb /) || /E♭/.test(seg)) ? 'mi♭' : (has(/ bb /) || /B♭/.test(seg)) ? 'si♭' : '';
    let base = '', key = '';
    if (has(/english horn|cor anglais/)) base = 'Cor anglais';
    else if (has(/piccolo/)) base = 'Piccolo';
    else if (has(/flute|fluit|flûte/)) base = has(/ alto /) ? 'Flûte alto' : 'Flûte';
    else if (has(/oboe|hobo|hautbois/)) base = 'Hautbois';
    else if (has(/bassoon|fagot|basson/)) base = 'Basson';
    else if (has(/sax/)) base = 'Saxophone' + (has(/soprano/) ? ' soprano' : has(/ alto | alt /) ? ' alto' : has(/tenor|ténor/) ? ' ténor' : has(/bariton|baryton/) ? ' baryton' : has(/ bass | bas | basse /) ? ' basse' : '');
    else if (has(/clarinet|klarinet/)) {
      base = has(/contra/) ? 'Clarinette contrebasse' : has(/ alto | alt /) ? 'Clarinette alto' : has(/ bass | bas | basse /) ? 'Clarinette basse' : flat === 'mi♭' ? 'Petite clarinette mi♭' : 'Clarinette';
      if (has(/ solo /)) base += ' solo';
    }
    else if (has(/flugel|flügel|bugel|bugle/)) base = 'Bugle';
    else if (has(/cornet/)) base = 'Cornet';
    else if (has(/trumpet|trompet/)) base = 'Trompette';
    else if (has(/bariton|baryton|tenor hoorn|tenorhoorn|tenor horn/)) base = 'Baryton';
    else if (has(/horn|hoorn| cor /)) { base = 'Cor'; key = has(/ f | fa /) ? ' en fa' : flat ? ' en ' + flat : ''; }
    else if (has(/trombone|posaune/)) base = has(/ bass /) ? 'Trombone basse' : 'Trombone';
    else if (has(/euphonium/)) base = 'Euphonium';
    else if (has(/tuba/)) base = 'Tuba' + (has(/ c | ut /) ? ' ut' : flat ? ' ' + flat : '');
    else if (has(/string ?bass|strijkbas|double bass|contrebasse à cordes/)) base = 'Contrebasse à cordes';
    else if (has(/timpani|pauken|timbales/)) base = 'Timbales';
    else if (has(/mallet|xylo|glock|marimba|vibra/)) base = 'Claviers';
    else if (has(/drum ?set|batterie/)) base = 'Batterie';
    else if (has(/percussion|slagwerk/)) base = 'Percussions';
    else if (has(/cello|violoncelle/)) base = 'Violoncelle';
    else if (has(/violin|violon/)) base = 'Violon';
    else if (has(/viola/) || s === ' alto ') base = 'Alto';
    else if (has(/piano/)) base = 'Piano';
    else if (has(/ bass | bas | basse | basses | contrebasse /)) base = flat ? 'Basse ' + flat : /tuba/i.test(whole) ? 'Basse' : 'Contrebasse';
    if (!base) return '';
    // Numéro de pupitre : 1st, 2nd, I, II, 1, « I + II »
    let num = '';
    const m = seg.match(/\b([123])(?:st|nd|rd)\b/i);
    if (m) num = m[1];
    else {
      const nums = (seg.match(/(?:^|\s)(III|II|I|[123])(?=\s|$)/g) || []).map(t => t.trim()).map(t => /^I+$/.test(t) ? String(t.length) : t);
      if (nums.length) num = [...new Set(nums)].join(' et ');
    }
    const letter = (seg.match(/\b(?:III|II|I|[123])\s+([AB])(?=\s|$)/) || [])[1];
    let out = base + (num ? ' ' + num : '') + (letter ? ' ' + letter : '') + key;
    if (/\bT\.C\.|treble clef/i.test(seg)) out += ' (clé de sol)';
    else if (/\bB\.C\.|bass clef/i.test(seg) || (base === 'Euphonium' && has(/ basse /))) out += ' (clé de fa)';
    return out;
  }
  function frenchName(name) {
    if (!name) return '';
    const group = name.match(/\((Part|Partie|Percussion)\s*(\d+)\)\s*$/i);
    const main = name.replace(/\((Part|Partie|Percussion)\s*\d+\)\s*$/i, '').trim();
    const segs = main.split('/').map(x => frSegment(x, name));
    if (!segs[0]) return '';
    const uniq = [];
    for (const x of segs.filter(Boolean)) if (!uniq.includes(x)) uniq.push(x);
    let out = uniq.join(' / ');
    if (group) out += /^perc/i.test(group[1]) ? ` (percussion ${group[2]})` : ` (partie ${group[2]})`;
    return out;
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
    ['brass', /trumpet|trompette|trompet|cornet|horn|hoorn|\bcor\b|trombone|posaune|tuba|euphonium|baritone|baryton|bariton|bugle|bugel|flugel|sousaphone/],
    ['str', /violin|violon|viola|cello|violoncelle|string|contrebasse|double bass|harp|harpe|guitar|guitare|piano|keyboard|clavier/],
  ];
  function family(name) {
    // On regarde le premier instrument cité (« B♭ Clarinet/B♭ Trumpet » → Bois)
    const seg = (name || '').toLowerCase().replace(/\(.*?\)/g, ' ').split('/')[0].trim();
    let best = null, pos = -1;
    const full = (name || '').toLowerCase();
    if (/english horn|cor anglais/.test(seg)) best = 'wood';
    else if (/\btuba\b|\b[be](♭|b)\s+bas(s|se)?\b/.test(full) && !/sax|clar/.test(seg)) best = 'brass';  // « B♭ Bas », « Basses (Tuba) »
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

  const api = { analyse, analysePage, cleanInstrument, consensus, family, frenchName, FAMILIES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Musipart = api;
})(typeof window !== 'undefined' ? window : globalThis);
