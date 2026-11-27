// Scan en direct : caméra + lecture de texte sur le téléphone (Tesseract), sans prendre de photo.
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  let worker = null, workerReady = null;
  let stream = null, running = false, wakeLock = null, torchOn = false;
  let onFound = null, lastKey = "", lastSeen = 0, streak = { key: "", n: 0 };
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  function loadWorker() {
    if (!workerReady) {
      workerReady = (async () => {
        const w = await Tesseract.createWorker("fra", 1);
        await w.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
        worker = w;
        return w;
      })().catch(e => { workerReady = null; throw e; });
    }
    return workerReady;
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

  // Découpe la zone du cadre dans l'image vidéo, en gris contrasté
  function grab() {
    const v = $("video"), f = $("frame");
    const vw = v.videoWidth, vh = v.videoHeight;
    if (!vw || !vh) return null;
    const vr = v.getBoundingClientRect(), fr = f.getBoundingClientRect();
    const s = Math.max(vr.width / vw, vr.height / vh);
    const ox = (vr.width - vw * s) / 2, oy = (vr.height - vh * s) / 2;
    const sx = Math.max(0, (fr.left - vr.left - ox) / s), sy = Math.max(0, (fr.top - vr.top - oy) / s);
    const sw = Math.min(vw - sx, fr.width / s), sh = Math.min(vh - sy, fr.height / s);
    const k = Math.min(2, 1400 / sw);
    canvas.width = Math.round(sw * k); canvas.height = Math.round(sh * k);
    ctx.drawImage(v, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height), d = img.data;
    let lo = 255, hi = 0; const g = new Uint8ClampedArray(d.length / 4);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) { const y = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0; g[j] = y; }
    // bornes à 2 % / 98 % pour un contraste robuste
    const hist = new Uint32Array(256); for (const y of g) hist[y]++;
    let acc = 0; const n = g.length;
    for (let y = 0; y < 256; y++) { acc += hist[y]; if (acc > n * 0.02) { lo = y; break; } }
    acc = 0; for (let y = 255; y >= 0; y--) { acc += hist[y]; if (acc > n * 0.02) { hi = y; break; } }
    const span = Math.max(30, hi - lo);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) { const y = Math.max(0, Math.min(255, ((g[j] - lo) * 255) / span)); d[i] = d[i + 1] = d[i + 2] = y; }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function showGuess(r) {
    const el = $("guess");
    if (!r) { el.hidden = true; return; }
    el.hidden = false; el.textContent = "";
    const b = document.createElement("b");
    b.textContent = [r.unit ? r.unit + "-" : "", r.street || "…"].join("");
    el.append("Je lis : ", b, " " + [r.city, r.postal].filter(Boolean).join(" "));
  }

  async function loop() {
    while (running) {
      const c = grab();
      if (!c || !worker) { await sleep(200); continue; }
      let text = "";
      try { text = (await worker.recognize(c)).data.text; } catch { await sleep(300); continue; }
      if (!running) break;
      if (window.SCAN_DEBUG) window.SCAN_DEBUG(text, c);
      const r = LabelParser.parseLabel(text);
      showGuess(r);
      if (r && r.complete) {
        const k = LabelParser.key(r);
        streak = streak.key === k ? { key: k, n: streak.n + 1 } : { key: k, n: 1 };
        const fresh = !(k === lastKey && Date.now() - lastSeen < 8000);
        if (streak.n >= 2 && fresh) {
          lastKey = k; lastSeen = Date.now(); streak = { key: "", n: 0 };
          $("frame").classList.add("hit"); setTimeout(() => $("frame").classList.remove("hit"), 600);
          beep();
          try { onFound && onFound(r); } catch {}
          await sleep(1200); // laisse le temps de passer au colis suivant
        } else if (k === lastKey) lastSeen = Date.now();
      } else streak = { key: "", n: 0 };
      await sleep(60);
    }
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function open(cb) {
    onFound = cb;
    $("scanner").hidden = false;
    $("hint").textContent = "Démarrage de la caméra…";
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, focusMode: "continuous" }, audio: false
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
    if (!worker) {
      $("hint").textContent = "Préparation de la lecture… (la 1re fois : environ 10 secondes)";
      try { await loadWorker(); } catch { $("hint").textContent = "Impossible de charger la lecture. Vérifie ta connexion internet."; return; }
    }
    $("hint").textContent = "Vise l'adresse du destinataire";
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

  window.Scanner = { open, close, preload: () => loadWorker().catch(() => {}) };
})();
