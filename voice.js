// Saisie d'une adresse à la voix (reconnaissance vocale de Chrome, en français).
// parseSpoken() est une fonction pure, testée avec Node (test/voice.test.js).
(function (root) {
  "use strict";

  // Lettres dites en toutes lettres (« gé », « elle », « zed »…) → lettre
  const LETTERS = {
    a: "a", ah: "a", be: "b", bé: "b", ce: "c", cé: "c", c: "c", de: "d", dé: "d", e: "e", eu: "e", effe: "f", ef: "f",
    ge: "g", gé: "g", j: "j", ache: "h", hache: "h", i: "i", ji: "j", jie: "j", ka: "k", elle: "l", el: "l", l: "l", emme: "m", em: "m",
    enne: "n", en: "n", o: "o", pe: "p", pé: "p", ku: "q", cu: "q", erre: "r", er: "r", esse: "s", es: "s", te: "t", té: "t",
    u: "u", ve: "v", vé: "v", ixe: "x", x: "x", zed: "z", zède: "z", z: "z", y: "y"
  };
  const NUMWORDS = { zéro: "0", zero: "0", un: "1", une: "1", deux: "2", trois: "3", quatre: "4", cinq: "5", six: "6", sept: "7", huit: "8", neuf: "9" };
  const UNIT_RE = /\b(?:appartement|appart|app|apt|logement|log|unité|unite|suite|bureau|porte|numéro d'appartement)\s*(?:numéro|no|#)?\s*([0-9a-z]{1,5})\b/i;

  // Cherche un code postal dans la phrase, même dicté lettre par lettre
  function findPostal(words) {
    // jetons courts transformés en caractères : « g » « 5 » « l » « 1z5 »…
    const toks = words.map(w => {
      const lw = w.toLowerCase().replace(/[.,]/g, "");
      if (/^[a-z0-9]{1,6}$/i.test(lw) && /\d/.test(lw)) return lw;
      if (LETTERS[lw] !== undefined) return LETTERS[lw];
      if (NUMWORDS[lw] !== undefined) return NUMWORDS[lw];
      if (/^[a-z]$/i.test(lw)) return lw;
      return null;
    });
    for (let i = 0; i < toks.length; i++) {
      let acc = "", j = i;
      while (j < toks.length && toks[j] !== null && acc.length < 6) { acc += toks[j]; j++; }
      for (let len = 6; len <= acc.length; len++) {
        const cand = acc.slice(0, 6).toUpperCase();
        if (/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(cand)) {
          // nombre de mots utilisés pour faire ces 6 caractères
          let used = 0, n = 0; while (n < 6) { n += toks[i + used].length; used++; }
          return { postal: cand.slice(0, 3) + " " + cand.slice(3), start: i, end: i + used };
        }
      }
    }
    return null;
  }

  const cap = s => s.replace(/(^|[\s\-'’])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());

  function parseSpoken(text, knownCities) {
    let t = " " + String(text || "").trim() + " ";
    t = t.replace(/\s+/g, " ");
    const out = { street: "", unit: "", city: "", postal: "", raw: String(text || "").trim() };

    // appartement
    const u = t.match(UNIT_RE);
    if (u) { out.unit = u[1].toUpperCase(); t = t.replace(u[0], " , "); }

    // code postal
    let words = t.trim().split(/\s+/);
    const p = findPostal(words);
    if (p) { out.postal = p.postal; words.splice(p.start, p.end - p.start, ","); t = " " + words.join(" ") + " "; }

    // « 51 notre dame est à Rimouski » / « 51 notre dame est, Rimouski »
    t = t.replace(/\s+(?:code postal|code|postal)\s*/gi, " ").replace(/\s*,\s*/g, ", ").replace(/(,\s*)+/g, ", ").trim().replace(/^,|,$/g, "").trim();
    let parts = t.split(/,\s*|\s+(?:à|a|au|dans)\s+(?=[A-Za-zÀ-ÿ])/).map(s => s.trim().replace(/^(?:à|a|au|dans)\s+/i, "")).filter(Boolean);
    let street = parts.shift() || "";
    let city = parts.join(" ").trim();

    // ville connue collée à la fin de la rue (« 51 notre dame est rimouski »)
    if (!city && knownCities && knownCities.length) {
      const low = street.toLowerCase();
      for (const c of knownCities) {
        const lc = c.toLowerCase();
        if (low.endsWith(" " + lc)) { city = c; street = street.slice(0, -lc.length).trim(); break; }
      }
    }
    // le numéro civique est dit en chiffres par Chrome ; « cinquante et un » est rare, on garde tel quel
    street = street.replace(/^(numéro|no)\s+/i, "");
    out.street = cap(street.toLowerCase()).replace(/(^|\s)(Rue|Avenue|Boulevard|Chemin|Route|Rang|Place|Montée|Côte|Allée|Terrasse|Impasse|Croissant|Promenade|Du|De|Des|La|Le|Les)(?=\s)/g, (m, a, w) => a + w.toLowerCase());
    out.city = cap(city.toLowerCase());
    return out;
  }

  // ---------- Reconnaissance vocale ----------
  const SR = root.SpeechRecognition || root.webkitSpeechRecognition;
  function listen({ onInterim, onFinal, onError, onEnd }) {
    if (!SR) { onError && onError("unsupported"); return null; }
    const rec = new SR();
    rec.lang = "fr-CA"; rec.interimResults = true; rec.maxAlternatives = 1; rec.continuous = false;
    let finalText = "";
    rec.onresult = e => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
      }
      onInterim && onInterim((finalText + " " + interim).trim());
    };
    rec.onerror = e => { onError && onError(e.error); };
    rec.onend = () => { if (finalText.trim()) onFinal && onFinal(finalText.trim()); onEnd && onEnd(); };
    try { rec.start(); } catch (e) { onError && onError("start"); return null; }
    return rec;
  }

  const api = { parseSpoken, findPostal, listen, supported: !!SR };
  root.Voice = api;
  if (typeof module !== "undefined") module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
