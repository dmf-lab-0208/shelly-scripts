// =====================================================
// Garden irrigation v5.1 (Shelly)
// FSM + UN SEUL timer récurrent (1 s)
// Lever de soleil : Open-Meteo uniquement (pas de calcul local)
// KVS : libellés complets (status: "running", "pause", etc.)
// Limite Shelly : 255 octets/valeur KVS → historique max 3 entrées
// hotBoost conserve
// =====================================================

let CONFIG = {
  gardenLat: 0.0,              // SET ME: garden latitude
  gardenLon: 0.0,              // SET ME: garden longitude
  timezone: "Europe/Paris",    // SET ME: IANA timezone for Open-Meteo
  location: "garden",          // label stored in KVS status only
  relayId: 0,
  activeMonths: [3, 4, 5, 6, 7, 8, 9, 10],
  hoursAfterSunrise: 2,
  baseMinutes: 20,
  maxMinutes: 36,
  minMinutes: 6,
  rainHeavySkipMm: 8,
  minWateringMinutes: 6,
  cycle2Percent: 55,
  infiltrationPauseMinutes: 40,
  seasonalKc: { summer: 1.10, spring: 0.90, autumn: 0.75, winter: 0.40 },
  et0Reference: 4.0,
  rainThresholdMm: 4.0,
  rainReductionFactor: 0.45,
  tempHotThreshold: 30,
  hotBoostFactor: 1.09,
  efficiency: 0.88,
  tickMs: 1000,
  checkWindowStart: 4,
  checkWindowEnd: 10,
  preRelayMs: 1200,
  httpRetries: 2,
  httpRetryMs: 7000,
  httpTimeout: 20,
  maxHistory: 3,
  scriptVersion: "v5.1",
  kvsCtx: "garden_ctx",
  kvsDay: "garden_day",
  kvsHist: "garden_hist",
  kvsForce: "garden_force",
  kvsStatus: "garden_status"
};

// États FSM en texte (RAM uniquement — KVS reçoit les mêmes libellés)
let STATE = {
  IDLE: "idle",
  FETCH: "fetch",
  RETRY: "retry",
  WAIT: "wait",
  PRE: "pre",
  CYCLE1_ON: "cycle1_on",
  PAUSE: "pause",
  CYCLE2_ON: "cycle2_on",
  DONE: "done",
  SKIP: "skip",
  ERROR: "error_meteo"
};

let CTX = {
  date: "",
  state: STATE.IDLE,
  deadline: 0,
  cycle1Min: 0,
  cycle2Min: 0,
  et0: 0,
  rain: 0,
  tmax: 0,
  factor: 0,
  totalMin: 0,
  httpTry: 0,
  sunrise: ""
};

let tickTimerId = 0;
let fetchInFlight = false;

// === UTILITAIRES ===

function pad2(n) {
  n = String(n);
  return n.length < 2 ? "0" + n : n;
}

