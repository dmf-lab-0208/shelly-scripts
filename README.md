# shelly-scripts

Shelly scripts I actually run (or ran) on my own devices. They are written in Shelly Script (mJS) for Gen3 / Gen4 devices.

Each folder has the script, a short README (what it does, the config block, and how to install it), and no device IPs, tokens or home coordinates.

| Script | Device | Role |
| --- | --- | --- |
| [night-passage-light](night-passage-light/) | Shelly 1PM Mini Gen4 | Night passage light, started by a UniFi Protect webhook, sun-based night window |
| [garden-irrigation](garden-irrigation/) | Shelly switch / 1PM (relay 0) | Weather-based garden watering (Open-Meteo ET0, rain, temperature) |

These scripts are part of a broader home-automation setup described in [cpu-m-home-automation](https://github.com/dmf-lab-0208/cpu-m-home-automation). Lighting scenes, night mode and presence lighting at the main house are orchestrated from a Revolution Pi, talking to Shelly devices over the local network — that controller code is not in this repository.

## Before you install

1. Open the script and fill in the **CONFIG** block (relay id, durations, and — for irrigation — latitude, longitude and timezone).
2. Paste into the Shelly web UI (*Scripts*), save, and note the script id.
3. Point any webhook at `http://<SHELLY_IP>/rpc/Script.Start?id=<SCRIPT_ID>` (replace both placeholders). Do not commit real IPs or tokens.

## License

[MIT](LICENSE) — dmf-lab-0208. Use at your own risk; test on the bench before you leave a relay unattended.
