# shelly-scripts

![Shelly](https://img.shields.io/badge/Shelly-Gen3%20%2F%20Gen4-4A90D9)
![Language](https://img.shields.io/badge/Shelly%20Script-mJS-yellow)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

Shelly scripts I actually run (or ran) on my own devices, written in Shelly Script (mJS) for Gen3 / Gen4 devices. Each folder has the script, a README (what it does, the config block, how to install it), and no device IPs, tokens or home coordinates.

| Script | Device | Role |
| --- | --- | --- |
| [night-passage-light](night-passage-light/) | Shelly 1PM Mini Gen4 | Night passage light, started by a UniFi Protect webhook, offline sun-based night window |
| [garden-irrigation](garden-irrigation/) | Shelly switch / 1PM (relay 0) | Weather-based garden watering (Open-Meteo ET0, rain, temperature) |

```text
shelly-scripts/
├── README.md
├── LICENSE
├── garden-irrigation/
│   ├── README.md
│   └── script.js
└── night-passage-light/
    ├── README.md
    ├── script.js
    ├── script_compact.js      same logic, minified for the Shelly editor
    └── tools/                 Node helpers to regenerate the sun table (not installed on the Shelly)
```

These scripts are part of a broader setup described in [cpu-m-home-automation](https://github.com/dmf-lab-0208/cpu-m-home-automation). Lighting scenes, night mode and presence lighting at the main house are orchestrated from a Revolution Pi that talks to Shelly devices over the local network; that controller is not in this repository.

## Install in four steps

1. Open the script and fill in the **CONFIG** block (relay id, durations, and, for irrigation, latitude, longitude and timezone).
2. In the Shelly web UI, open *Scripts*, create a script, paste the code and save. Note the script id.
3. Set *Run on startup* as the script's README says: **on** for irrigation, **off** for the night passage light.
4. For the night passage light, point the webhook at `http://<SHELLY_IP>/rpc/Script.Start?id=<SCRIPT_ID>` (replace both placeholders). Do not commit real IPs or tokens.

## Conventions

- Comments and identifiers in the original scripts are partly French; the READMEs are in English.
- Scripts are written to fail safe: a relay is never left on only by the script (`toggle_after`), and the irrigation relay is turned off at boot.
- The scripts are drafted with me in the loop, then reviewed and hardened with Grok Bots before they run on a device.

## License

[MIT](LICENSE), dmf-lab-0208. Use at your own risk; test on the bench before you leave a relay unattended.
