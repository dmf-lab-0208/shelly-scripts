// Build the sunrise/sunset table (minutes UTC) for script.js.
// Usage: node tools/gen_table.js LATITUDE LONGITUDE
const { eventJD } = require("./sun.js");
if (process.argv.length < 4) {
  console.error("Usage: node tools/gen_table.js LATITUDE LONGITUDE");
  process.exit(1);
}
const LAT = +process.argv[2], LON = +process.argv[3];
if (!isFinite(LAT) || !isFinite(LON)) {
  console.error("LATITUDE and LONGITUDE must be numbers");
  process.exit(1);
}
const P = 365.2422, N = 24;
const D0 = Date.UTC(2020, 11, 21) / 86400000;      // reference day (days since 1970)
const lever = [], coucher = [];
for (let k = 0; k <= N; k++) {
  const x = D0 + k * P / N, j = Math.floor(x), fr = x - j, jd0 = 2440587.5 + j;
  const mix = rise => (1 - fr) * eventJD(jd0, 0, LAT, LON, rise) + fr * eventJD(jd0 + 1, 0, LAT, LON, rise);
  lever.push(Math.round(mix(true)));
  coucher.push(Math.round(mix(false)));
}
const out = { LAT, LON, D0, P, lever, coucher };
if (require.main === module) {
  console.log(JSON.stringify(out));
  console.log("\nPaste into script.js:");
  console.log("let LEVER = " + JSON.stringify(lever) + ";");
  console.log("let COUCHER = " + JSON.stringify(coucher) + ";");
}
module.exports = out;
