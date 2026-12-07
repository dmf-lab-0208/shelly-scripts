// NOAA sunrise/sunset algorithm (refraction -0.833°). Used to build and check the table.
// Not installed on the Shelly. Usage: node tools/sun.js LATITUDE LONGITUDE YYYY-MM-DD
const R = Math.PI / 180;
function jd(y, m, d) { if (m <= 2) { y--; m += 12; } const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4); return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5; }
function event(y, m, d, lat, lon, rise) { return eventJD(jd(y, m, d), 0, lat, lon, rise); }
function eventJD(jd0, frac, lat, lon, rise) {
  let min = rise ? 360 : 1080;
  for (let k = 0; k < 4; k++) {
    const T = (jd0 + frac + min / 1440 - 2451545) / 36525;
    const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
    const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const C = Math.sin(M * R) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * R) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * R) * 0.000289;
    const lam = L0 + C - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * T) * R);
    const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos((125.04 - 1934.136 * T) * R);
    const dec = Math.asin(Math.sin(eps * R) * Math.sin(lam * R));
    const y2 = Math.tan(eps * R / 2) ** 2;
    const eot = 4 / R * (y2 * Math.sin(2 * L0 * R) - 2 * e * Math.sin(M * R) + 4 * e * y2 * Math.sin(M * R) * Math.cos(2 * L0 * R) - 0.5 * y2 * y2 * Math.sin(4 * L0 * R) - 1.25 * e * e * Math.sin(2 * M * R));
    const ha = Math.acos((Math.cos(90.833 * R) / (Math.cos(lat * R) * Math.cos(dec)) - Math.tan(lat * R) * Math.tan(dec))) / R;
    min = 720 - 4 * lon - eot + (rise ? -4 * ha : 4 * ha);
  }
  return min;
}
module.exports = { event, eventJD };
if (require.main === module) {
  const lat = +process.argv[2], lon = +process.argv[3], iso = process.argv[4];
  if (!isFinite(lat) || !isFinite(lon) || !iso) {
    console.error("Usage: node tools/sun.js LATITUDE LONGITUDE YYYY-MM-DD");
    process.exit(1);
  }
  const [y, m, d] = iso.split("-").map(Number);
  const fmt = m => {
    const h = Math.floor(m / 60), mm = (m % 60);
    return String(h).padStart(2, "0") + ":" + mm.toFixed(1).padStart(4, "0");
  };
  console.log(iso, "sunrise", fmt(event(y, m, d, lat, lon, true)), "sunset", fmt(event(y, m, d, lat, lon, false)), "(UTC minutes as HH:MM)");
}
