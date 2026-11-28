// Historique des journées de livraison, gardé sur le téléphone (IndexedDB).
// Une fiche par jour : { date: "2026-11-28", stops: [...], savedAt }
(function () {
  "use strict";
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open("ma-tournee", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("days", { keyPath: "date" });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction("days", mode), st = t.objectStore("days");
      let out; const r = fn(st); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  }
  const get = date => tx("readonly", st => st.get(date));
  const all = () => tx("readonly", st => st.getAll());
  const del = date => tx("readwrite", st => st.delete(date));
  // Remplace la journée par ces arrêts (journée en cours)
  const put = (date, stops) => stops.length ? tx("readwrite", st => st.put({ date, stops, savedAt: Date.now() })) : del(date);
  // Ajoute des arrêts à une journée sans écraser ceux déjà gardés (passage au lendemain)
  async function merge(date, stops) {
    const cur = (await get(date)) || { date, stops: [] };
    const byId = new Map(cur.stops.map(s => [s.id, s]));
    stops.forEach(s => byId.set(s.id, s));
    return tx("readwrite", st => st.put({ date, stops: [...byId.values()], savedAt: Date.now() }));
  }
  // Demande au navigateur de ne pas effacer ces données pour faire de la place
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {}

  window.History2 = { get, all, put, merge, del };
})();
