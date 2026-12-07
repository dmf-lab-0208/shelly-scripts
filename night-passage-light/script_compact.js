// Night passage light — compact copy of script.js (same logic). SET the sun table for your site.
// Webhook: GET http://<SHELLY_IP>/rpc/Script.Start?id=<SCRIPT_ID>   Run on startup = OFF
let RELAIS = 0;
let ATTENTE_S = 20;
let DUREE_S = 15 * 60;
let MARGE_MIN = 30;
let SI_HEURE_INCONNUE = true;
let RESPECTER_MANUEL = true;
// Sample sun table: Toulouse (city-level). Replace with: node tools/gen_table.js LAT LON
let LEVER = [445, 448, 441, 426, 405, 380, 353, 326, 301, 279, 262, 254, 253, 260, 273, 289, 306, 323, 340, 358, 376, 396, 416, 433, 445];
let COUCHER = [981, 992, 1010, 1031, 1051, 1071, 1089, 1108, 1126, 1144, 1160, 1173, 1179, 1178, 1168, 1150, 1127, 1101, 1073, 1046, 1020, 999, 984, 978, 981];
function nuit() {
let sys = Shelly.getComponentStatus("sys");
let t = sys ? sys.unixtime : null;
if (typeof t !== "number" || t < 1700000000) return SI_HEURE_INCONNUE;
let jours = t / 86400;
let p = jours - 18617 - Math.floor((jours - 18617) / 365.2422) * 365.2422;
let x = p * 24 / 365.2422;
let i = Math.floor(x);
let f = x - i;
if (i > 23) { i = 23; f = 1; }
let lever = LEVER[i] + (LEVER[i + 1] - LEVER[i]) * f;
let coucher = COUCHER[i] + (COUCHER[i + 1] - COUCHER[i]) * f;
let m = (t - Math.floor(jours) * 86400) / 60;
return m >= coucher - MARGE_MIN || m <= lever + MARGE_MIN;
}
function fin() {
Shelly.call("Script.Stop", { id: Shelly.getCurrentScriptId() });
}
function allumer() {
if (RESPECTER_MANUEL) {
let sw = Shelly.getComponentStatus("switch", RELAIS);
if (sw && sw.output && !sw.timer_type) { fin(); return; }
}
Shelly.call("Switch.Set", { id: RELAIS, on: true, toggle_after: DUREE_S }, fin);
}
if (nuit()) {
Timer.set(ATTENTE_S * 1000, false, allumer);
} else {
fin();
}
