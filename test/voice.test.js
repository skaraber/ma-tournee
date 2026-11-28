const assert = require("assert");
const { parseSpoken } = require("../voice.js");

function check(text, want, cities) {
  const r = parseSpoken(text, cities);
  for (const k of Object.keys(want)) assert.strictEqual(r[k], want[k], `${k}: « ${r[k]} » au lieu de « ${want[k]} » pour « ${text} »`);
}

check("51 notre dame est appartement 2 Rimouski G5L 1Z5", { street: "51 Notre Dame Est", unit: "2", city: "Rimouski", postal: "G5L 1Z5" }, ["Rimouski"]);
check("51 notre dame est, appartement 2, à Rimouski, G5L 1Z5", { street: "51 Notre Dame Est", unit: "2", city: "Rimouski", postal: "G5L 1Z5" });
check("142 rue Saint-Germain Est à Rimouski", { street: "142 rue Saint-Germain Est", city: "Rimouski", postal: "" });
check("278 avenue Belzile app 4", { street: "278 avenue Belzile", unit: "4", city: "" });
check("88 chemin du Lac Rimouski", { street: "88 chemin du Lac", city: "Rimouski" }, ["Rimouski", "Mont-Joli"]);
check("12 rue Principale code postal G 0 L 2 Z 0", { street: "12 rue Principale", postal: "G0L 2Z0" });
check("12 rue Principale gé zéro elle deux zed zéro", { street: "12 rue Principale", postal: "G0L 2Z0" });
check("12 rue Principale g0l 2z0", { street: "12 rue Principale", postal: "G0L 2Z0" });
console.log("voice: ok");
