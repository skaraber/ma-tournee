# Ma Tournée

Application web (PWA) pour livreur : on pointe la caméra sur l'étiquette d'un colis, l'adresse du destinataire est lue en direct (sans prendre de photo) et ajoutée comme point sur la carte.

- Lecture du texte sur le téléphone : [Tesseract.js](https://github.com/naptha/tesseract.js) (rien n'est envoyé à un serveur pour la lecture).
- Position des adresses : OpenStreetMap / Nominatim.
- Carte : Leaflet + tuiles OpenStreetMap.
- Navigation : boutons « Y aller » et « Itinéraire » vers Google Maps (10 arrêts max par itinéraire).
- Les données restent sur le téléphone (stockage local du navigateur).

Fichiers : `index.html`, `style.css`, `app.js` (carte, liste, tournée), `scanner.js` (caméra + lecture), `parse.js` (reconnaissance de l'adresse canadienne), `sw.js` (hors ligne).

Tests : `node test/parse.test.js`
