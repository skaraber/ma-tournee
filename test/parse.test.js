const assert = require("assert");
const { parseLabel, fixPostal } = require("../parse.js");

assert.strictEqual(fixPostal("H2X1Y4"), "H2X 1Y4");
assert.strictEqual(fixPostal("HZX1Y4"), "H2X 1Y4");  // Z lu à la place de 2
assert.strictEqual(fixPostal("G1R 4P5".replace(" ", "")), "G1R 4P5");
assert.strictEqual(fixPostal("D1R4P5"), null);       // D n'est jamais une 1re lettre

const cases = [
  {
    text: `FROM: Entrepot ABC\n1500 boul. Industriel\nLaval QC H7L 4R9\nSHIP TO:\nMARIE TREMBLAY\n4521 RUE SAINT-DENIS\nMONTREAL QC H2J 2L4\nTRACKING 1Z999AA10123456784`,
    want: { street: "4521 Rue Saint-Denis", postal: "H2J 2L4", city: "Montreal" }
  },
  {
    text: `Destinataire\nJean Gagnon\n12-345 avenue des Érables\nQuébec, QC  G1R 4P5`,
    want: { street: "345 avenue des Érables", unit: "12", postal: "G1R 4P5", city: "Québec" }
  },
  {
    text: `Paul Roy\n88 chemin du Lac\nSherbrooke\nQC J1H SG7`,
    want: { street: "88 chemin du Lac", postal: "J1H 5G7", city: "Sherbrooke" }
  }
];
for (const c of cases) {
  const r = parseLabel(c.text);
  for (const k of Object.keys(c.want)) assert.strictEqual(r[k], c.want[k], `${k}: ${r[k]} != ${c.want[k]}\n${c.text}`);
  assert.ok(r.complete);
}
assert.strictEqual(parseLabel("MARIE TREMBLAY\n4521 RUE SAINT-DENIS\nMONTREAL QC H2) 2L4").postal, "H2J 2L4");
assert.strictEqual(parseLabel("ARIE TREMBLAY\n4521 RUE SAINT-DENIS\nONTREAL QC H2}) 2L4").postal, "H2J 2L4");
for (const [line, unit] of [["APP 4 - 278 AVENUE BELZILE", "4"], ["Apt. 12, 278 avenue Belzile", "12"], ["#4-278 avenue Belzile", "4"], ["278 avenue Belzile app 4", "4"], ["278 AVENUE BELZILE", ""]]) {
  const r = parseLabel("Marc Ouellet\n" + line + "\nRIMOUSKI QC G5L 3E5");
  assert.ok(r && r.complete, line); assert.strictEqual(r.street.toLowerCase(), "278 avenue belzile", line); assert.strictEqual(r.unit, unit, line);
}
// une bande qui ne voit que l'expéditeur ne doit rien donner
assert.strictEqual(parseLabel("FROM: AMAZON.CA YUL2\n1500 BOUL INDUSTRIEL\nLAVAL QC H7L 4R9"), null);
assert.strictEqual(parseLabel("PUROLATOR 1 OF 1\nRET: 3300 CH COTE-VERTU\nST-LAURENT QC H4R 2B7"), null);
assert.strictEqual(parseLabel("Expéditeur: Boutique XYZ\n88 av. du Parc\nMontréal QC H2V 4E7\nDestinataire\nMarc Ouellet\n278 avenue Belzile\nRimouski QC G5L 3E5").postal, "G5L 3E5");
const { sameAddress } = require("../parse.js");
assert.ok(sameAddress({ street: "278 Avenue Belzile", unit: "4", postal: "G5L 3E5" }, { street: "278 pvENUÉ petzikF", unit: "4", postal: "G5K 3E5" }));
assert.ok(!sameAddress({ street: "278 Avenue Belzile", unit: "4", postal: "G5L 3E5" }, { street: "278 Avenue Belzile", unit: "5", postal: "G5L 3E5" }));
assert.ok(!sameAddress({ street: "278 Avenue Belzile", postal: "G5L 3E5" }, { street: "278 Rue Saint-Pierre", postal: "G5L 1A1" }));
assert.strictEqual(parseLabel("Paul Roy\n88 chemin du Lac\nRIMOUSKI ac G5L 1B3").city, "Rimouski");
assert.strictEqual(parseLabel("bonjour\nrien ici"), null);
console.log("parse: ok");
