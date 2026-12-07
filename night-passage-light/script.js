/*
 * Night passage light — Shelly 1PM Mini Gen4 (and other Gen3/Gen4 with Switch + Script)
 *
 * Trigger: UniFi Protect webhook
 *   GET http://<SHELLY_IP>/rpc/Script.Start?id=<SCRIPT_ID>
 *
 * Sequence: wait ATTENTE_S, then turn relay on for DUREE_S.
 * The Shelly itself turns the relay off (Switch.Set toggle_after), even if the
 * script is stopped. Runs only at night: MARGE_MIN before sunset until
 * MARGE_MIN after sunrise.
 *
 * Shelly setting: "Run on startup" = OFF (the webhook starts the script; it
 * stops itself).
 *
 * No network, no JSON, no Date object: sunrise/sunset come from a compact
 * table (minutes after 00:00 UTC, 25 points over the tropical year).
 * The sample table below is city-level for Toulouse, France — not a street
 * address. For another site, run:  node tools/gen_table.js LAT LON
 */

// ---- CONFIG ----
let RELAIS = 0;               // relay id (1PM Mini: 0)
let ATTENTE_S = 20;           // seconds to wait before turning on
let DUREE_S = 15 * 60;        // on duration in seconds (15 min)
let MARGE_MIN = 30;           // minutes around sunset / sunrise
let SI_HEURE_INCONNUE = true; // unsynchronised clock: true = turn on, false = skip
let RESPECTER_MANUEL = true;  // true = leave the relay alone if already on by hand

// ---- SUN TABLE (minutes after 00:00 UTC, 25 points over one year) ----
// Point 0 = 21 Dec, then one point every 15.2 days; the last point repeats the first.
// Sample: Toulouse, France (city centre). Replace with tools/gen_table.js for your site.
let LEVER = [445, 448, 441, 426, 405, 380, 353, 326, 301, 279, 262, 254, 253, 260, 273, 289, 306, 323, 340, 358, 376, 396, 416, 433, 445];
let COUCHER = [981, 992, 1010, 1031, 1051, 1071, 1089, 1108, 1126, 1144, 1160, 1173, 1179, 1178, 1168, 1150, 1127, 1101, 1073, 1046, 1020, 999, 984, 978, 981];

// True during the night window (margin included). All math is UTC: no timezone, no DST.
function nuit() {
  let sys = Shelly.getComponentStatus("sys");
  let t = sys ? sys.unixtime : null;                      // seconds since 1970 (UTC), null if unsynced
  if (typeof t !== "number" || t < 1700000000) return SI_HEURE_INCONNUE;
  let jours = t / 86400;
  let p = jours - 18617 - Math.floor((jours - 18617) / 365.2422) * 365.2422; // days into the tropical year
  let x = p * 24 / 365.2422;                              // position in the table (0 to 24)
  let i = Math.floor(x);
  let f = x - i;
  if (i > 23) { i = 23; f = 1; }                          // rounding guard
  let lever = LEVER[i] + (LEVER[i + 1] - LEVER[i]) * f;   // today's sunrise, minutes UTC
  let coucher = COUCHER[i] + (COUCHER[i + 1] - COUCHER[i]) * f;
  let m = (t - Math.floor(jours) * 86400) / 60;           // minutes since 00:00 UTC
  return m >= coucher - MARGE_MIN || m <= lever + MARGE_MIN;
}

// The script stops itself so the next Script.Start starts from a clean state.
function fin() {
  Shelly.call("Script.Stop", { id: Shelly.getCurrentScriptId() });
}

// After the wait: on for DUREE_S. toggle_after turns the relay off even if the script is stopped.
function allumer() {
  if (RESPECTER_MANUEL) {
    let sw = Shelly.getComponentStatus("switch", RELAIS);
    if (sw && sw.output && !sw.timer_type) { fin(); return; } // already on by hand, no timer
  }
  Shelly.call("Switch.Set", { id: RELAIS, on: true, toggle_after: DUREE_S }, fin);
}

if (nuit()) {
  Timer.set(ATTENTE_S * 1000, false, allumer);
} else {
  fin();
}
