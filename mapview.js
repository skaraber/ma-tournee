// Carte de l'app : la vraie carte Google si une clé Google est entrée dans les Réglages,
// sinon la carte gratuite (OpenFreeMap / OpenStreetMap). Le reste de l'app parle à « MapView »
// sans savoir laquelle est affichée.
(function () {
  "use strict";
  const COLORS = { todo: "#192168", done: "#2f8f5b", sel: "#af1e2d" };

  // ---------- Carte gratuite (Leaflet) ----------
  function leaflet(el) {
    const map = L.map(el, { zoomControl: false, attributionControl: true }).setView([46.81, -71.21], 11);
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
    let meMarker = null, clickCb = null;
    map.on("click", e => clickCb && clickCb(e.latlng.lat, e.latlng.lng));
    return {
      kind: "libre",
      setView: (lat, lon, z) => map.setView([lat, lon], z),
      getZoom: () => map.getZoom(),
      fit(pts, padBottom) {
        if (pts.length === 1) map.setView(pts[0], 15);
        else if (pts.length) map.fitBounds(pts, { padding: [50, 50], paddingBottomRight: [0, padBottom] });
      },
      pins(list) {
        layer.clearLayers();
        for (const p of list) {
          const cls = "pin" + (p.done ? " done" : "") + (p.approx ? " approx" : "") + (p.sel ? " sel" : "");
          const icon = L.divIcon({ className: "", html: `<div class="${cls}"><span>${p.label}</span></div>`, iconSize: [32, 32], iconAnchor: [16, 39] });
          L.marker([p.lat, p.lon], { icon, zIndexOffset: p.sel ? 1000 : 0 }).on("click", p.onClick).addTo(layer);
        }
      },
      me(lat, lon) {
        if (!meMarker) meMarker = L.marker([lat, lon], { icon: L.divIcon({ className: "", html: '<div class="me"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false }).addTo(map);
        else meMarker.setLatLng([lat, lon]);
      },
      onClick(cb) { clickCb = cb; },
      refresh() { setTimeout(() => map.invalidateSize(), 50); },
      destroy() { map.remove(); }
    };
  }

  // ---------- Chargement de Google Maps ----------
  let gPromise = null, gAuthFailed = false;
  function loadGoogle(key) {
    if (window.google && google.maps && google.maps.Map) return Promise.resolve();
    if (gPromise) return gPromise;
    gPromise = new Promise((res, rej) => {
      // Google appelle gm_authFailure si la clé est refusée (mauvaise clé, site pas autorisé, facturation…)
      window.gm_authFailure = () => { gAuthFailed = true; window.dispatchEvent(new Event("google-key-refused")); rej(new Error("clé refusée")); };
      window.__gmReady = () => res();
      const sc = document.createElement("script");
      sc.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(key) + "&v=weekly&language=fr&region=CA&loading=async&callback=__gmReady";
      sc.async = true;
      sc.onerror = () => { gPromise = null; rej(new Error("Google injoignable")); };
      document.head.append(sc);
      setTimeout(() => rej(new Error("délai dépassé")), 15000);
    });
    return gPromise;
  }

  // ---------- Vraie carte Google ----------
  const PIN = "M12 0C5.4 0 0 5.4 0 12c0 9 12 22 12 22s12-13 12-22C24 5.4 18.6 0 12 0z";
  async function importAll() {
    // avec « loading=async », Google recommande de charger chaque partie avant de s'en servir
    if (google.maps.importLibrary) { await google.maps.importLibrary("maps"); await google.maps.importLibrary("marker"); await google.maps.importLibrary("geocoding"); }
  }
  async function googleMap(el, center) {
    await importAll();
    const g = google.maps;
    const map = new g.Map(el, {
      center: center || { lat: 46.81, lng: -71.21 }, zoom: center ? 14 : 11,
      disableDefaultUI: true, clickableIcons: false, gestureHandling: "greedy", keyboardShortcuts: false
    });
    let markers = [], meMarker = null, clickCb = null;
    map.addListener("click", e => clickCb && clickCb(e.latLng.lat(), e.latLng.lng()));
    // « shown » se règle quand Google a vraiment dessiné la carte (les tuiles sont arrivées)
    const shown = new Promise(res => { g.event.addListenerOnce(map, "tilesloaded", () => res(true)); });
    return {
      kind: "google", shown, size: () => el.clientWidth + "×" + el.clientHeight,
      setView: (lat, lon, z) => { map.setCenter({ lat, lng: lon }); map.setZoom(z); },
      getZoom: () => map.getZoom(),
      fit(pts, padBottom) {
        if (pts.length === 1) { map.setCenter({ lat: pts[0][0], lng: pts[0][1] }); map.setZoom(15); }
        else if (pts.length) {
          const b = new g.LatLngBounds(); pts.forEach(p => b.extend({ lat: p[0], lng: p[1] }));
          map.fitBounds(b, { top: 90, right: 40, bottom: padBottom, left: 40 });
        }
      },
      pins(list) {
        markers.forEach(m => m.setMap(null)); markers = [];
        for (const p of list) {
          const m = new g.Marker({
            map, position: { lat: p.lat, lng: p.lon }, zIndex: p.sel ? 1000 : 10,
            icon: { path: PIN, fillColor: p.sel ? COLORS.sel : p.done ? COLORS.done : COLORS.todo, fillOpacity: 1,
              strokeColor: "#ffffff", strokeWeight: 2, scale: p.sel ? 1.35 : 1.1, anchor: new g.Point(12, 34), labelOrigin: new g.Point(12, 12) },
            label: { text: String(p.label), color: "#ffffff", fontWeight: "700", fontSize: "13px" }
          });
          m.addListener("click", p.onClick);
          markers.push(m);
        }
      },
      me(lat, lon) {
        if (!meMarker) meMarker = new g.Marker({ map, position: { lat, lng: lon }, clickable: false, zIndex: 5,
          icon: { path: g.SymbolPath.CIRCLE, scale: 8, fillColor: "#2a7fff", fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 3 } });
        else meMarker.setPosition({ lat, lng: lon });
      },
      onClick(cb) { clickCb = cb; },
      destroy() { markers.forEach(m => m.setMap(null)); if (meMarker) meMarker.setMap(null); el.textContent = ""; }
    };
  }

  // ---------- Recherche d'adresse Google ----------
  async function geocodeGoogle(address, near) {
    await importAll();
    const g = google.maps;
    const req = { address, region: "ca", componentRestrictions: { country: "CA" } };
    if (near) req.bounds = new g.LatLngBounds({ lat: near.lat - 0.5, lng: near.lon - 0.7 }, { lat: near.lat + 0.5, lng: near.lon + 0.7 });
    const { results } = await new g.Geocoder().geocode(req);
    return (results || []).map(r => {
      const comp = t => (r.address_components.find(c => c.types.includes(t)) || {}).long_name || "";
      return {
        lat: r.geometry.location.lat(), lon: r.geometry.location.lng(),
        type: r.geometry.location_type, partial: !!r.partial_match,
        number: comp("street_number"), road: comp("route"), city: comp("locality") || comp("sublocality") || comp("administrative_area_level_3"),
        postal: comp("postal_code"), text: r.formatted_address
      };
    });
  }

  window.MapView = { leaflet, googleMap, loadGoogle, geocodeGoogle, googleRefused: () => gAuthFailed };
})();