function getTodayStr() {
  let d = new Date();
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

function isActiveMonth() {
  let m = new Date().getMonth() + 1;
  let i;
  for (i = 0; i < CONFIG.activeMonths.length; i++) {
    if (CONFIG.activeMonths[i] === m) return true;
  }
  return false;
}

function inCheckWindow() {
  let h = new Date().getHours();
  return h >= CONFIG.checkWindowStart && h < CONFIG.checkWindowEnd;
}

function isIrrigatingNow() {
  return CTX.state === STATE.PRE ||
         CTX.state === STATE.CYCLE1_ON ||
         CTX.state === STATE.PAUSE ||
         CTX.state === STATE.CYCLE2_ON;
}

function extObj(dst, src) {
  if (!src) return dst;
  for (let k in src) {
    if (src.hasOwnProperty(k)) dst[k] = src[k];
  }
  return dst;
}

function turnOnRelay() {
  Shelly.call("Switch.Set", { id: CONFIG.relayId, on: true });
}

function turnOffRelay() {
  Shelly.call("Switch.Set", { id: CONFIG.relayId, on: false });
}

// === LEVER DE SOLEIL (Open-Meteo uniquement) ===

function parseSunriseHour(sunriseStr) {
  if (typeof sunriseStr !== "string") return null;
  let tIdx = sunriseStr.indexOf("T");
  if (tIdx < 0) return null;
  let timePart = sunriseStr.substring(tIdx + 1, tIdx + 6);
  let hm = timePart.split(":");
  if (hm.length < 2) return null;
  let h = parseInt(hm[0], 10);
  let m = parseInt(hm[1], 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h + (m / 60);
}

function targetMsFromHour(targetHour) {
  let now = new Date();
  let target = new Date(now.getFullYear(), now.getMonth(), now.getDate(),
                        Math.floor(targetHour), Math.round((targetHour % 1) * 60));
  let ms = target.getTime();
  if (ms < Date.now()) return Date.now();
  return ms;
}

// === SAISON / MÉTÉO ===

function getSeasonalKc() {
  let m = new Date().getMonth() + 1;
  if (m >= 6 && m <= 8) return CONFIG.seasonalKc.summer;
  if (m >= 4 && m <= 5) return CONFIG.seasonalKc.spring;
  if (m >= 9 && m <= 10) return CONFIG.seasonalKc.autumn;
  return CONFIG.seasonalKc.winter;
}

function buildOpenMeteoUrl() {
  return "https://api.open-meteo.com/v1/forecast?latitude=" + CONFIG.gardenLat +
         "&longitude=" + CONFIG.gardenLon +
         "&daily=et0_fao_evapotranspiration,precipitation_sum,temperature_2m_max,sunrise" +
         "&timezone=" + CONFIG.timezone + "&forecast_days=2";
}

function computeIrrigationParams(et0, rain, tmax) {
  let kc = getSeasonalKc();
  let factor = (et0 / CONFIG.et0Reference) * kc;

  if (rain > CONFIG.rainThresholdMm) factor *= CONFIG.rainReductionFactor;
  if (tmax > CONFIG.tempHotThreshold) factor *= CONFIG.hotBoostFactor;
  factor *= CONFIG.efficiency;

  let tentative = Math.round(CONFIG.baseMinutes * factor);

  if (rain >= CONFIG.rainHeavySkipMm) {
    return {
      skip: true, skipType: "rain",
      skipReason: "Pluie abondante (" + rain + " mm)",
      et0: et0, rain: rain, tmax: tmax
    };
  }
  if (tentative < CONFIG.minWateringMinutes) {
    return {
      skip: true, skipType: "low_need",
      skipReason: "Besoin faible",
      et0: et0, rain: rain, tmax: tmax
    };
  }

  let total = Math.max(CONFIG.minMinutes, Math.min(tentative, CONFIG.maxMinutes));
  let c1 = Math.round(total * 100 / (100 + CONFIG.cycle2Percent));
  let c2 = total - c1;
  if (c2 < 4) c2 = 0;

  return {
    skip: false,
    cycle1Min: c1, cycle2Min: c2, totalMin: total,
    factor: Math.round(factor * 100) / 100,
    kc: kc, et0: et0, rain: rain, tmax: tmax
  };
}

// === KVS (libellés complets, < 255 octets) ===

function persistCtx() {
  let blob = JSON.stringify({
    date: CTX.date,
    state: CTX.state,
    deadline: CTX.deadline,
    cycle1Min: CTX.cycle1Min,
    cycle2Min: CTX.cycle2Min,
    et0: CTX.et0,
    rain: CTX.rain,
    tmax: CTX.tmax,
    factor: CTX.factor,
    totalMin: CTX.totalMin,
    sunrise: CTX.sunrise
  });
  Shelly.call("KVS.Set", { key: CONFIG.kvsCtx, value: blob });
}

function writeDayRecord(status, extra) {
  let rec = {
    date: getTodayStr(),
    status: status,
    location: CONFIG.location,
    version: CONFIG.scriptVersion
  };
  extObj(rec, extra);
  let blob = JSON.stringify(rec);
  if (blob.length > 250) {
    print(">>> [v5.1] WARN day KVS trop long (" + blob.length + "o)");
  }
  Shelly.call("KVS.Set", { key: CONFIG.kvsDay, value: blob });
}

function appendHistory(status, totalMin, et0, rain, tmax) {
  Shelly.call("KVS.Get", { key: CONFIG.kvsHist }, function(res) {
    let arr = [];
    if (res && res.value) {
      try {
        arr = JSON.parse(res.value);
        if (!Array.isArray(arr)) arr = [];
      } catch (e) { arr = []; }
    }
    arr.push({
      date: getTodayStr(),
      status: status,
      totalMin: totalMin || 0,
      et0: et0 || 0,
      rain: rain || 0,
      tmax: tmax || 0
    });
    while (arr.length > CONFIG.maxHistory) arr.shift();
    let blob = JSON.stringify(arr);
    if (blob.length > 250) {
      while (arr.length > 1 && blob.length > 250) {
        arr.shift();
        blob = JSON.stringify(arr);
      }
    }
    Shelly.call("KVS.Set", { key: CONFIG.kvsHist, value: blob });
  });
}

function updateLiveStatus(extra) {
  let live = {
    version: CONFIG.scriptVersion,
    state: CTX.state,
    irrigating: isIrrigatingNow(),
    date: getTodayStr()
  };
  extObj(live, extra);
  Shelly.call("KVS.Set", { key: CONFIG.kvsStatus, value: JSON.stringify(live) });
}

function resetCtxToIdle() {
  CTX.date = getTodayStr();
  CTX.state = STATE.IDLE;
  CTX.deadline = 0;
  CTX.cycle1Min = 0;
  CTX.cycle2Min = 0;
  CTX.et0 = 0;
  CTX.rain = 0;
  CTX.tmax = 0;
  CTX.factor = 0;
  CTX.totalMin = 0;
  CTX.httpTry = 0;
  CTX.sunrise = "";
  fetchInFlight = false;
  persistCtx();
}

// === TRANSITIONS FSM ===

function enterSkip(p) {
  let statusName = (p.skipType === "rain") ? "skipped_rain" : "skipped_low_need";
  CTX.state = STATE.SKIP;
  CTX.date = getTodayStr();
  CTX.et0 = p.et0;
  CTX.rain = p.rain;
  CTX.tmax = p.tmax || 0;
  CTX.deadline = 0;
  fetchInFlight = false;
  persistCtx();
  writeDayRecord(statusName, {
    et0: p.et0, rain: p.rain, tmax: p.tmax, reason: p.skipReason
  });
  appendHistory(statusName, 0, p.et0, p.rain, p.tmax);
  updateLiveStatus({ status: statusName });
  print(">>> [v5.1] SKIP: " + p.skipReason);
}

function enterWait(deadlineMs, p, sunriseStr) {
  CTX.state = STATE.WAIT;
  CTX.date = getTodayStr();
  CTX.deadline = deadlineMs;
  CTX.cycle1Min = p.cycle1Min;
  CTX.cycle2Min = p.cycle2Min;
  CTX.totalMin = p.totalMin;
  CTX.factor = p.factor;
  CTX.et0 = p.et0;
  CTX.rain = p.rain;
  CTX.tmax = p.tmax;
  CTX.sunrise = sunriseStr || "";
  fetchInFlight = false;
  persistCtx();
  writeDayRecord("scheduled", {
    et0: p.et0, rain: p.rain, tmax: p.tmax,
    cycle1Min: p.cycle1Min, cycle2Min: p.cycle2Min,
    totalMin: p.totalMin, deadline: deadlineMs, sunrise: CTX.sunrise
  });
  appendHistory("scheduled", p.totalMin, p.et0, p.rain, p.tmax);
  updateLiveStatus({ status: "scheduled", deadline: deadlineMs });
  print(">>> [v5.1] scheduled dans " + Math.round((deadlineMs - Date.now()) / 60000) + " min");
}

function enterPre() {
  turnOffRelay();
  CTX.state = STATE.PRE;
  CTX.deadline = Date.now() + CONFIG.preRelayMs;
  persistCtx();
  writeDayRecord("running", {
    et0: CTX.et0, rain: CTX.rain, tmax: CTX.tmax,
    cycle1Min: CTX.cycle1Min, cycle2Min: CTX.cycle2Min,
    totalMin: CTX.totalMin, phase: "pre"
  });
  updateLiveStatus({ status: "running", phase: "pre" });
  print(">>> [v5.1] running phase=pre");
}

function enterCycle1On() {
  turnOnRelay();
  CTX.state = STATE.CYCLE1_ON;
  CTX.deadline = Date.now() + CTX.cycle1Min * 60000;
  persistCtx();
  writeDayRecord("running", {
    cycle1Min: CTX.cycle1Min, totalMin: CTX.totalMin, phase: "cycle1_on"
  });
  updateLiveStatus({ status: "running", phase: "cycle1_on" });
  print(">>> [v5.1] running phase=cycle1_on " + CTX.cycle1Min + " min");
}

function enterPause() {
  turnOffRelay();
  CTX.state = STATE.PAUSE;
  CTX.deadline = Date.now() + CONFIG.infiltrationPauseMinutes * 60000;
  persistCtx();
  writeDayRecord("running", { phase: "pause", cycle2Min: CTX.cycle2Min });
  updateLiveStatus({ status: "running", phase: "pause" });
  print(">>> [v5.1] running phase=pause " + CONFIG.infiltrationPauseMinutes + " min");
}

function enterCycle2On() {
  turnOnRelay();
  CTX.state = STATE.CYCLE2_ON;
  CTX.deadline = Date.now() + CTX.cycle2Min * 60000;
  persistCtx();
  writeDayRecord("running", { phase: "cycle2_on", cycle2Min: CTX.cycle2Min });
  updateLiveStatus({ status: "running", phase: "cycle2_on" });
  print(">>> [v5.1] running phase=cycle2_on " + CTX.cycle2Min + " min");
}

function enterDone() {
  turnOffRelay();
  CTX.state = STATE.DONE;
  CTX.deadline = 0;
  fetchInFlight = false;
  persistCtx();
  writeDayRecord("executed", {
    et0: CTX.et0, rain: CTX.rain, tmax: CTX.tmax,
    cycle1Min: CTX.cycle1Min, cycle2Min: CTX.cycle2Min,
    totalMin: CTX.totalMin, factor: CTX.factor
  });
  appendHistory("executed", CTX.totalMin, CTX.et0, CTX.rain, CTX.tmax);
  updateLiveStatus({ status: "executed", totalMin: CTX.totalMin });
  print(">>> [v5.1] executed totalMin=" + CTX.totalMin);
}

function enterInterrupted() {
  turnOffRelay();
  CTX.state = STATE.DONE;
  CTX.deadline = 0;
  fetchInFlight = false;
  persistCtx();
  writeDayRecord("interrupted", { et0: CTX.et0, rain: CTX.rain });
  appendHistory("interrupted", CTX.totalMin, CTX.et0, CTX.rain, CTX.tmax);
  updateLiveStatus({ status: "interrupted" });
  print(">>> [v5.1] interrupted (boot securite)");
}

function enterMeteoError(reason) {
  fetchInFlight = false;
  CTX.state = STATE.ERROR;
  CTX.deadline = 0;
  persistCtx();
  writeDayRecord("error_meteo", { reason: reason, httpTry: CTX.httpTry });
  appendHistory("error_meteo", 0, 0, 0, 0);
  updateLiveStatus({ status: "error_meteo", reason: reason });
  print(">>> [v5.1] error_meteo: " + reason);
}

// === HTTP MÉTÉO ===

function startFetch() {
  if (fetchInFlight) return;
  if (!isActiveMonth()) {
    print(">>> [v5.1] skipped_offseason");
    CTX.state = STATE.SKIP;
    writeDayRecord("skipped_offseason", {});
    appendHistory("skipped_offseason", 0, 0, 0, 0);
    persistCtx();
    return;
  }
  fetchInFlight = true;
  CTX.state = STATE.FETCH;
  CTX.httpTry = 0;
  persistCtx();
  updateLiveStatus({ status: "fetch" });
  fetchMeteoAttempt(1);
}

function scheduleHttpRetry(reason) {
  if (CTX.httpTry >= CONFIG.httpRetries) {
    enterMeteoError(reason);
    return;
  }
  CTX.state = STATE.RETRY;
  CTX.deadline = Date.now() + CONFIG.httpRetryMs;
  persistCtx();
  print(">>> [v5.1] retry dans " + Math.round(CONFIG.httpRetryMs / 1000) + "s (" + reason + ")");
}

function fetchMeteoAttempt(attempt) {
  CTX.httpTry = attempt;
  Shelly.call("HTTP.GET", { url: buildOpenMeteoUrl(), timeout: CONFIG.httpTimeout }, onMeteoHttp);
}

function onMeteoHttp(res) {
  if (!res || res.code !== 200 || !res.body) {
    scheduleHttpRetry("http_fail");
    return;
  }

  let d;
  try {
    d = JSON.parse(res.body);
  } catch (e) {
    scheduleHttpRetry("json_fail");
    return;
  }

  let et0 = 3.8;
  let rain = 0;
  let tmax = 18;
  if (d.daily) {
    if (d.daily.et0_fao_evapotranspiration && d.daily.et0_fao_evapotranspiration.length > 0) {
      et0 = d.daily.et0_fao_evapotranspiration[0];
    }
    if (d.daily.precipitation_sum && d.daily.precipitation_sum.length > 0) {
      rain = d.daily.precipitation_sum[0];
    }
    if (d.daily.temperature_2m_max && d.daily.temperature_2m_max.length > 0) {
      tmax = d.daily.temperature_2m_max[0];
    }
  }

  let sunriseStr = (d.daily && d.daily.sunrise && d.daily.sunrise.length > 0)
                   ? d.daily.sunrise[0] : null;
  let sunriseH = parseSunriseHour(sunriseStr);
  if (sunriseH === null) {
    scheduleHttpRetry("no_sunrise");
    return;
  }

  let p = computeIrrigationParams(et0, rain, tmax);
  if (p.skip) {
    enterSkip(p);
    return;
  }

  let targetH = sunriseH + CONFIG.hoursAfterSunrise;
  let deadlineMs = targetMsFromHour(targetH);

  if (deadlineMs > Date.now()) {
    enterWait(deadlineMs, p, sunriseStr);
  } else {
    CTX.cycle1Min = p.cycle1Min;
    CTX.cycle2Min = p.cycle2Min;
    CTX.totalMin = p.totalMin;
    CTX.factor = p.factor;
    CTX.et0 = p.et0;
    CTX.rain = p.rain;
    CTX.tmax = p.tmax;
    CTX.date = getTodayStr();
    CTX.sunrise = sunriseStr;
    fetchInFlight = false;
    print(">>> [v5.1] catch-up immediat");
    enterPre();
  }
}

// === TICK FSM ===

function fsmTick() {
  let now = Date.now();
  let today = getTodayStr();

  if (CTX.date !== today && CTX.state !== STATE.IDLE && CTX.state !== STATE.FETCH) {
    if (isIrrigatingNow()) turnOffRelay();
    resetCtxToIdle();
  }

  if (CTX.state === STATE.RETRY && now >= CTX.deadline) {
    fetchMeteoAttempt(CTX.httpTry + 1);
  } else if (CTX.state === STATE.WAIT && now >= CTX.deadline) {
    enterPre();
  } else if (CTX.state === STATE.PRE && now >= CTX.deadline) {
    enterCycle1On();
  } else if (CTX.state === STATE.CYCLE1_ON && now >= CTX.deadline) {
    if (CTX.cycle2Min > 0) enterPause();
    else enterDone();
  } else if (CTX.state === STATE.PAUSE && now >= CTX.deadline) {
    enterCycle2On();
  } else if (CTX.state === STATE.CYCLE2_ON && now >= CTX.deadline) {
    enterDone();
  }

  if (CTX.state === STATE.IDLE && inCheckWindow()) {
    maybeStartDaily();
  }

  if (CTX.state === STATE.ERROR && inCheckWindow()) {
    CTX.state = STATE.IDLE;
    persistCtx();
    maybeStartDaily();
  }
}

function maybeStartDaily() {
  if (fetchInFlight || isIrrigatingNow()) return;
  Shelly.call("KVS.Get", { key: CONFIG.kvsForce }, onForceCheck);
}

function onForceCheck(forceRes) {
  let today = getTodayStr();
  let forced = false;

  if (forceRes && forceRes.value) {
    try {
      let f = JSON.parse(forceRes.value);
      if (f && (f.date === today || f === true)) forced = true;
    } catch (e) {}
  }

  if (forced) {
    Shelly.call("KVS.Set", { key: CONFIG.kvsForce, value: JSON.stringify({ cleared: today }) });
    print(">>> [v5.1] force active");
    startFetch();
    return;
  }

  Shelly.call("KVS.Get", { key: CONFIG.kvsDay }, onDayCheck);
}

function onDayCheck(dayRes) {
  let today = getTodayStr();
  if (dayRes && dayRes.value) {
    try {
      let rec = JSON.parse(dayRes.value);
      if (rec.date === today) {
        let terminal = ["executed", "scheduled", "skipped_rain", "skipped_low_need",
                        "skipped_offseason", "interrupted", "error_meteo", "running"];
        let i;
        for (i = 0; i < terminal.length; i++) {
          if (rec.status === terminal[i]) return;
        }
      }
    } catch (e) {}
  }
  startFetch();
}

// === BOOT ===

function loadCtxFromKvs(cb) {
  Shelly.call("KVS.Get", { key: CONFIG.kvsCtx }, function(res) {
    if (res && res.value) {
      try {
        let c = JSON.parse(res.value);
        if (c && c.date) {
          CTX.date = c.date;
          CTX.state = c.state || STATE.IDLE;
          CTX.deadline = c.deadline || 0;
          CTX.cycle1Min = c.cycle1Min || 0;
          CTX.cycle2Min = c.cycle2Min || 0;
          CTX.et0 = c.et0 || 0;
          CTX.rain = c.rain || 0;
          CTX.tmax = c.tmax || 0;
          CTX.factor = c.factor || 0;
          CTX.totalMin = c.totalMin || 0;
          CTX.sunrise = c.sunrise || "";
        }
      } catch (e) {}
    }
    cb();
  });
}

function restoreFromDayRecord(cb) {
  let today = getTodayStr();
  if (CTX.state === STATE.WAIT && CTX.deadline > Date.now()) {
    cb();
    return;
  }
  Shelly.call("KVS.Get", { key: CONFIG.kvsDay }, function(res) {
    if (res && res.value) {
      try {
        let rec = JSON.parse(res.value);
        if (rec.date === today && rec.status === "scheduled" &&
            rec.deadline && rec.deadline > Date.now() && CTX.state === STATE.IDLE) {
          CTX.date = today;
          CTX.state = STATE.WAIT;
          CTX.deadline = rec.deadline;
          CTX.cycle1Min = rec.cycle1Min || 0;
          CTX.cycle2Min = rec.cycle2Min || 0;
          CTX.totalMin = rec.totalMin || 0;
          CTX.et0 = rec.et0 || 0;
          CTX.rain = rec.rain || 0;
          CTX.tmax = rec.tmax || 0;
          CTX.sunrise = rec.sunrise || "";
          persistCtx();
          print(">>> [v5.1] reprise wait depuis day");
        }
      } catch (e) {}
    }
    cb();
  });
}

function reconcileBoot() {
  turnOffRelay();
  let today = getTodayStr();

  if (CTX.date === today) {
    if (CTX.state === STATE.FETCH || CTX.state === STATE.RETRY) {
      CTX.state = STATE.IDLE;
      fetchInFlight = false;
      persistCtx();
    } else if (isIrrigatingNow()) {
      enterInterrupted();
      return;
    }
  } else {
    resetCtxToIdle();
  }

  restoreFromDayRecord(function() {
    updateLiveStatus({ boot: true });
    print(">>> [v5.1] boot state=" + CTX.state);
  });
}

function bootInit() {
  loadCtxFromKvs(function() {
    reconcileBoot();
    if (tickTimerId) Timer.clear(tickTimerId);
    tickTimerId = Timer.set(CONFIG.tickMs, true, fsmTick);
  });
}

function printFullStatus() {
  Shelly.call("KVS.Get", { key: CONFIG.kvsStatus }, function(r) {
    print(">>> STATUS: " + (r && r.value ? r.value : "{}"));
  });
  Shelly.call("KVS.Get", { key: CONFIG.kvsDay }, function(r) {
    print(">>> DAY: " + (r && r.value ? r.value : "none"));
  });
  Shelly.call("KVS.Get", { key: CONFIG.kvsCtx }, function(r) {
    print(">>> CTX: " + (r && r.value ? r.value : "{}"));
  });
}

// ================== DÉMARRAGE ==================
print("=== garden irrigation v5.1 | sunrise Open-Meteo | KVS ===");
Timer.set(3000, false, bootInit);

print(">>> KVS: " + CONFIG.kvsCtx + ", " + CONFIG.kvsDay + ", " + CONFIG.kvsHist + ", " + CONFIG.kvsForce);
print(">>> Force: KVS.Set key=" + CONFIG.kvsForce + " value={\"date\":\"YYYY-MM-DD\"}");
