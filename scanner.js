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
  let onFound = null, last = null, lastSeen = 0, taskIdx = 0, pauseUntil = 0;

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
    const k = band === FULL ? Math.min(1.6, 1000 / sw) : Math.min(2.2, 1400 / sw);   // agrandit les bandes : petit texte mieux lu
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

  const strong = r => LabelParser.looksReal(r);
  const norm = x => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

  // Taille et confiance de la ligne « rue » dans le résultat de lecture
  function lineInfo(data, r) {
    const num = (r.street.match(/^\d+/) || [""])[0];
    const word = norm((r.street.replace(/^\d+\S*\s+/, "").match(/[A-Za-zÀ-ÿ]{3,}/) || [""])[0]);
    let best = null;
    for (const l of data.lines || []) {
      const t = norm(l.text);
      if (num && t.includes(num) && (!word || t.includes(word))) { best = l; break; }
    }
    if (!best) return { h: 0, conf: 50, numConf: 50 };
    const w = (best.words || []).find(x => norm(x.text).startsWith(num));
    return { h: best.bbox.y1 - best.bbox.y0, conf: best.confidence, numConf: w ? w.confidence : best.confidence };
  }

  // Les lectures sont regroupées pendant une demi-seconde, puis on garde la meilleure adresse :
  // assez de lectures concordantes, bonne confiance, et le plus gros texte (le destinataire est
  // imprimé plus gros que l'expéditeur).
  let recheck = null, entries = [], decideAt = 0, waited = false;
  let paused = false;
  function handle(data, task) {
    if (paused) return;
    const full = task[1] === FULL;
    if (window.SCAN_DEBUG) window.SCAN_DEBUG(data.text);
    if (!running || Date.now() < pauseUntil) return;
    const r = LabelParser.parseLabel(data.text);
    if (!r) return;
    showGuess(r);
    if (!r.complete || !strong(r)) return;
    const now = Date.now();
    if (last && now - lastSeen < 8000 && LabelParser.sameAddress(r, last)) { lastSeen = now; return; }   // même colis encore devant la caméra
    const info = lineInfo(data, r);
    if (info.conf < 60 || info.numConf < 60) return;                     // lecture trop incertaine
    entries = entries.filter(e => now - e.t < 3000);
    entries.push({ r, ...info, t: now, task, full });
    const same = entries.filter(e => LabelParser.sameAddress(e.r, r));
    const confirmed = same.length >= 2 || (full && info.conf >= 75);
    if (!confirmed) recheck = task;
    else if (!decideAt) decideAt = now + 500;
    maybeDecide();
  }

  function groups() {
    const gs = [];
    for (const e of entries) { const g = gs.find(g => LabelParser.sameAddress(g[0].r, e.r)); if (g) g.push(e); else gs.push([e]); }
    return gs;
  }
  function maybeDecide() {
    if (!decideAt || Date.now() < decideAt || !running) return;
    const gs = groups(); if (!gs.length) { decideAt = 0; return; }
    const maxH = Math.max(1, ...entries.map(e => e.h));
    const score = g => g.reduce((s, e) => s + (e.conf / 100) * Math.pow(Math.max(e.h, 1) / maxH, 2), 0);
    const isConfirmed = g => g.length >= 2 || g.some(e => e.full && e.conf >= 75);
    gs.sort((a, b) => score(b) - score(a));
    let top = gs[0];
    if (!isConfirmed(top)) {
      if (!waited) {
        // une adresse plus grosse que celle confirmée vient d'apparaître : on la relit avant de choisir
        waited = true; recheck = top[top.length - 1].task; decideAt = Date.now() + 400; return;
      }
      top = gs.find(isConfirmed);
      if (!top) { decideAt = 0; waited = false; return; }
    }
    // version la plus fiable de l'adresse, code postal choisi à la majorité
    const bestE = top.reduce((a, b) => (b.conf + b.numConf > a.conf + a.numConf ? b : a));
    const votes = {}; top.forEach(e => votes[e.r.postal] = (votes[e.r.postal] || 0) + 1);
    const postal = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
    const units = top.map(e => e.r.unit).filter(Boolean);
    const r = { ...bestE.r, postal, unit: bestE.r.unit || units[0] || "" };
    if (window.SCAN_DEBUG) console.log("DECIDE", JSON.stringify(top.map(e => [e.r.street, e.r.postal, Math.round(e.conf), Math.round(e.numConf), e.h])));
    const now = Date.now();
    last = r; lastSeen = now; entries = []; decideAt = 0; waited = false; recheck = null; pauseUntil = now + 900; taskIdx = 0;
    $("frame").classList.add("hit"); setTimeout(() => $("frame").classList.remove("hit"), 600);
    beep();
    try { onFound && onFound(r); } catch {}
  }
  setInterval(maybeDecide, 100);

  async function runWorker(w) {
    while (running) {
      const task = recheck || TASKS[taskIdx++ % TASKS.length]; recheck = null;
      const c = grab(task[0], task[1]);
      if (!c) { await sleep(150); continue; }
      try { handle((await w.recognize(c)).data, task); } catch { await sleep(300); }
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
    onFound = cb; entries = []; decideAt = 0; waited = false; recheck = null; last = null; taskIdx = 0;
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

  window.Scanner = { open, close, pause: v => { paused = v; entries = []; decideAt = 0; }, isOpen: () => running, preload: () => loadWorkers().catch(() => {}) };
})();
