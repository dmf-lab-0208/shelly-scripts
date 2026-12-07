# Garden irrigation

![Shelly](https://img.shields.io/badge/Shelly-Gen3%20%2F%20Gen4-4A90D9)
![Language](https://img.shields.io/badge/Shelly%20Script-mJS-yellow)
![Version](https://img.shields.io/badge/version-5.1-blue)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

A Shelly script that waters a garden from a single relay, once a day, according to the weather.

Each morning it asks [Open-Meteo](https://open-meteo.com/) for FAO ET0, daily rain and maximum temperature, then computes a duration. Heavy rain or a very low need skips the day. Otherwise the valve opens in one or two cycles, with a pause in between so the soil can take the water. A heatwave slightly lengthens the run; a seasonal crop coefficient shortens it in autumn and winter.

The logic is a small state machine with a single 1 s timer, persistent KVS records, and a safe boot: the relay is turned off, and an interrupted cycle is not resumed blindly.

This is a real script from my devices (v5.1). Site coordinates, place names and KVS key names have been replaced by placeholders — **you must set them before use**.

## At a glance

```text
 boot ──► relay OFF ──► idle (1 s tick)
                           │  morning window, today not handled yet
                           ▼
                 fetch Open-Meteo (ET0, rain, Tmax, sunrise)
                           │
              ┌────────────┴────────────┐
        heavy rain / low need      compute minutes
              │                         │
            skip                wait sunrise + N h
                                        │
                      cycle 1 ─► infiltration pause ─► cycle 2 ─► off
```

## Behaviour

1. After boot, load the last context from KVS, turn the relay off, and start the 1 s tick.
2. In the morning window (`checkWindowStart`–`checkWindowEnd`), if today has not been handled yet, fetch the forecast.
3. Compute `totalMin` from ET0, rain, Tmax, seasonal Kc and an efficiency factor, clamped between `minMinutes` and `maxMinutes`.
4. Wait until `hoursAfterSunrise` after the sunrise time returned by Open-Meteo.
5. Pre-delay, cycle 1, infiltration pause, optional cycle 2, then off. Status is written to KVS (`idle`, `wait`, `running`, `pause`, `executed`, `skip`, `error_meteo`, …).
6. A KVS `force` key can request a run for a given date (see the script footer).

The script is meant to **run on startup** (unlike the night-passage script).

## Config

At the top of [`script.js`](script.js) — set these first:

| Name | Default in this copy | Meaning |
| --- | --- | --- |
| `gardenLat` / `gardenLon` | `0.0` / `0.0` | **Required.** Garden coordinates (the placeholders are not a real site) |
| `timezone` | `"Europe/Paris"` | IANA timezone for the Open-Meteo daily values and sunrise |
| `location` | `"garden"` | Label stored in KVS only |
| `relayId` | `0` | Relay to open |
| `activeMonths` | March–October | Months when watering is allowed |
| `hoursAfterSunrise` | `2` | Delay after sunrise before the valve opens |
| `baseMinutes` | `20` | Reference duration at ET0 = `et0Reference` |
| `minMinutes` / `maxMinutes` | `6` / `36` | Clamp |
| `rainHeavySkipMm` | `8` | Skip the day above this rain (mm) |
| `cycle2Percent` | `55` | Size of the second cycle vs the first |
| `infiltrationPauseMinutes` | `40` | Pause between cycles |
| `seasonalKc` | summer 1.10 … winter 0.40 | Crop coefficient by season |
| `et0Reference` | `4.0` | ET0 (mm) that yields `baseMinutes` |
| `rainThresholdMm` / `rainReductionFactor` | `4.0` / `0.45` | Soft reduction when it has rained |
| `tempHotThreshold` / `hotBoostFactor` | `30` / `1.09` | Heatwave boost |
| `efficiency` | `0.88` | System factor |
| `kvsCtx` … `kvsStatus` | `garden_*` | KVS key names (change if several scripts share a device) |

Tune the agronomic numbers for your soil and plants. The values above are the ones from the original script, with only the site identity removed.

## Install

1. Set `gardenLat`, `gardenLon` and `timezone` in the CONFIG block. Leave `0.0` / `0.0` and the script will query a meaningless location.
2. In the Shelly web UI, create a script, paste `script.js`, **enable “Run on startup”**, save.
3. Reboot or start the script. Watch the log: after a few seconds you should see the boot state, then a fetch in the morning window.
4. Open-Meteo is called over HTTPS; the Shelly needs internet access. No API key is used.
5. Keep the KVS keys unique if another script already uses the same device.

There is no webhook and no token in this script.

## Check it works

- Right after start, the log shows the boot state and the relay is **off**.
- Inside the morning window the log shows a fetch, then a computed duration (`totalMin`) or a `skip`.
- Write the `garden_force` KVS key with the value `{"date":"YYYY-MM-DD"}` (today's date) to request a run on demand, for a bench test with the valve disconnected. The script clears the key once it has used it.
- `error_meteo` in the KVS status means the forecast could not be fetched. The script retries and, if it still fails, does not water.

## License

[MIT](../LICENSE), dmf-lab-0208. Test with the valve disconnected before leaving it unattended.
