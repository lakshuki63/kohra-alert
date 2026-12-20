<div align="center">

<img src="docs/img/banner.png" alt="Kohra Alert: IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave." width="100%">

### Know when to leave. Know how fast to go. Hear it before the fog does.

[![Live app](https://img.shields.io/badge/LIVE%20APP-kohra--alert.amplify.app-f48434?style=for-the-badge&labelColor=0f0f16)](https://kohra-alert.amplify.app/)
[![Demo video](https://img.shields.io/badge/DEMO%20VIDEO-YouTube-f48434?style=for-the-badge&labelColor=0f0f16&logo=youtube&logoColor=white)](https://youtu.be/BkPtSlm5ZFU)
[![Full description](https://img.shields.io/badge/FULL%20PROJECT-docs%2FPROJECT.md-f48434?style=for-the-badge&labelColor=0f0f16)](docs/PROJECT.md)

![AWS](https://img.shields.io/badge/Built%20on-AWS%20Sydney-f48434?style=flat-square&labelColor=0f0f16&logo=amazonaws&logoColor=white)
![XGBoost](https://img.shields.io/badge/ML-XGBoost%20%C3%974-f48434?style=flat-square&labelColor=0f0f16)
![Bedrock](https://img.shields.io/badge/Co--pilot-Amazon%20Bedrock-f48434?style=flat-square&labelColor=0f0f16)
![Languages](https://img.shields.io/badge/English%20%C2%B7%20%E0%A4%B9%E0%A4%BF%E0%A4%A8%E0%A5%8D%E0%A4%A6%E0%A5%80-voice%20%2B%20text-f48434?style=flat-square&labelColor=0f0f16)
![License](https://img.shields.io/badge/license-MIT-f48434?style=flat-square&labelColor=0f0f16)

*WeMakeDevs Winter Hacks 2026 · theme: helping people get through winter*

</div>

> **Demo video:** [https://youtu.be/BkPtSlm5ZFU](https://youtu.be/BkPtSlm5ZFU) · **Full project description:** [docs/PROJECT.md](docs/PROJECT.md) · **Writeup:** [docs/WRITEUP.md](docs/WRITEUP.md)

## The problem

Every winter, dense fog (*kohra*) covers North India's highways. Visibility drops below 50 m in minutes, and **fog and mist caused 34,262 road accidents in 2022** (MoRTH, via [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424)). IMD's [Fog Warning Portal](https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html) shows where fog is likely. A driver still has to work out: *if I leave at 5, where will I hit fog, how fast can I go, and is 9 better?*

*Ravi (an illustrative driver) takes a dairy van from Noida to Agra at 5 AM. Kohra Alert tells him "Dense fog likely: better leave at 09:00". If he must go at 5, his phone warns him in Hindi to slow to 25 km/h before km 138, offers a dhaba to wait at, and lets his family follow the trip.*

## What it does

| Before you leave | While you drive | If something goes wrong |
|---|---|---|
| Fog forecast for **every departure hour** along your **real road**, with the safest time starred | **Ride Mode** speaks warnings in Hindi or English 10, 5 and 2 km before fog, with a safe speed for your vehicle | **Safe Arrival**: a live trip link for family, a check-in alert, a 112 button |
| **Which road is safest?** Alternatives scored for fog | **Kohra Co-pilot** (Amazon Bedrock): "Till where is the fog?", "Nearest petrol pump?", "Can I stop here?" | **Email alerts**: AWS re-checks your route every hour |
| One plain answer, a pull-over plan, and a safe speed per stretch | Rider Guard (cold, smog, warm-up stops) and Hill Mode (black ice, rules only) | **Public track record**: every forecast checked against airport reports |

## Glimpses

<table>
<tr>
<td width="33%" align="center"><img src="docs/img/landing.png" alt="Landing page in the dark theme" width="100%"><br><sub><b>Landing</b></sub></td>
<td width="33%" align="center"><img src="docs/img/plan.png" alt="Trip answer: Dense fog likely, better leave at 15:00, with a pull-over plan" width="100%"><br><sub><b>One clear answer</b></sub></td>
<td width="33%" align="center"><img src="docs/img/ride.png" alt="Ride Mode: In fog now, under 50 m, consider stopping" width="100%"><br><sub><b>Ride Mode</b></sub></td>
</tr>
<tr>
<td align="center"><img src="docs/img/roads.png" alt="Which road is safest: three roads compared" width="100%"><br><sub><b>Safest road</b></sub></td>
<td align="center"><img src="docs/img/copilot.png" alt="Kohra Co-pilot answering a question" width="100%"><br><sub><b>Kohra Co-pilot</b></sub></td>
<td align="center"><img src="docs/img/plan-hi.png" alt="The same trip answer in Hindi" width="100%"><br><sub><b>पूरी तरह हिन्दी में</b></sub></td>
</tr>
</table>

<sub>More screens in the [full project description](docs/PROJECT.md#glimpses). Screens show the foggy-morning replay (the forecast for 17 Dec) so the fog is visible.</sub>

## How it works

Airports report real visibility every 30 minutes; highways don't. So we trained **four XGBoost models** (one per IMD fog level: under 50 m, 200 m, 500 m, 1 km) on **16 winters at 19 North Indian airports**, using **weather-only** inputs. That lets the model score any point on any road, every 10 km, at the hour you'd reach it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/img/arch-dark.svg">
  <img src="web/img/arch-light.svg" alt="Kohra Alert architecture: phone app on AWS Amplify, API Gateway, Lambda with the XGBoost fog model, Amazon Location, DynamoDB, Bedrock, Polly, EventBridge, SNS and CloudWatch; Open-Meteo, Groq, OpenStreetMap and METAR outside AWS; offline training of four XGBoost models" width="100%">
</picture>

**On AWS (Sydney, all in one SAM template):** Amplify · API Gateway · Lambda · DynamoDB · Amazon Location · Amazon Bedrock (Nova Lite) · Amazon Polly · EventBridge · SNS · CloudWatch.

## Results, honestly

Tested on winter 2025-26, which the model never saw. Dense fog = visibility under 200 m.

| | |
|---|---|
| **93 of every 100** dense-fog hours were warned | **27 of every 100** warnings had dense fog (we over-warn on purpose) |
| **8.6× better than guessing** (PR-AUC 0.42, chance 0.05) | **16 of 16 winters** beat chance in a leave-one-winter-out backtest |
| Catches far more fog than the forecaster's rule of thumb (93% vs 63%) | **Live is lower:** 41% caught, 26% right on day-ahead forecasts, published daily |

<img src="docs/img/results.png" alt="Results in plain numbers, from the app" width="100%">

Full numbers, all four fog levels and the method: [full project description](docs/PROJECT.md#results-measured-not-promised).

## Built, and not built

**Live:** forecast per departure hour on a real road · safe speed · Ride Mode with Hindi and English voice · Kohra Co-pilot on Amazon Bedrock (with Groq and fixed-rule fallbacks; "can I stop here" is always a fixed rule) · safest road · Safe Arrival · email alerts · daily track record · foggy-morning replay.
**Rule-based, not ML:** Hill Mode. **Not used:** SageMaker (script ready, model trained locally). **Not built:** live airport nowcast, offline mode.
Every row with how it was checked: [full table](docs/PROJECT.md#what-is-built-and-what-is-not).

## Run it

```bash
pip install -r requirements-dev.txt
python -m pytest -q
python scripts/dev_server.py   # http://localhost:8000
```

Deploy to AWS: [docs/DEPLOY.md](docs/DEPLOY.md). Train the model: [full description](docs/PROJECT.md#run-it).

## Limits

Guidance, not an official warning: always follow IMD. Forecast points are about every 10 km, so a small fog patch can be missed, and fog over a river or a low stretch can be denser than any airport sees. More: [limitations](docs/PROJECT.md#limitations-read-before-trusting-it).

## Credits

Weather: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) and ERA5 · Visibility: [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) METAR archive · Map: [Leaflet](https://leafletjs.com/), © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors · Roads and places: Amazon Location Service · Voice: Amazon Polly · Co-pilot: Amazon Nova Lite on Bedrock, fallback Qwen on Groq · Fog levels: IMD.

**AI tools used:** Claude Code (Anthropic) helped with research, code and docs. Design decisions, data choices, training runs and the deployment were reviewed and run by the team. Code licence: MIT.
