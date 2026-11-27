// Scan en direct : caméra + lecture de texte sur le téléphone (Tesseract), sans prendre de photo.
// Pour aller vite : grande zone de lecture, 2 lecteurs en parallèle, plusieurs angles
// (le téléphone n'est jamais tenu parfaitement droit), et acceptation dès une lecture claire.
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  // À tour de rôle : toute la zone, puis des bandes horizontales (moins de codes-barres et de carton
  // autour du texte), le tout droit puis incliné de ±7° (le téléphone n'est jamais tenu parfaitement droit).
  const FULL = [0, 1], B = [[0, .34], [.17, .51], [.33, .67], [.5, .84], [.66, 1]];
  const TASKS = [
    [0, FULL], [0, B[0]], [0, B[1]], [0, B[2]], [-7, FULL], [7, FULL], [-7, B[0]], [7, B[0]],
    [0, B[3]], [-7, B[1]], [7, B[1]], [-7, B[2]], [7, B[2]], [0, B[4]], [-7, B[3]], [7, B[3]]
  ];
  const NWORKERS = Math.min(2, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  let workers = [], ready = null;
  let stream = null, running = false, wakeLock = null, torchOn = false;
  let onFound = null, last = null, lastSeen = 0, seen = new Map(), taskIdx = 0, pauseUntil = 0;

  function loadWorkers() {
    if (!ready) {
      ready = (async () => {
        const make = async () => {
          const w = await Tesseract.createWorker("fra", 1);
          await w.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
          return w;
        };
        workers = [await make()];
        // le 2e lecteur se prépare en arrière-plan : le scan démarre sans l'attendre
        if (NWORKERS > 1) make().then(w => workers.push(w)).catch(() => {});
        return workers;
      })().catch(e => { ready = null; throw e; });
    }
    return ready;
  }

  function beep() {
    try {
      const ac = beep.ac || (beep.ac = new (window.AudioContext || window.webkitAudioContext)());
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 1320; g.gain.value = 0.15;
      o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.12);
    } catch {}
    try { navigator.vibrate && navigator.vibrate(90); } catch {}
  }

  // Découpe la zone du cadre (ou une bande [haut, bas] de celle-ci), tournée de `angle` degrés, en gris contrasté
  function grab(angle, band) {
    const v = $("video"), f = $("frame");
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return null;
    const vr = v.getBoundingClientRect(), fr = f.getBoundingClientRect();
    const s = Math.max(vr.width / vw, vr.height / vh);
    const ox = (vr.width - vw * s) / 2, oy = (vr.height - vh * s) / 2;
    const fx = Math.max(0, (fr.left - vr.left - ox) / s), fy = Math.max(0, (fr.top - vr.top - oy) / s);
    const fw = Math.min(vw - fx, fr.width / s), fh = Math.min(vh - fy, fr.height / s);
    const sx = fx, sw = fw, sy = fy + fh * band[0], sh = fh * (band[1] - band[0]);
    const k = Math.min(1.6, 1000 / sw);
    const c = document.createElement("canvas");
    c.width = Math.round(sw * k); c.height = Math.round(sh * k);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#808080"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.translate(c.width / 2, c.height / 2); ctx.rotate(angle * Math.PI / 180);
    ctx.drawImage(v, sx, sy, sw, sh, -c.width / 2, -c.height / 2, c.width, c.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
    const g = new Uint8ClampedArray(d.length / 4), hist = new Uint32Array(256);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) { const y = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0; g[j] = y; hist[y]++; }
    let lo = 0, hi = 255, acc = 0; const n = g.length;
    for (let y = 0; y < 256; y++) { acc += hist[y]; if (acc > n * 0.02) { lo = y; break; } }
    acc = 0; for (let y = 255; y >= 0; y--) { acc += hist[y]; if (acc > n * 0.02) { hi = y; break; } }
    const span = Math.max(30, hi - lo);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) { const y = Math.max(0, Math.min(255, ((g[j] - lo) * 255) / span)); d[i] = d[i + 1] = d[i + 2] = y; }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  function showGuess(r) {
    const el = $("guess");
    if (!r) return;
    el.hidden = false; el.textContent = "";
    const b = document.createElement("b");
    b.textContent = [r.unit ? r.unit + "-" : "", r.street || "…"].join("");
    el.append("Je lis : ", b, " " + [r.city, r.postal].filter(Boolean).join(" "));
  }

  // Une lecture claire (rue reconnue + ville + code postal) suffit ; sinon il faut la voir 2 fois.
  function strong(r) { return r.complete && r.city && /\b(rue|av|ave|avenue|boul|blvd|boulevard|ch|chemin|rang|route|rte|place|pl|st|street|rd|road|dr|drive|crois|croissant|cres|montée|allée|côte|cote|terrasse|impasse|promenade|prom|way|ct|court|lane|ln)\b/i.test(r.street); }

  function handle(text, full) {
    if (window.SCAN_DEBUG) window.SCAN_DEBUG(text);
    if (!running || Date.now() < pauseUntil) return;
    let r = LabelParser.parseLabel(text);
    if (!r) return;
    showGuess(r);
    if (!r.complete) return;
    const now = Date.now();
    if (last && now - lastSeen < 8000 && LabelParser.sameAddress(r, last)) { lastSeen = now; return; }   // même colis encore devant la caméra
    // regroupe les lectures d'une même adresse (malgré les petites erreurs)
    for (const [t, v] of seen) if (now - t > 4000) seen.delete(t);
    let n = 1; for (const v of seen.values()) if (LabelParser.sameAddress(r, v)) n++;
    seen.set(now + Math.random(), r);
    // une lecture claire de toute la zone suffit ; sinon 2 lectures claires, ou 3 lectures tout court
    const ok = strong(r) ? (full || n >= 2) : n >= 3;
    if (ok) {
      // garde la meilleure version lue (rue reconnue) parmi les lectures semblables
      if (!strong(r)) for (const v of seen.values()) if (LabelParser.sameAddress(r, v) && strong(v)) { r = v; break; }
      last = r; lastSeen = now; seen.clear(); pauseUntil = now + 900; taskIdx = 0;
      $("frame").classList.add("hit"); setTimeout(() => $("frame").classList.remove("hit"), 600);
      beep();
      try { onFound && onFound(r); } catch {}
    }
  }

  async function runWorker(w) {
    while (running) {
      const [angle, band] = TASKS[taskIdx++ % TASKS.length];
      const c = grab(angle, band);
      if (!c) { await sleep(150); continue; }
      try { handle((await w.recognize(c)).data.text, band === FULL); } catch { await sleep(300); }
      await sleep(20);
    }
  }
  function loop() {
    const started = new Set();
    const tick = () => {
      if (!running) return;
      workers.forEach(w => { if (!started.has(w)) { started.add(w); runWorker(w); } });
      if (started.size < NWORKERS) setTimeout(tick, 500);   // démarre le 2e lecteur dès qu'il est prêt
    };
    tick();
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function open(cb) {
    onFound = cb; seen.clear(); last = null; taskIdx = 0;
    $("scanner").hidden = false;
    $("hint").textContent = "Démarrage de la caméra…";
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false
      });
    } catch (e) {
      $("hint").textContent = "Accès à la caméra refusé. Autorise la caméra dans les réglages de Chrome pour ce site.";
      return;
    }
    const v = $("video"); v.srcObject = stream; await v.play().catch(() => {});
    const track = stream.getVideoTracks()[0];
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    $("torchBtn").hidden = !caps.torch; torchOn = false; $("torchBtn").classList.remove("on");
    if (caps.focusMode && caps.focusMode.includes("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
    try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
    if (!workers.length) {
      $("hint").textContent = "Préparation de la lecture… (la 1re fois : environ 10 secondes)";
      try { await loadWorkers(); } catch { $("hint").textContent = "Impossible de charger la lecture. Vérifie ta connexion internet."; return; }
    }
    $("hint").textContent = "Mets l'étiquette dans le cadre";
    running = true; loop();
  }

  function close() {
    running = false;
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    try { wakeLock && wakeLock.release(); } catch {}
    wakeLock = null;
    $("scanner").hidden = true; $("guess").hidden = true; $("last").hidden = true;
  }

  $("torchBtn").addEventListener("click", async () => {
    const track = stream && stream.getVideoTracks()[0]; if (!track) return;
    torchOn = !torchOn;
    try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); $("torchBtn").classList.toggle("on", torchOn); } catch { torchOn = false; }
  });

  document.addEventListener("visibilitychange", () => { if (document.hidden && running) close(); });

  window.Scanner = { open, close, preload: () => loadWorkers().catch(() => {}) };
})();
