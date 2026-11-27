// Lecture d'adresse canadienne à partir du texte OCR d'une étiquette.
// Fonctions pures : testables avec Node (node test/parse.test.js).
(function (root) {
  "use strict";

  const LETTER_FIRST = "ABCEGHJKLMNPRSTVXY";
  const LETTER_OTHER = "ABCEGHJKLMNPRSTVWXYZ";
  const TO_DIGIT = { O: "0", Q: "0", D: "0", I: "1", L: "1", T: "7", Z: "2", S: "5", B: "8", G: "6", A: "4" };
  const TO_LETTER = { 0: "O", 1: "L", 2: "Z", 5: "S", 8: "B", 6: "G", 4: "A", 7: "T" };
  const SENDER = /(FROM\b|EXP[ÉE]D|SHIPPER|SENDER|RETOUR|RETURN|\bRET\b|^\s*DE\s*:|^\s*DE\s*\/)/i;
  const PROV_TAIL = /[\s,.]+(QC|OC|QG|0C|AC|GC|QU[ÉE]BE[CG]|PQ|ON|ONT|ONTARIO|NB|NS|PE|PEI|NL|MB|SK|AB|BC|YT|NT|NU|CANADA|CA)[\s,.]*$/i;
  const PROV_ONLY = /^(QC|PQ|ON|ONT|NB|NS|PE|PEI|NL|MB|SK|AB|BC|YT|NT|NU|CANADA|CA)$/i;
  function stripProvince(s) {
    s = s.replace(/[,.;:]+\s*$/, "").trim();
    for (let k = 0; k < 3; k++) {
      const t = (" " + s).replace(PROV_TAIL, "").trim();
      if (!t || t === s) break;
      s = t.replace(/[,.;:]+\s*$/, "").trim();
    }
    return PROV_ONLY.test(s) ? "" : s.replace(/[,;:]+/g, " ").replace(/\s{2,}/g, " ").trim();
  }
  const SHIP_TO = /(SHIP\s*TO|DESTINATAIRE|LIVRER\s*[AÀ]|DELIVER\s*TO|^\s*[AÀ]\s*:|^\s*TO\s*:)/i;
  const STREET_WORDS = /\b(rue|r\.|av|ave|avenue|boul|boul\.|bd|blvd|boulevard|ch|ch\.|chemin|rang|route|rte|place|pl|st|street|rd|road|dr|drive|crois|croissant|cres|montée|mtée|allée|côte|cote|terrasse|imp|impasse|way|ct|court|carré|promenade|prom|sentier|lane|ln|cir|circle|parc|square|rang|autoroute|aut)\b/i;

  function fixPostal(raw) {
    const s = raw.toUpperCase().replace(/[)\]}]{1,2}/g, "J").replace(/[|!]/g, "1").replace(/\$/g, "S").replace(/[^A-Z0-9]/g, "");
    if (s.length !== 6) return null;
    let out = "";
    for (let i = 0; i < 6; i++) {
      let c = s[i];
      if (i % 2 === 0) { if (/\d/.test(c)) c = TO_LETTER[c] || c; }
      else if (/[A-Z]/.test(c)) c = TO_DIGIT[c] || c;
      out += c;
    }
    const ok = LETTER_FIRST.includes(out[0]) && /\d/.test(out[1]) && LETTER_OTHER.includes(out[2]) &&
      /\d/.test(out[3]) && LETTER_OTHER.includes(out[4]) && /\d/.test(out[5]);
    return ok ? out.slice(0, 3) + " " + out.slice(3) : null;
  }

  // Trouve les codes postaux plausibles dans une ligne. Retourne [{postal, index, raw}]
  function findPostals(line) {
    const res = [];
    const re = /(?<![A-Z0-9])([A-Z0-9|!$]{1,2}[)\]}]{1,2}|[A-Z0-9)\]}|!$]{3})[\s\-.]{0,2}([A-Z0-9)\]}|!$]{3})(?![A-Z0-9])/gi;
    let m;
    while ((m = re.exec(line))) {
      const p = fixPostal(m[1] + m[2]);
      // Exige au moins une vraie lettre et un vrai chiffre bruts pour éviter les faux positifs
      if (p && /[A-Z]/i.test(m[0]) && /\d/.test(m[0])) res.push({ postal: p, index: m.index, raw: m[0] });
    }
    return res;
  }

  const clean = s => s.replace(/[|_~`^"«»]+/g, " ").replace(/\s{2,}/g, " ").trim();

  const UNIT_WORD = "(?:APP|APPT|APT|APPARTEMENT|APARTMENT|UNIT|UNITE|UNITÉ|SUITE|STE|BUREAU|BUR|LOGEMENT|LOG|#)";
  const UNIT_PRE = new RegExp("^\\s*" + UNIT_WORD + "\\.?\\s*:?\\s*#?\\s*([A-Z0-9]{1,5})\\s*[-–,]?\\s*", "i");
  const UNIT_POST = new RegExp("[\\s,]+" + UNIT_WORD + "\\.?\\s*:?\\s*#?\\s*([A-Z0-9]{1,5})\\s*$", "i");

  const UNIT_ONLY = new RegExp("^\\s*" + UNIT_WORD + "\\.?\\s*:?\\s*#?\\s*([A-Z0-9?]{1,5})\\W*$", "i");
  const DIRS = /^(E|O|N|S|W|NE|NO|NW|SE|SO|SW)$/i;
  // Un vrai mot : tout en minuscules, tout en majuscules ou avec une majuscule au début (pas « pvENUÉ »)
  const WORDPART = /^([A-ZÀ-Ý][a-zà-ÿ]*|[a-zà-ÿ]+|[A-ZÀ-Ý]+)$/;
  // chaque morceau d'un mot composé (Saint-Germain, D'Youville) est vérifié séparément
  const REALWORD = { test: w => { const parts = String(w).replace(/\.$/, "").split(/[-'’]/).filter(Boolean); return parts.length > 0 && parts.every(p => WORDPART.test(p)); } };

  function streetScore(line) {
    let unit = "";
    line = line.replace(/^[^A-Za-z0-9#]+/, "");                       // déchets au début (« : », « | »…)
    const pre = line.match(UNIT_PRE); if (pre) { unit = pre[1]; line = line.slice(pre[0].length); }
    const m = line.match(/^\s*(?:(\d{1,5}[A-Z]?)\s*[-–]\s*)?(\d{1,6}[A-Z]?)\s*,?\s+([A-Za-zÀ-ÿ0-9'’.\- ]{3,})/i);
    if (!m) return null;
    let rest = m[3];
    const post = rest.match(UNIT_POST); if (post) { unit = unit || post[1]; rest = rest.slice(0, post.index); }
    // enlève les bouts parasites à la fin (morceaux de code QR lus comme « F », « ËF »…)
    const words = rest.trim().split(/\s+/);
    while (words.length > 1 && words[words.length - 1].length <= 2 && !DIRS.test(words[words.length - 1]) && !/^\d+$/.test(words[words.length - 1])) words.pop();
    rest = words.join(" ");
    const alpha = words.filter(w => /[A-Za-zÀ-ÿ]{3,}/.test(w));
    if (!alpha.length) return null;                                     // « 1 er 32008 » n'est pas une rue
    let score = 1;
    if (STREET_WORDS.test(rest)) score += 2;
    if (alpha.length >= 2 && alpha.every(w => REALWORD.test(w))) score += 1;
    return { unit: m[1] || unit, number: m[2], rest, score };
  }

  // L'adresse a-t-elle l'air vraie ? (rue reconnue, ou 2 vrais mots ; ville en vrais mots)
  function looksReal(r) {
    if (!r || !r.complete) return false;
    const words = String(r.street).replace(/^\d+\S*\s+/, "").split(/\s+/).filter(w => /[A-Za-zÀ-ÿ]{3,}/.test(w));
    if (!words.length || !words.every(w => REALWORD.test(w))) return false;
    return STREET_WORDS.test(r.street) || words.length >= 2;
  }

  function parseLabel(text) {
    const lines = String(text || "").split(/\r?\n/).map(clean).filter(l => l.length > 1);
    if (!lines.length) return null;

    // Point de départ : après « SHIP TO / DESTINATAIRE » si présent
    let start = 0;
    lines.forEach((l, i) => { if (SHIP_TO.test(l)) start = i; });

    let best = null;
    for (let i = start; i < lines.length; i++) {
      const ps = findPostals(lines[i]);
      if (!ps.length) continue;
      const p = ps[ps.length - 1];
      // Rue : jusqu'à 3 lignes au-dessus, ou sur la même ligne avant la ville
      let street = null, streetIdx = -1;
      let unitLine = "";
      for (let j = i - 1; j >= Math.max(start, i - 3); j--) {
        const u = lines[j].replace(/^[^A-Za-z0-9#]+/, "").match(UNIT_ONLY);
        if (u && !street) { unitLine = u[1].replace(/\?/g, ""); continue; }
        const s = streetScore(lines[j]);
        if (s && (!street || s.score > street.score)) { street = s; streetIdx = j; }
        if (street && street.score >= 3) break;
      }
      // Adresse de l'expéditeur (FROM / Expéditeur / RET juste au-dessus, sans « SHIP TO » entre les deux) : on l'ignore
      const top = streetIdx >= 0 ? streetIdx : i;
      let sender = false;
      for (let j = top; j >= Math.max(0, top - 2); j--) { if (SHIP_TO.test(lines[j])) break; if (SENDER.test(lines[j])) { sender = true; break; } }
      if (sender) continue;
      // Ville : texte de la ligne du code postal sans code ni province ; sinon ligne entre rue et code
      let city = stripProvince(lines[i].slice(0, p.index));
      if (city.length < 2 && streetIdx >= 0 && streetIdx < i - 1 && !UNIT_ONLY.test(lines[i - 1])) city = stripProvince(lines[i - 1]);
      city = city.replace(/^[^A-Za-zÀ-ÿ]+/, "").replace(/[^A-Za-zÀ-ÿ.]+$/, "");
      // ville illisible (« po », « a ») : on l'oublie, la rue et le code postal suffisent pour la carte
      if (!/[A-Za-zÀ-ÿ]{3,}/.test(city) || !city.split(/[\s\-]+/).every(w => !w || (w.length >= 2 && REALWORD.test(w)) || /^(St|Ste)\.?$/i.test(w))) city = "";
      if (street && city && streetScore(city)) city = "";
      let nameLine = "";
      if (streetIdx > 0) {
        const cand = lines[streetIdx - 1];
        if (!SHIP_TO.test(cand) && !findPostals(cand).length && !/\d{4,}/.test(cand)) nameLine = cand.replace(SHIP_TO, "").replace(/^[:\s]+/, "").trim();
        else if (SHIP_TO.test(cand)) nameLine = cand.replace(SHIP_TO, "").replace(/^[:\s]+/, "").trim();
      }
      const cand = {
        postal: p.postal,
        street: street ? titleCase((street.number + " " + street.rest).replace(/\s{2,}/g, " ")) : "",
        unit: street ? (street.unit || unitLine) : "",
        city: titleCase(city),
        name: titleCase(nameLine),
        score: (street ? street.score : 0) + (city ? 1 : 0)
      };
      // Le destinataire est en général le dernier bloc : on garde le dernier à score égal ou meilleur
      if (!best || cand.score >= best.score) best = cand;
    }
    if (!best || !best.street) return best && best.postal ? { ...best, complete: false } : null;
    return { ...best, complete: true };
  }

  function titleCase(s) {
    if (!s) return s;
    if (s !== s.toUpperCase()) return s;
    return s.toLowerCase().replace(/(^|[\s\-'’])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
  }

  function key(a) {
    return (String(a.street || "").match(/^\d+/) || [""])[0] + "|" + String(a.postal || "").replace(/\s/g, "");
  }

  // Même adresse malgré une erreur de lecture ? (même numéro, et code postal à 1 caractère près ou rue semblable)
  const norm = x => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  function lev(a, b) {
    const m = a.length, n = b.length; if (!m || !n) return m + n;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
    return prev[n];
  }
  function similar(a, b) {
    const x = norm(a), y = norm(b); if (!x || !y) return 0;
    return 1 - lev(x, y) / Math.max(x.length, y.length);
  }
  function sameAddress(a, b) {
    const na = (String(a.street || "").match(/^\d+/) || [""])[0], nb = (String(b.street || "").match(/^\d+/) || [""])[0];
    // appartements différents = adresses différentes ; un appartement manquant (mal lu) ne compte pas
    if (!na || na !== nb || (norm(a.unit) && norm(b.unit) && norm(a.unit) !== norm(b.unit))) return false;
    const pa = norm(a.postal), pb = norm(b.postal);
    const postalClose = pa && pb && pa.length === pb.length && [...pa].filter((c, i) => c !== pb[i]).length <= 1;
    return postalClose || similar(a.street, b.street) >= 0.7;
  }

  const api = { parseLabel, fixPostal, findPostals, key, titleCase, similar, sameAddress, looksReal };
  root.LabelParser = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
