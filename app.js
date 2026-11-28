(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const KEY = "ma-tournee.stops.v1";
  // Garde-fou : page ancienne + code nouveau (copie gardée par le téléphone) → on recharge une fois depuis le réseau
  if (!document.getElementById("voiceBtn")) {
    try { if (!sessionStorage.getItem("ma-tournee.reloaded")) { sessionStorage.setItem("ma-tournee.reloaded", "1"); location.replace(location.pathname + "?v=" + Date.now()); return; } } catch {}
  }

  // ---------- données ----------
  let stops = load();
  let selected = null, me = null, editing = null, sessionCount = 0, lastAdded = null;
  let viewDay = null, showDays = false;   // historique : journée affichée / liste des journées
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } }
  const dayOf = t => { const d = new Date(t); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const today = () => dayOf(Date.now());
  const dayKey = s => s.day || dayOf(s.created || Date.now());
  let histTimer = null;
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(stops)); } catch {}
    // copie de la journée en cours dans l'historique (regroupée pour ne pas écrire à chaque geste)
    clearTimeout(histTimer);
    histTimer = setTimeout(() => History2.put(today(), stops.filter(s => dayKey(s) === today())).catch(() => {}), 800);
  }
  // Nouvelle journée : les livraisons des jours passés vont dans l'historique, la tournée repart à zéro
  async function rollover() {
    const old = stops.filter(s => dayKey(s) !== today());
    if (!old.length) return;
    const byDay = {}; old.forEach(s => (byDay[dayKey(s)] = byDay[dayKey(s)] || []).push(s));
    try { for (const d of Object.keys(byDay)) await History2.merge(d, byDay[d]); }
    catch { return; }   // si l'historique n'est pas disponible, on ne perd rien : on garde tout dans la tournée
    stops = stops.filter(s => dayKey(s) === today()); save(); render();
  }
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sorted = () => [...stops].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.created - b.created);
  const addrText = s => [(s.unit ? s.unit + "-" : "") + s.street, s.city, s.postal].filter(Boolean).join(", ");
  const navAddr = s => [s.street, s.city, s.postal, "Canada"].filter(Boolean).join(", ");
  const hasGeo = s => Number.isFinite(s.lat) && Number.isFinite(s.lon);

  function addStop(a) {
    const dup = stops.find(s => LabelParser.sameAddress(s, a));
    if (dup) return { dup };
    const s = {
      id: newId(), street: a.street, unit: a.unit || "", city: a.city || "", postal: a.postal || "", name: a.name || "",
      lat: null, lon: null, geo: "pending", done: false, created: Date.now(), day: today(),
      order: stops.reduce((m, x) => Math.max(m, x.order || 0), 0) + 1
    };
    stops.push(s); save(); geocodeLater(s.id, true); render();
    return { stop: s };
  }
  function update(id, patch) { const s = stops.find(x => x.id === id); if (!s) return; Object.assign(s, patch); save(); render(); }
  function remove(id) { stops = stops.filter(s => s.id !== id); save(); render(); }

  // ---------- géocodage (OpenStreetMap / Nominatim, 1 requête par seconde) ----------
  const queue = []; let geoBusy = false;
  // journal de recherche par adresse (bouton « Détail ») — pour comprendre pourquoi un point manque
  const geoLog = {}; let curLog = null;
  const glog = line => { if (curLog) curLog.push(new Date().toLocaleTimeString("fr-CA") + "  " + line); };
  function geocodeLater(id, first) {
    const i = queue.indexOf(id); if (i >= 0) queue.splice(i, 1);
    if (first) queue.unshift(id); else queue.push(id);
    pump();
  }
  async function pump() {
    if (geoBusy) return; geoBusy = true;
    while (queue.length) {
      const id = queue.shift(); const s = stops.find(x => x.id === id);
      if (!s) continue;
      curLog = geoLog[id] = [];
      glog("Recherche : " + [s.street, s.city, s.postal].filter(Boolean).join(", "));
      try {
        const r = await geocode(s);
        glog(r ? "→ Point placé (" + (r.source === "aq" ? "Adresses Québec" : "OpenStreetMap") + (r.precise ? ", numéro exact" : ", approximatif") + ") : " + r.lat.toFixed(5) + ", " + r.lon.toFixed(5) : "→ Aucun résultat sûr");
        update(id, r ? { lat: r.lat, lon: r.lon, geo: r.precise ? "exact" : "approx", src: r.source || "osm", street: r.street || s.street, city: r.city || s.city } : { geo: "none" });
      } catch (e) { glog("→ Erreur : " + (e && e.message || e)); update(id, { geo: "none" }); }
      curLog = null;
      await new Promise(r => setTimeout(r, 1100));
    }
    geoBusy = false;
  }
  // ---------- vérification : la rue trouvée doit être la bonne ----------
  const TYPE_WORDS = /\b(rue|r|avenue|av|ave|boulevard|boul|bd|blvd|chemin|ch|route|rte|rang|place|pl|montee|cote|allee|terrasse|impasse|croissant|crois|promenade|prom|street|st|road|rd|drive|dr|way|lane|carre|parc|sentier|autoroute|est|ouest|nord|sud|e|o|n|s|de|du|des|la|le|les|l|d|saint|sainte|ste)\b/g;
  const roadKey = x => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(TYPE_WORDS, " ").replace(/\s+/g, "");
  const streetName = st => String(st || "").replace(/^\d+[A-Za-z]?\s+/, "");
  function roadOk(ourStreet, found) {
    const a = roadKey(streetName(ourStreet)), b = roadKey(found);
    if (!a || !b) return false;
    return a === b || a.includes(b) || b.includes(a) || LabelParser.similar(a, b) >= 0.75;
  }
  const civic = st => (String(st).match(/^(\d+)/) || [])[1] || "";

  function fetchT(url, ms = 8000) {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
    return fetch(url, { signal: ac.signal }).finally(() => clearTimeout(t));
  }
  async function nominatim(params, street) {
    const u = new URL("https://nominatim.openstreetmap.org/search");
    Object.entries({ format: "jsonv2", limit: 5, addressdetails: 1, countrycodes: "ca", "accept-language": "fr", ...params }).forEach(([k, v]) => v && u.searchParams.set(k, v));
    const res = await fetchT(u); if (!res.ok) { glog("OpenStreetMap : erreur " + res.status); throw new Error("geo " + res.status); }
    const list = await res.json();
    glog("OpenStreetMap (" + (params.street || params.city || params.postalcode || "") + ") : " + list.length + " résultat(s)" + (list[0] ? " — 1er : " + (list[0].display_name || "").slice(0, 70) : ""));
    if (!street) { const j = list[0]; return j ? { lat: +j.lat, lon: +j.lon, house: false } : null; }
    for (const j of list) {
      const ad = j.address || {};
      const road = ad.road || ad.pedestrian || ad.residential || (j.addresstype === "road" ? j.name : "");
      if (roadOk(street, road)) return { lat: +j.lat, lon: +j.lon, house: !!ad.house_number && ad.house_number.replace(/\D/g, "") === civic(street) };
    }
    return null;   // trouvé quelque chose, mais pas sur la bonne rue : on refuse
  }

  // Variantes du nom de rue : « 51 notre dame est » → « 51 rue Notre-Dame Est »
  const STREET_TYPE = /\b(rue|av|ave|avenue|boul|boulevard|bd|blvd|ch|chemin|rang|route|rte|place|pl|montée|côte|cote|allée|terrasse|impasse|croissant|crois|promenade|prom|street|st|road|rd|drive|dr|way|lane|carré|parc|sentier|autoroute)\b/i;
  function streetVariants(st) {
    const m = String(st).match(/^(\d+[A-Za-z]?)\s+(.*)$/); if (!m) return [st];
    const num = m[1];
    const rest = m[2]
      .replace(/\bnotre\s+dame\b/gi, "Notre-Dame")
      .replace(/\b(saint|sainte|st|ste)[\s.]+(?!est\b|ouest\b)([A-Za-zÀ-ÿ]+)/gi, (x, a, b) => ({ st: "Saint", ste: "Sainte" }[a.toLowerCase()] || a) + "-" + b)
      .replace(/\bE\b\.?$/i, "Est").replace(/\bO\b\.?$/i, "Ouest");
    const v = [st, num + " " + rest];
    if (!STREET_TYPE.test(rest)) v.push(num + " rue " + rest);
    return [...new Set(v)];
  }
  const pause = ms => new Promise(r => setTimeout(r, ms));
  // 2e service de recherche (Photon), plus tolérant aux fautes ; favorise les résultats près de toi
  async function photon(q, street) {
    const u = new URL("https://photon.komoot.io/api/");
    u.searchParams.set("q", q); u.searchParams.set("limit", "5"); u.searchParams.set("lang", "fr");
    const c = me || stops.find(hasGeo); if (c) { u.searchParams.set("lat", c.lat); u.searchParams.set("lon", c.lon); }
    const res = await fetchT(u); if (!res.ok) { glog("Photon : erreur " + res.status); throw new Error("photon " + res.status); }
    const feats = (await res.json()).features || [];
    glog("Photon (" + q + ") : " + feats.length + " résultat(s)" + (feats[0] ? " — 1er : " + [feats[0].properties?.housenumber, feats[0].properties?.street || feats[0].properties?.name, feats[0].properties?.city].filter(Boolean).join(" ") : ""));
    for (const f of feats) {
      const p = f.properties || {};
      if (p.countrycode && p.countrycode !== "CA") continue;
      if (street && !roadOk(street, p.street || p.name)) continue;
      return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], house: !!street && String(p.housenumber || "").replace(/\D/g, "") === civic(street) };
    }
    return null;
  }

  // Conversion des coordonnées : Lambert du Québec (EPSG:32198, NAD83) et Web Mercator (EPSG:3857) → latitude/longitude
  const Proj = (() => {
    const a = 6378137, f = 1 / 298.257222101, e = Math.sqrt(2 * f - f * f), R = Math.PI / 180;
    const m = p => Math.cos(p) / Math.sqrt(1 - e * e * Math.sin(p) ** 2);
    const t = p => Math.tan(Math.PI / 4 - p / 2) / ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2);
    const p1 = 60 * R, p2 = 46 * R, p0 = 44 * R, l0 = -68.5 * R;
    const n = (Math.log(m(p1)) - Math.log(m(p2))) / (Math.log(t(p1)) - Math.log(t(p2)));
    const F = m(p1) / (n * t(p1) ** n), r0 = a * F * t(p0) ** n;
    function lccToLatLon(x, y) {
      const r = Math.sign(n) * Math.hypot(x, r0 - y), th = Math.atan2(x, r0 - y);
      const tt = (r / (a * F)) ** (1 / n);
      let p = Math.PI / 2 - 2 * Math.atan(tt);
      for (let i = 0; i < 8; i++) p = Math.PI / 2 - 2 * Math.atan(tt * ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2));
      return { lat: p / R, lon: (th / n + l0) / R };
    }
    function latLonToLcc(lat, lon) {
      const r = a * F * t(lat * R) ** n, th = n * (lon * R - l0);
      return { x: r * Math.sin(th), y: r0 - r * Math.cos(th) };
    }
    const mercToLatLon = (x, y) => ({ lat: (2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) / R, lon: x / 6378137 / R });
    return { lccToLatLon, latLonToLcc, mercToLatLon };
  })();

  // ---------- Adresses Québec : registre officiel des adresses du gouvernement du Québec ----------
  // (gratuit, sans clé ; tenu à jour avec les municipalités). Service ArcGIS « findAddressCandidates ».
  const AQ = [
    "https://servicescarto.mrnf.gouv.qc.ca/pes/rest/services/Territoire/Adresse_Geocodage/GeocodeServer",
    "https://servicescarto.mern.gouv.qc.ca/pes/rest/services/Territoire/AdressesQuebec_Geocodage/GeocodeServer"
  ];
  let aqDown = 0, aqWhy = "";   // si le service ne répond pas, on ne le réessaie pas à chaque adresse (1 minute)
  // Appel direct ; si le navigateur le bloque, appel « JSONP » (que ces serveurs gouvernementaux acceptent)
  function getJson(url) {
    return fetchT(url, 7000).then(r => { if (!r.ok) throw new Error("http " + r.status); return r.json(); }).catch(e => { glog("Adresses Québec : accès direct impossible (" + (e && e.name === "AbortError" ? "délai dépassé" : (e && e.name ? e.name + " : " : "") + (e && e.message || e)) + "), 2e essai par une autre méthode"); return new Promise((res, rej) => {
      const cb = "__aq" + Math.random().toString(36).slice(2);
      const sc = document.createElement("script");
      const done = () => { delete window[cb]; sc.remove(); clearTimeout(t); };
      const t = setTimeout(() => { done(); rej(new Error("délai dépassé")); }, 6000);
      window[cb] = j => { done(); res(j); };
      sc.onerror = () => { done(); rej(new Error("serveur injoignable")); };
      sc.src = url + "&callback=" + cb; document.head.append(sc);
    }); });
  }
  async function adressesQuebec(street, city, postal) {
    if (Date.now() < aqDown) { glog("Adresses Québec : pas essayé (échec il y a moins d'une minute : " + aqWhy + ")"); return null; }
    const line = [street, city, postal].filter(Boolean).join(", ");
    for (const base of AQ) {
      try {
        const u = base + "/findAddressCandidates?f=json&outSR=4326&maxLocations=5&outFields=*&SingleLine=" + encodeURIComponent(line);
        const j = await getJson(u);
        const cands = (j && j.candidates) || [];
        const wkid = j?.spatialReference?.latestWkid || j?.spatialReference?.wkid;
        glog("Adresses Québec (" + base.split("/")[2] + ") : " + (j && j.error ? "erreur " + JSON.stringify(j.error).slice(0, 120) : cands.length + " résultat(s), système " + wkid) +
          cands.slice(0, 3).map(c => "\n      • " + c.address + " — score " + Math.round(c.score) + " — x " + c.location?.x + ", y " + c.location?.y + (c.attributes?.Addr_type ? " — " + c.attributes.Addr_type : "")).join(""));
        for (const c of cands.sort((a, b) => (b.score || 0) - (a.score || 0))) {
          if ((c.score || 0) < 75 || !c.location) continue;
          const addr = c.address || c.attributes?.Match_addr || "";
          // la rue doit être la bonne ; le numéro civique doit y être pour une position exacte
          const road = addr.split(",")[0].replace(/^\d+[A-Za-z]?(-\d+)?\s+/, "");
          if (!roadOk(street, road)) continue;
          let lat = c.location.y, lon = c.location.x;
          // le service peut répondre dans son propre système : Lambert du Québec (32198) ou Web Mercator (3857)
          if (wkid === 32198) ({ lat, lon } = Proj.lccToLatLon(c.location.x, c.location.y));
          else if (wkid === 3857 || wkid === 102100) ({ lat, lon } = Proj.mercToLatLon(c.location.x, c.location.y));
          else if (wkid && wkid !== 4326 && wkid !== 4269) { glog("   système de coordonnées inconnu (" + wkid + "), réponse ignorée"); continue; }
          if (!(lat > 44 && lat < 63 && lon > -80 && lon < -56)) continue;   // hors Québec : réponse suspecte
          const num = civic(street), typ = String(c.attributes?.Addr_type || "");
          const exact = !!num && new RegExp("^\\s*" + num + "\\b").test(addr) && !/locality|postal|street ?name|streetname/i.test(typ);
          return { lat, lon, house: exact };
        }
        return null;   // le service a répondu, mais rien de sûr
      } catch (e) { aqWhy = (e && e.message || String(e)); glog("Adresses Québec (" + base.split("/")[2] + ") : échec — " + aqWhy); }
    }
    aqDown = Date.now() + 60 * 1000;
    return null;
  }

  function knownCityList() {
    const set = new Set(stops.map(x => x.city).filter(Boolean));
    try { const lc = localStorage.getItem("ma-tournee.lastCity"); if (lc) set.add(lc); } catch {}
    return [...set];
  }
  async function geocode(s) {
    let street = s.street, city = s.city;
    // ville restée collée à la fin de la rue (« 400 rue Lasalle Rimouski »)
    if (!city) {
      const low = street.toLowerCase();
      const kc = knownCityList().find(c => low.endsWith(" " + c.toLowerCase()));
      if (kc) { city = kc; street = street.slice(0, -kc.length).trim(); }
    }
    const near = me ? { viewbox: [me.lon - 0.4, me.lat + 0.3, me.lon + 0.4, me.lat - 0.3].join(","), bounded: 1 } : {};
    const ok = r => r && { lat: r.lat, lon: r.lon, precise: r.house, street, city };
    // 0) registre officiel du Québec d'abord (le plus à jour, surtout en région)
    try {
      for (const v of streetVariants(street)) {
        const r = await adressesQuebec(v, city, s.postal);
        if (r) return { ...ok(r), source: "aq" };
        if (Date.now() < aqDown) break;
      }
    } catch {}
    // 1) recherche précise (rue + ville + code postal)
    if (city || s.postal) { const r = await nominatim({ street, city, postalcode: s.postal }, street); if (r) return ok(r); await pause(1100); }
    // 2) variantes du nom de rue (« rue », traits d'union)
    for (const v of streetVariants(street)) {
      const r = await nominatim(city ? { street: v, city } : { street: v, ...near }, v);
      if (r) return ok(r);
      await pause(1100);
    }
    // 3) recherche tolérante (Photon)
    try {
      for (const v of streetVariants(street).slice(-1)) {
        const r = await photon([v, city, s.postal].filter(Boolean).join(" "), v);
        if (r) return ok(r);
      }
    } catch {}
    // 4) au moins le code postal, puis la ville (position approximative)
    if (s.postal) { try { const r = await photon(s.postal); if (r) return { ...r, precise: false, street, city }; } catch {} }
    if (city) { const r = await nominatim({ city }); if (r) return { ...r, precise: false, street, city }; }
    return null;
  }

  // adresses pas trouvées avant : on réessaie avec la recherche améliorée
  stops.filter(s => s.geo === "none" || s.geo === "pending").forEach(s => { s.geo = "pending"; geocodeLater(s.id); });

  // ---------- carte ----------
  const map = L.map("map", { zoomControl: false, attributionControl: true }).setView([46.81, -71.21], 11);
  // Fond de carte style Google Maps : OpenFreeMap (gratuit, sans clé), version sombre si le téléphone est en mode sombre.
  // Si ça ne charge pas (pas de WebGL, service en panne), on revient à la carte OpenStreetMap classique.
  const darkQ = window.matchMedia("(prefers-color-scheme: dark)");
  const styleUrl = () => "https://tiles.openfreemap.org/styles/" + (darkQ.matches ? "dark" : "liberty");
  let base = null, fellBack = false;
  function useOsm() {
    if (fellBack) return; fellBack = true;
    if (base) map.removeLayer(base);
    base = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  }
  try {
    const c = document.createElement("canvas");
    if (!L.maplibreGL || !window.maplibregl || !(c.getContext("webgl2") || c.getContext("webgl"))) throw 0;
    base = L.maplibreGL({ style: styleUrl(), attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © OpenStreetMap' }).addTo(map);
    const gl = base.getMaplibreMap();
    let loaded = false;
    gl.once("load", () => { loaded = true; });
    gl.on("error", () => { if (!loaded) useOsm(); });
    setTimeout(() => { if (!loaded) useOsm(); }, 12000);
    darkQ.addEventListener?.("change", () => { if (!fellBack) gl.setStyle(styleUrl()); });
  } catch { useOsm(); }
  const layer = L.layerGroup().addTo(map);
  let meMarker = null;

  function drawMap(list) {
    layer.clearLayers();
    list.forEach((s, i) => {
      if (!hasGeo(s)) return;
      const cls = "pin" + (s.done ? " done" : "") + (s.geo === "approx" ? " approx" : "") + (selected === s.id ? " sel" : "");
      const icon = L.divIcon({ className: "", html: `<div class="${cls}"><span>${i + 1}</span></div>`, iconSize: [32, 32], iconAnchor: [16, 39] });
      L.marker([s.lat, s.lon], { icon, zIndexOffset: selected === s.id ? 1000 : 0 }).on("click", () => select(s.id, true)).addTo(layer);
    });
  }
  function fit() { if (viewDay) fitTo(viewDay.stops); else fitTo(stops, true); }
  function fitTo(list, withMe) {
    const pts = list.filter(hasGeo).map(s => [s.lat, s.lon]);
    if (withMe && me) pts.push([me.lat, me.lon]);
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
    if (fromMap) { document.getElementById("stop-" + id)?.scrollIntoView({ behavior: "smooth", block: "center" }); }
    else if (s && hasGeo(s)) { setBig(false); map.setView([s.lat, s.lon], Math.max(map.getZoom(), 15)); }
  }

  function render() {
    const hist = !!viewDay;
    document.body.classList.toggle("hist", hist || showDays);
    $("histBar").hidden = !(hist || showDays);
    $("todayHead").hidden = hist || showDays;
    $("days").hidden = !showDays;
    $("list").hidden = showDays;
    $("histTitle").textContent = showDays ? "Historique" : hist ? niceDay(viewDay.date) : "";
    if (showDays) { $("empty").hidden = true; renderDays(); drawMap([]); return; }
    const list = hist ? [...viewDay.stops].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.created - b.created) : sorted();
    const todo = list.filter(s => !s.done);
    $("nTodo").textContent = todo.length; $("nDone").textContent = list.length - todo.length;
    $("empty").hidden = hist || list.length > 0;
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
      {
        const w = document.createElement("div"); w.className = "sub geoline" + (s.geo === "none" ? " warn" : "");
        const t = document.createElement("span");
        t.textContent = s.geo === "pending" ? "Recherche de la position…" : s.geo === "approx" ? "Position approximative" : s.geo === "none" ? "Pas trouvée sur la carte." :
          s.geo === "manual" ? "Point placé à la main" : "Position : " + (s.src === "aq" ? "Adresses Québec" : "OpenStreetMap");
        const d = document.createElement("button"); d.type = "button"; d.className = "linkbtn"; d.textContent = "Détail";
        d.onclick = () => showDiag(s);
        w.append(t, d); info.append(w);
      }
      if (hist) {
        const w = document.createElement("div"); w.className = "sub";
        w.textContent = s.done ? "Livré" + (s.doneAt ? " à " + new Date(s.doneAt).toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" }) : "") : "Pas livré";
        info.append(w); li.append(num, info);
        li.addEventListener("click", () => { selected = s.id; render(); if (hasGeo(s)) map.setView([s.lat, s.lon], Math.max(map.getZoom(), 15)); });
        ol.append(li); return;
      }
      const acts = document.createElement("div"); acts.className = "acts";
      const go = document.createElement("a"); go.className = "btn primary"; go.textContent = "Y aller"; go.target = "_blank"; go.rel = "noopener";
      go.href = "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(navAddr(s));
      const dn = btn(s.done ? "Pas livré" : "Livré ✓", () => update(s.id, { done: !s.done, doneAt: s.done ? null : Date.now() }));
      const ed = btn("Modifier", () => openSheet(s));
      const fix = btn("Corriger le point", () => startPlacing(s));
      const rm = btn("Retirer", () => { if (rm.dataset.armed) remove(s.id); else { rm.dataset.armed = 1; rm.textContent = "Confirmer ?"; setTimeout(() => { delete rm.dataset.armed; rm.textContent = "Retirer"; }, 3000); } });
      rm.classList.add("ghost", "danger");
      acts.append(go, dn, ed, fix, rm); info.append(acts);
      li.append(num, info);
      li.addEventListener("click", e => { if (!e.target.closest("a,button")) select(s.id, false); });
      ol.append(li);
    });
    drawMap(list);
  }
  // ---------- historique ----------
  const niceDay = d => { const [y, m, j] = d.split("-").map(Number); const t = new Date(y, m - 1, j).toLocaleDateString("fr-CA", { weekday: "long", day: "numeric", month: "long", year: "numeric" }); return t.charAt(0).toUpperCase() + t.slice(1); };
  async function renderDays() {
    const ul = $("days"); ul.textContent = "";
    let days = [];
    try { days = (await History2.all()).filter(d => d.stops && d.stops.length); } catch {}
    if (!showDays) return;
    ul.textContent = "";
    days.sort((a, b) => b.date.localeCompare(a.date));
    if (!days.length) { const p = document.createElement("p"); p.className = "empty"; p.textContent = "Aucune journée gardée pour l'instant. Tes journées s'ajoutent ici toutes seules."; ul.append(p); return; }
    days.forEach(d => {
      const done = d.stops.filter(s => s.done).length;
      const li = document.createElement("li"); li.className = "day";
      const b = document.createElement("button"); b.type = "button";
      const t = document.createElement("span"); t.className = "dname"; t.textContent = niceDay(d.date) + (d.date === today() ? " (aujourd'hui)" : "");
      const c = document.createElement("span"); c.className = "dcount"; c.textContent = done + (done > 1 ? " livrés" : " livré") + " sur " + d.stops.length;
      b.append(t, c); b.onclick = () => openDay(d); li.append(b); ul.append(li);
    });
  }
  function openDay(d) { viewDay = d; showDays = false; selected = null; render(); fitTo(d.stops); }
  function closeHistory() { viewDay = null; showDays = false; selected = null; render(); fit(); }
  $("histTopBtn").onclick = () => { showDays = true; viewDay = null; render(); };
  $("backBtn").onclick = () => { if (viewDay) { viewDay = null; showDays = true; render(); } else closeHistory(); };
  $("todayBtn").onclick = closeHistory;

  // ---------- corriger un point à la main ----------
  let placing = null;
  function startPlacing(s) {
    placing = s.id; setBig(false);
    if (hasGeo(s)) map.setView([s.lat, s.lon], Math.max(map.getZoom(), 16));
    document.body.classList.add("placing");
    $("placeBar").hidden = false; $("placeText").textContent = "Touche la carte à l'endroit exact du " + (s.unit ? s.unit + "-" : "") + s.street;
  }
  function stopPlacing() { placing = null; document.body.classList.remove("placing"); $("placeBar").hidden = true; }
  map.on("click", e => {
    if (!placing) return;
    const id = placing; stopPlacing();
    update(id, { lat: e.latlng.lat, lon: e.latlng.lng, geo: "manual" });
    toast("Point déplacé.");
  });
  $("placeCancel").onclick = stopPlacing;

  function showDiag(s) {
    const lines = geoLog[s.id];
    $("diagText").textContent = [(s.unit ? s.unit + "-" : "") + s.street + ", " + [s.city, s.postal].filter(Boolean).join(" "),
      "État : " + s.geo + (s.src ? " (" + s.src + ")" : "") + (hasGeo(s) ? " — " + s.lat.toFixed(5) + ", " + s.lon.toFixed(5) : ""), "",
      ...(lines && lines.length ? lines : ["Pas de recherche faite depuis l'ouverture de l'app. Touche « Chercher de nouveau »."])].join("\n");
    $("diagRetry").onclick = () => { aqDown = 0; update(s.id, { geo: "pending" }); geocodeLater(s.id, true); $("diag").hidden = true; toast("Recherche relancée."); };
    $("diag").hidden = false;
  }
  $("diagClose").onclick = () => { $("diag").hidden = true; };
  $("diagCopy").onclick = () => { navigator.clipboard?.writeText($("diagText").textContent).then(() => toast("Copié."), () => {}); };

  function btn(label, fn) { const b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = label; b.onclick = fn; return b; }

  function setBig(big) {
    $("panel").classList.toggle("big", big);
    $("grip").setAttribute("aria-expanded", big);
    $("gripTxt").textContent = big ? "▼ Voir la carte" : "▲ Agrandir la liste";
  }
  $("grip").onclick = () => setBig(!$("panel").classList.contains("big"));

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
    if ($("voiceBox")) $("voiceBox").hidden = true;
    $("sheetBg").hidden = false;
  }
  $("typeBtn").onclick = () => openSheet(null);
  function closeSheet() {
    stopVoice(); $("sheetBg").hidden = true;
    if (Scanner.isOpen?.()) Scanner.pause?.(false);
  }
  $("cancelBtn").onclick = closeSheet;
  $("sheetBg").addEventListener("click", e => { if (e.target === $("sheetBg")) closeSheet(); });

  // ---------- adresse à la voix ----------
  let rec = null;
  function knownCities() {
    const count = {};
    [...stops].reverse().forEach(s => { if (s.city) count[s.city] = (count[s.city] || 0) + 1; });
    try { const lc = localStorage.getItem("ma-tournee.lastCity"); if (lc) count[lc] = (count[lc] || 0) + 0.5; } catch {}
    return Object.keys(count).sort((a, b) => count[b] - count[a]);
  }
  function voiceMsg(text, cls) { const b = $("voiceBox"); b.hidden = false; b.className = "voicebox" + (cls ? " " + cls : ""); $("voiceText").textContent = text; }
  function stopVoice() { if (rec) { try { rec.abort(); } catch {} rec = null; } }
  function startVoice() {
    stopVoice();
    voiceMsg("Je t'écoute… Dis l'adresse : numéro, rue, appartement, ville.", "on");
    rec = Voice.listen({
      onInterim: t => voiceMsg("« " + t + " »", "on"),
      onFinal: t => {
        const cities = knownCities();
        const r = Voice.parseSpoken(t, cities);
        if (r.street) $("fStreet").value = r.street;
        if (r.unit) $("fUnit").value = r.unit;
        if (r.postal) $("fPostal").value = r.postal;
        $("fCity").value = r.city || $("fCity").value || cities[0] || "";
        voiceMsg("J'ai compris : « " + t + " ». Vérifie, puis touche Enregistrer.");
      },
      onError: e => {
        rec = null;
        voiceMsg(e === "not-allowed" || e === "service-not-allowed" ? "Le micro est bloqué. Autorise le micro pour ce site dans Chrome."
          : e === "no-speech" ? "Je n'ai rien entendu. Touche Parler pour réessayer."
          : e === "unsupported" ? "La dictée n'est pas disponible sur ce téléphone. Tape l'adresse."
          : e === "network" ? "La dictée a besoin d'Internet. Réessaie quand tu as du signal."
          : "La dictée n'a pas marché. Touche Parler pour réessayer.", "err");
      },
      onEnd: () => { rec = null; const b = $("voiceBox"); b.classList.remove("on"); }
    });
  }
  function voiceAdd() {
    openSheet(null);
    $("sheetTitle").textContent = "Dire une adresse";
    startVoice();
  }
  // (si une partie de la page manque — ancienne copie — le reste de l'app continue de marcher)
  const voiceOk = window.Voice && Voice.supported && $("voiceBox");
  for (const [id, fn] of [["voiceBtn", voiceAdd], ["sheetMic", startVoice], ["scanVoiceBtn", () => { Scanner.pause?.(true); voiceAdd(); }]]) {
    const el = $(id); if (!el) continue;
    if (voiceOk) el.onclick = fn; else el.hidden = true;
  }
  $("sheet").addEventListener("submit", e => {
    e.preventDefault();
    const postal = LabelParser.fixPostal($("fPostal").value) || $("fPostal").value.trim().toUpperCase();
    const a = { street: $("fStreet").value.trim(), unit: $("fUnit").value.trim(), postal, city: $("fCity").value.trim(), name: $("fName").value.trim() };
    if (!a.street) return;
    if (a.city) try { localStorage.setItem("ma-tournee.lastCity", a.city); } catch {}
    if (editing) { update(editing, { ...a, geo: "pending", lat: null, lon: null }); geocodeLater(editing, true); }
    else {
      const r = addStop(a);
      if (r.dup) toast("Cette adresse est déjà dans la tournée.");
      else {
        toast("Ajouté : " + addrText(r.stop));
        if (Scanner.isOpen?.()) { sessionCount++; $("sCount").textContent = sessionCount; lastAdded = r.stop.id; $("last").hidden = false; $("undoBtn").hidden = false; $("lastText").textContent = "✓ " + addrText(r.stop); }
      }
    }
    closeSheet();
  });

  let tt = null;
  function toast(t) { const el = $("toast"); el.textContent = t; el.hidden = false; clearTimeout(tt); tt = setTimeout(() => el.hidden = true, 3500); }

  render(); fit(); rollover().then(fit);
  // si l'app reste ouverte pendant la nuit
  document.addEventListener("visibilitychange", () => { if (!document.hidden) rollover(); });
  // Prépare la lecture en arrière-plan pour que le premier scan soit rapide
  setTimeout(() => Scanner.preload(), 2500);
  if ("serviceWorker" in navigator) {
    // une nouvelle version vient d'être installée : on recharge une fois pour l'afficher au complet
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !window.__reloaded) { window.__reloaded = true; location.reload(); } });
    navigator.serviceWorker.register("sw.js").then(reg => reg.update()).catch(() => {});
  }
})();
