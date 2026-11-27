(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const KEY = "ma-tournee.stops.v1";

  // ---------- données ----------
  let stops = load();
  let selected = null, me = null, editing = null, sessionCount = 0, lastAdded = null;
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(stops)); } catch {} }
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sorted = () => [...stops].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.created - b.created);
  const addrText = s => [(s.unit ? s.unit + "-" : "") + s.street, s.city, s.postal].filter(Boolean).join(", ");
  const navAddr = s => [s.street, s.city, s.postal, "Canada"].filter(Boolean).join(", ");
  const hasGeo = s => Number.isFinite(s.lat) && Number.isFinite(s.lon);

  function addStop(a) {
    const k = LabelParser.key(a);
    const dup = stops.find(s => LabelParser.key(s) === k && (s.unit || "") === (a.unit || ""));
    if (dup) return { dup };
    const s = {
      id: newId(), street: a.street, unit: a.unit || "", city: a.city || "", postal: a.postal || "", name: a.name || "",
      lat: null, lon: null, geo: "pending", done: false, created: Date.now(),
      order: stops.reduce((m, x) => Math.max(m, x.order || 0), 0) + 1
    };
    stops.push(s); save(); geocodeLater(s.id); render();
    return { stop: s };
  }
  function update(id, patch) { const s = stops.find(x => x.id === id); if (!s) return; Object.assign(s, patch); save(); render(); }
  function remove(id) { stops = stops.filter(s => s.id !== id); save(); render(); }

  // ---------- géocodage (OpenStreetMap / Nominatim, 1 requête par seconde) ----------
  const queue = []; let geoBusy = false;
  function geocodeLater(id) { if (!queue.includes(id)) queue.push(id); pump(); }
  async function pump() {
    if (geoBusy) return; geoBusy = true;
    while (queue.length) {
      const id = queue.shift(); const s = stops.find(x => x.id === id);
      if (!s) continue;
      try {
        const r = await geocode(s);
        update(id, r ? { lat: r.lat, lon: r.lon, geo: r.precise ? "exact" : "approx" } : { geo: "none" });
      } catch { update(id, { geo: "none" }); }
      await new Promise(r => setTimeout(r, 1100));
    }
    geoBusy = false;
  }
  async function nominatim(params) {
    const u = new URL("https://nominatim.openstreetmap.org/search");
    Object.entries({ format: "jsonv2", limit: 1, countrycodes: "ca", "accept-language": "fr", ...params }).forEach(([k, v]) => v && u.searchParams.set(k, v));
    const res = await fetch(u); if (!res.ok) throw new Error("geo " + res.status);
    const j = await res.json(); return j[0] ? { lat: +j[0].lat, lon: +j[0].lon } : null;
  }
  async function geocode(s) {
    let r = await nominatim({ street: s.street, city: s.city, postalcode: s.postal });
    if (r) return { ...r, precise: true };
    await new Promise(r => setTimeout(r, 1100));
    r = await nominatim({ street: s.street, city: s.city });
    if (r) return { ...r, precise: true };
    if (s.postal) { await new Promise(r => setTimeout(r, 1100)); r = await nominatim({ postalcode: s.postal }); if (r) return { ...r, precise: false }; }
    return null;
  }
  stops.filter(s => s.geo === "pending").forEach(s => geocodeLater(s.id));

  // ---------- carte ----------
  const map = L.map("map", { zoomControl: false, attributionControl: true }).setView([46.81, -71.21], 11);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  let meMarker = null;

  function drawMap(list) {
    layer.clearLayers();
    list.forEach((s, i) => {
      if (!hasGeo(s)) return;
      const cls = "pin" + (s.done ? " done" : "") + (s.geo === "approx" ? " approx" : "") + (selected === s.id ? " sel" : "");
      const icon = L.divIcon({ className: "", html: `<div class="${cls}">${i + 1}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
      L.marker([s.lat, s.lon], { icon, zIndexOffset: selected === s.id ? 1000 : 0 }).on("click", () => select(s.id, true)).addTo(layer);
    });
  }
  function fit() {
    const pts = stops.filter(hasGeo).map(s => [s.lat, s.lon]);
    if (me) pts.push([me.lat, me.lon]);
    if (pts.length === 1) map.setView(pts[0], 15); else if (pts.length) map.fitBounds(pts, { padding: [50, 50], paddingBottomRight: [0, window.innerHeight * 0.42] });
  }
  $("fitBtn").onclick = fit;
  $("meBtn").onclick = () => { if (me) map.setView([me.lat, me.lon], 16); else toast("Position pas encore disponible. Autorise la localisation."); };
  if (navigator.geolocation) navigator.geolocation.watchPosition(p => {
    me = { lat: p.coords.latitude, lon: p.coords.longitude };
    const icon = L.divIcon({ className: "", html: '<div class="me"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
    if (!meMarker) { meMarker = L.marker([me.lat, me.lon], { icon, interactive: false }).addTo(map); if (!stops.some(hasGeo)) map.setView([me.lat, me.lon], 14); }
    else meMarker.setLatLng([me.lat, me.lon]);
  }, () => {}, { enableHighAccuracy: true, maximumAge: 15000 });

  // ---------- liste ----------
  function select(id, fromMap) {
    selected = id; render();
    const s = stops.find(x => x.id === id);
    if (fromMap) { $("panel").classList.remove("small"); document.getElementById("stop-" + id)?.scrollIntoView({ behavior: "smooth", block: "center" }); }
    else if (s && hasGeo(s)) map.setView([s.lat, s.lon], Math.max(map.getZoom(), 15));
  }

  function render() {
    const list = sorted();
    const todo = list.filter(s => !s.done);
    $("nTodo").textContent = todo.length; $("nDone").textContent = list.length - todo.length;
    $("empty").hidden = list.length > 0;
    $("clearBtn").hidden = !list.length;
    $("optBtn").disabled = todo.filter(hasGeo).length < 3;

    const next = todo.slice(0, 10);
    if (next.length) {
      const dest = next[next.length - 1], way = next.slice(0, -1).map(navAddr).join("|");
      $("routeBtn").href = "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(navAddr(dest)) + (way ? "&waypoints=" + encodeURIComponent(way) : "");
      $("routeBtn").textContent = todo.length > 10 ? "Itinéraire (10 prochains)" : "Itinéraire";
      $("routeBtn").removeAttribute("aria-disabled");
    } else { $("routeBtn").removeAttribute("href"); $("routeBtn").setAttribute("aria-disabled", "true"); $("routeBtn").textContent = "Itinéraire"; }

    const ol = $("list"); ol.textContent = "";
    list.forEach((s, i) => {
      const li = document.createElement("li");
      li.className = "stop" + (s.done ? " isdone" : "") + (selected === s.id ? " sel" : ""); li.id = "stop-" + s.id;
      const num = document.createElement("div"); num.className = "num"; num.textContent = i + 1;
      const info = document.createElement("div"); info.className = "info";
      const a = document.createElement("div"); a.className = "addr"; a.textContent = (s.unit ? s.unit + "-" : "") + s.street;
      const sub = document.createElement("div"); sub.className = "sub";
      sub.textContent = [s.name, [s.city, s.postal].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
      info.append(a, sub);
      if (s.geo === "none" || s.geo === "approx" || s.geo === "pending") {
        const w = document.createElement("div"); w.className = "sub" + (s.geo === "none" ? " warn" : "");
        w.textContent = s.geo === "pending" ? "Recherche de la position…" : s.geo === "approx" ? "Position approximative (code postal)" : "Pas trouvée sur la carte. Vérifie l'adresse.";
        info.append(w);
      }
      const acts = document.createElement("div"); acts.className = "acts";
      const go = document.createElement("a"); go.className = "btn primary"; go.textContent = "Y aller"; go.target = "_blank"; go.rel = "noopener";
      go.href = "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(navAddr(s));
      const dn = btn(s.done ? "Pas livré" : "Livré ✓", () => update(s.id, { done: !s.done, doneAt: s.done ? null : Date.now() }));
      const ed = btn("Modifier", () => openSheet(s));
      const rm = btn("Retirer", () => { if (rm.dataset.armed) remove(s.id); else { rm.dataset.armed = 1; rm.textContent = "Confirmer ?"; setTimeout(() => { delete rm.dataset.armed; rm.textContent = "Retirer"; }, 3000); } });
      rm.classList.add("ghost", "danger");
      acts.append(go, dn, ed, rm); info.append(acts);
      li.append(num, info);
      li.addEventListener("click", e => { if (!e.target.closest("a,button")) select(s.id, false); });
      ol.append(li);
    });
    drawMap(list);
  }
  function btn(label, fn) { const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = label; b.onclick = fn; return b; }

  $("grip").onclick = () => {
    const p = $("panel");
    if (p.classList.contains("big")) { p.classList.remove("big"); p.classList.add("small"); }
    else if (p.classList.contains("small")) p.classList.remove("small");
    else p.classList.add("big");
  };

  // ---------- optimiser (plus proche voisin + 2-opt) ----------
  $("optBtn").onclick = () => {
    const list = sorted();
    const done = list.filter(s => s.done), todo = list.filter(s => !s.done);
    const geo = todo.filter(hasGeo), nogeo = todo.filter(s => !hasGeo(s));
    const d = (a, b) => { const kx = Math.cos(a.lat * Math.PI / 180); return Math.hypot((a.lon - b.lon) * kx, a.lat - b.lat); };
    const start = me || geo[0];
    let route = [], rest = [...geo], cur = start;
    while (rest.length) { let bi = 0; rest.forEach((s, i) => { if (d(cur, s) < d(cur, rest[bi])) bi = i; }); cur = rest.splice(bi, 1)[0]; route.push(cur); }
    const pts = [start, ...route];
    let improved = true, guard = 0;
    while (improved && guard++ < 50) {
      improved = false;
      for (let i = 1; i < pts.length - 2; i++) for (let j = i + 1; j < pts.length - 1; j++) {
        if (d(pts[i - 1], pts[i]) + d(pts[j], pts[j + 1]) > d(pts[i - 1], pts[j]) + d(pts[i], pts[j + 1]) + 1e-9) {
          const seg = pts.slice(i, j + 1).reverse(); pts.splice(i, seg.length, ...seg); improved = true;
        }
      }
    }
    route = pts.slice(1);
    [...done, ...route, ...nogeo].forEach((s, i) => { s.order = i + 1; });
    save(); render(); toast(me ? "Ordre optimisé à partir de ta position." : "Ordre optimisé.");
  };

  $("clearBtn").onclick = () => {
    const b = $("clearBtn");
    if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = "Tout effacer ?"; setTimeout(() => { delete b.dataset.armed; b.textContent = "Vider"; }, 3500); return; }
    delete b.dataset.armed; b.textContent = "Vider"; stops = []; save(); render();
  };

  // ---------- scan ----------
  $("scanBtn").onclick = () => {
    sessionCount = 0; $("sCount").textContent = 0;
    Scanner.open(r => {
      const res = addStop(r);
      const el = $("last"); el.hidden = false;
      if (res.dup) { $("lastText").textContent = "Déjà dans la tournée : " + res.dup.street; $("undoBtn").hidden = true; lastAdded = null; return; }
      sessionCount++; $("sCount").textContent = sessionCount;
      lastAdded = res.stop.id; $("undoBtn").hidden = false;
      $("lastText").textContent = "✓ " + addrText(res.stop);
    });
  };
  $("undoBtn").onclick = () => { if (lastAdded) { remove(lastAdded); lastAdded = null; sessionCount = Math.max(0, sessionCount - 1); $("sCount").textContent = sessionCount; $("last").hidden = true; } };
  $("doneBtn").onclick = () => { Scanner.close(); fit(); if (sessionCount) toast(sessionCount + (sessionCount > 1 ? " colis ajoutés." : " colis ajouté.")); };

  // ---------- saisie manuelle ----------
  function openSheet(s) {
    editing = s ? s.id : null;
    $("sheetTitle").textContent = s ? "Modifier l'adresse" : "Ajouter une adresse";
    $("fStreet").value = s?.street || ""; $("fUnit").value = s?.unit || ""; $("fPostal").value = s?.postal || "";
    $("fCity").value = s?.city || ""; $("fName").value = s?.name || "";
    $("sheetBg").hidden = false; setTimeout(() => $("fStreet").focus(), 50);
  }
  $("typeBtn").onclick = () => openSheet(null);
  $("cancelBtn").onclick = () => { $("sheetBg").hidden = true; };
  $("sheetBg").addEventListener("click", e => { if (e.target === $("sheetBg")) $("sheetBg").hidden = true; });
  $("sheet").addEventListener("submit", e => {
    e.preventDefault();
    const postal = LabelParser.fixPostal($("fPostal").value) || $("fPostal").value.trim().toUpperCase();
    const a = { street: $("fStreet").value.trim(), unit: $("fUnit").value.trim(), postal, city: $("fCity").value.trim(), name: $("fName").value.trim() };
    if (!a.street) return;
    if (editing) { update(editing, { ...a, geo: "pending", lat: null, lon: null }); geocodeLater(editing); }
    else { const r = addStop(a); if (r.dup) toast("Cette adresse est déjà dans la tournée."); }
    $("sheetBg").hidden = true;
  });

  let tt = null;
  function toast(t) { const el = $("toast"); el.textContent = t; el.hidden = false; clearTimeout(tt); tt = setTimeout(() => el.hidden = true, 3500); }

  render(); fit();
  // Prépare la lecture en arrière-plan pour que le premier scan soit rapide
  setTimeout(() => Scanner.preload(), 2500);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
