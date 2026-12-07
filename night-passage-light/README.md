# Night passage light

![Shelly](https://img.shields.io/badge/Shelly-1PM%20Mini%20Gen4-4A90D9)
![Language](https://img.shields.io/badge/Shelly%20Script-mJS-yellow)
![Trigger](https://img.shields.io/badge/trigger-UniFi%20Protect%20webhook-lightblue)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

A short Shelly script for a **Shelly 1PM Mini Gen4** (also usable on other Gen3/Gen4 devices with `Switch` + `Script`).

When a UniFi Protect camera webhook starts the script, it waits a few seconds, then turns the relay on for a limited time — **only at night**. The off command is left to the Shelly itself (`toggle_after`), so a reboot or a script stop cannot leave the light on forever. If the light is already on by hand, the script leaves it alone.

This is the version written for a night passage light on a 1PM Mini Gen4 at a second home in Toulouse, started by a UniFi Protect webhook. It started from my draft; it was then reviewed and hardened with Grok Bots (offline sun table, `toggle_after`, manual-on guard). An earlier draft called an online sunrise API and mis-handled the second half of the night — do not use that approach.

## At a glance

```text
 camera event ──► webhook ──► Script.Start
                                  │
                      night? (sunset-30 min .. sunrise+30 min)
                       │ no                     │ yes
                       ▼                        ▼
                  script stops          wait ATTENTE_S (20 s)
                                                │
                                   already on by hand? ── yes ──► leave it
                                                │ no
                                   Switch.Set on, toggle_after DUREE_S
                                                │
                                   Shelly turns the relay off by itself
```

## Behaviour

1. UniFi Protect calls `Script.Start`.
2. The script decides whether it is night: from `MARGE_MIN` minutes before sunset until `MARGE_MIN` minutes after sunrise.
3. If it is day, the script stops immediately.
4. If it is night, it waits `ATTENTE_S` seconds, then turns relay `RELAIS` on for `DUREE_S` seconds.
5. The script stops itself. The next webhook starts a clean run.

Defaults: 20 s wait, 15 min on, 30 min solar margin.

Sunrise and sunset are **not** fetched from the network. They come from a 25-point table in UTC, interpolated over the tropical year, and compared to the device clock (`sys.unixtime`). There is no `Date` object and no HTTPS call. If the clock is not synchronised yet, `SI_HEURE_INCONNUE` chooses whether to turn the light on (default: yes — a short false on is better than a missed night passage).

The sample table in the script is **city-level for Toulouse, France**, not a street address. For another site, regenerate it (see below).

## Config

At the top of [`script.js`](script.js):

| Name | Default | Meaning |
| --- | --- | --- |
| `RELAIS` | `0` | Relay id (1PM Mini: 0) |
| `ATTENTE_S` | `20` | Seconds to wait after the webhook |
| `DUREE_S` | `15 * 60` | On time in seconds |
| `MARGE_MIN` | `30` | Minutes before sunset / after sunrise |
| `SI_HEURE_INCONNUE` | `true` | If the clock is unsynced: turn on (`true`) or skip (`false`) |
| `RESPECTER_MANUEL` | `true` | Do not touch the relay if it is already on with no timer |
| `LEVER` / `COUCHER` | sample table | Sunrise / sunset, minutes after 00:00 UTC, 25 points |

[`script_compact.js`](script_compact.js) is the same logic, minified for the Shelly editor (memory is tight on these devices).

## Install

1. In the Shelly web UI, create a script (give it any name). **Disable “Run on startup”** — the webhook must be the only start.
2. Paste `script.js` or `script_compact.js`, save, note the script **id**.
3. In UniFi Protect, add a webhook on the camera event you care about. The action should be a GET (or the equivalent RPC) to:

   `http://<SHELLY_IP>/rpc/Script.Start?id=<SCRIPT_ID>`

   Replace both placeholders. Do not publish the real URL.
4. Optional test: start the script from the Shelly editor at night; the relay should close after `ATTENTE_S` seconds and reopen after `DUREE_S`. By day, the script should stop without touching the relay.

## Another location

The table is computed with a NOAA-based sunrise/sunset routine (refraction −0.833°):

```bash
node tools/gen_table.js LATITUDE LONGITUDE
```

Paste the printed `LEVER` and `COUCHER` arrays into the script. `tools/sun.js` can print a single day in UTC for a sanity check:

```bash
node tools/sun.js LATITUDE LONGITUDE YYYY-MM-DD
```

These Node helpers are **not** installed on the Shelly.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Nothing happens at night | "Run on startup" is on and the script is already running, or the webhook URL has the wrong script id |
| Light comes on by day | The device clock is not synchronised and `SI_HEURE_INCONNUE` is `true` |
| Light stays on after a manual switch-on | Expected: with `RESPECTER_MANUEL` the script does not touch a relay that was turned on by hand |
| Wrong night window | The sun table is for another site: regenerate it with `tools/gen_table.js` |

## License

[MIT](../LICENSE), dmf-lab-0208.
