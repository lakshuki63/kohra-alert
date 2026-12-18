# Kohra Alert ≋

**IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave.**

Built for **WeMakeDevs Winter Hacks 2026** (theme: helping people get through winter).

## The problem

Every winter, dense fog (*kohra*) covers the Indo-Gangetic plain. Visibility drops below 50 m within minutes, and vehicles pile up on the Yamuna Expressway, NH44 and NH48.

- **34,262 road accidents in 2022** were caused by fog and mist (MoRTH, via [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424)).
- IMD now publishes a [Fog Warning Portal](https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html) with national-highway layers. It shows where fog is likely, day by day.
- A driver still has to turn that into a decision: *if I leave at 6, will I hit dense fog, where, and is 10 better?* Kohra Alert answers that.

## What Kohra Alert does

1. **Pick your highway**: a preset (Yamuna Expressway, Delhi→Chandigarh, …) or draw your own on the map.
2. **See every departure hour for the next 18 hours.** Each one shows the worst dense-fog chance you'd drive into, accounting for *when* you reach each stretch of road.
3. **Get the safest slot**, e.g. *"Fog warning: 72% chance near km 48 if you leave at 06:00. Leaving at 11:00 drops it to 9%."*
4. **⌚ Driver readiness:** enter last night's sleep from your watch. Under 6 hours, Kohra Alert warns at a lower fog probability, because a tired driver in fog is the worst combination.
5. **Email alerts:** subscribe with your usual departure time. Every hour AWS re-checks your route and emails you if dense fog is coming.
6. **Public track record:** every evening the app saves the next day's forecast for 19 airports, then scores it against the visibility they actually report. Hits and misses are shown in the app.
7. **English and Hindi**, including the alert emails, on phone and desktop.

## The ML: learn at airports, predict anywhere

Airports report real visibility every 30 minutes (METAR). Highways don't. So:

| Step | What |
|---|---|
| **Labels** | Hourly minimum visibility from METAR at 19 North Indian airports, winters 2010-11 → 2025-26. Source: Iowa Environmental Mesonet archive. About 7 airports have dense records throughout; most of the others only from December 2023. |
| **Features** | 20 weather-only features from Open-Meteo for the same place and hour: humidity, dew-point depression, wind (3 h mean), night cooling since the 12 h max, 6 h radiation, pressure tendency, time of day and season. |
| **Why weather-only** | Open-Meteo's *forecast* API gives the same variables **for any lat/lon**. A model trained at airports therefore scores any point on a highway. |
| **Model** | Two XGBoost classifiers: dense fog (< 200 m, IMD "dense") and any fog (< 1 km). |
| **Honest evaluation** | Time-based split: train on winters 2010-11 to 2023-24, validate on 2024-25 (early stopping, calibration, alert threshold), **test on winter 2025-26**, which the model never saw. `ml/backtest.py` repeats this for all 16 winters. Compared against a forecaster's rule of thumb (RH ≥ 95 %, wind ≤ 7 km/h, night). |
| **Calibration** | Isotonic regression on the validation winter, so a 30 % forecast means fog about 30 % of the time. The alert threshold counts a missed fog hour as worse than a false alarm (F2). |
| **Tuning** | Optuna (`ml/tune.py`) on winters inside the training years only. |
| **Serving** | Trees exported to compact JSON and evaluated by a ~60-line pure-Python scorer in Lambda. No numpy or xgboost in the Lambda, and parity with XGBoost is checked to 1e-4 on every training run. |

## Results

**Test winter 2025-26**, which the model never saw, scored on recorded weather:

| Dense fog (< 200 m) | PR-AUC | Fog hours caught (recall) | Warnings that were right (precision) |
|---|---|---|---|
| Kohra Alert model | **0.474** (chance 0.056) | **91 %** | 31 % |
| Rule of thumb (RH ≥ 95 %, wind ≤ 7 km/h, night) | n/a | 60 % | 36 % |

- **Any fog (< 1 km):** PR-AUC 0.741 (chance 0.221), recall 95 %, precision 45 %.
- **All 16 winters, each held out in turn** (`ml/backtest.py`): the model beats chance in every one. Mean dense-fog PR-AUC is 0.382 against 0.048 for chance, ranging from 0.176 (2018-19) to 0.505 (2017-18).
- **Calibration:** on the test winter, forecasts of about 25 % came true about 25 % of the time. Brier score 0.036.
- **Tuning:** Optuna tried 3,913 settings for the dense-fog model and 1,841 for any fog. The tuned dense-fog model won on the validation winter (PR-AUC 0.405 vs 0.394) and is used. The tuned any-fog model did not win, so it keeps the defaults.
- **The trade-off:** the alert threshold favours catching fog over avoiding false alarms. The model catches far more fog hours than the rule of thumb, but at this threshold slightly fewer of its warnings are right.

**Live skill is lower.** The test above uses recorded weather. On real day-ahead forecasts for Nov 18 to Dec 17 2026, early in the season, the deployed model caught 35 % of dense-fog hours (70 of 199), and 24 % of its warnings were right. Early-season fog was also harder to predict in past winters. The app's track record shows this live number and updates it daily.

Full numbers: [`src/model/metrics.json`](src/model/metrics.json) and [`src/model/backtest.json`](src/model/backtest.json). They are also shown in the app's "How it works" card.

## Architecture on AWS

```
            ┌────────────── AWS Amplify Hosting (web/) ───────────────┐
 user ────▶ │  map · departure timeline · alerts form · model card    │
            └──────────────────────────┬──────────────────────────────┘
                                       │ HTTPS
                         Amazon API Gateway (HTTP API)
                                       │
                          AWS Lambda  api_handler ──────▶ Open-Meteo forecast
                          │  features → XGBoost trees → departure search
                          ├──▶ Amazon DynamoDB  (forecast cache w/ TTL, subscriptions)
                          └──▶ Amazon SNS       (email subscription, filter policy per user)

 Amazon EventBridge (hourly) ──▶ AWS Lambda  sweep_handler ──▶ SNS email "dense fog on your route"
 Amazon EventBridge (daily)  ──▶ AWS Lambda  verify_handler ─▶ DynamoDB track record (forecast vs METAR)
 Amazon CloudWatch alarms on every Lambda ──▶ SNS email to the operator

 Training:  METAR + Open-Meteo archive ──▶ Amazon S3 ──▶ Amazon SageMaker training job
            (XGBoost container, script mode) ──▶ model.tar.gz ──▶ bundled into the Lambda
```

| AWS service | Role |
|---|---|
| **SageMaker** | Training job on the managed XGBoost container (`ml/sagemaker_job.py`) |
| **S3** | Training dataset, source bundle, model artifacts |
| **Lambda** | Forecast API, hourly alert sweep, daily verification (Python 3.13, arm64) |
| **API Gateway** | HTTP API with CORS and throttling |
| **DynamoDB** | Subscriptions, track record, and an Open-Meteo response cache with TTL |
| **EventBridge Scheduler** | Hourly sweep, daily verification at 18:00 IST |
| **CloudWatch** | Alarms when a Lambda fails |
| **SNS** | Email alerts, one topic with a per-subscriber filter policy |
| **Amplify Hosting** | Static frontend, auto-deployed from GitHub |
| **SAM / CloudFormation** | All infrastructure as code (`template.yaml`) |

## Run it

```bash
pip install -r requirements-dev.txt
python -m pytest -q                       # tests: features, METAR binning, export parity, API
python ml/fetch_data.py                   # METAR + Open-Meteo archive → ml/data/raw (cached)
python ml/build_dataset.py                # → ml/data/dataset.csv.gz
python ml/train.py                        # or: python ml/sagemaker_job.py --bucket … --role-arn …
python scripts/dev_server.py              # http://localhost:8000, real forecasts, no AWS needed
```

Deploying to AWS: see [`docs/DEPLOY.md`](docs/DEPLOY.md). The live stack runs in **ap-southeast-2 (Sydney)**. The API only calls Open-Meteo, so the region choice changes little for users in India.

## Related work

- **[IMD Fog Warning Portal](https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html)**: the official source. It maps fog warnings for national highways and railways, by day, up to five days ahead. Check it first.
- **WiFEX (IITM Pune / MoES)**: the Winter Fog Experiment at Delhi airport. [Pithani et al. (2020)](https://impacts.ucar.edu/en/publications/real-time-forecast-of-dense-fog-events-over-delhi-the-performance/) ran the WRF weather model at 2 km and report a hit rate of 0.78 over 43 very dense fog episodes.
- **[Shankar, Kumar & Sinha (2024), MAUSAM 75(4)](https://mausamjournal.imd.gov.in/index.php/MAUSAM/article/view/5919)**: fog and dense-fog prediction at Patna airport with a stacked ensemble that includes XGBoost.
- **Cerda Castillo (2025)**: XGBoost on METAR data, for [fog transfer between distant airports](https://arxiv.org/abs/2510.21819) and for [visibility nowcasting at 11 airports, including Delhi](https://arxiv.org/abs/2512.16967).

We build on this work rather than claim to beat it. Those efforts forecast fog for an area or an airport. Kohra Alert applies a similar model to a driver's question: on this road, at this departure time, how bad is the worst stretch, and would leaving later help?

## Limitations (read before trusting it)

- **Guidance, not an official warning.** Always follow IMD.
- Training features come from ERA5 reanalysis (~25 km), while live forecasts come from Open-Meteo's forecast models. The two have different biases, so probabilities are approximate.
- Airports are flat and open. Fog over a river crossing or a low-lying highway stretch can be denser than any airport sees.
- Highway waypoints are approximate: points are sampled every ~20 km along straight segments between towns.

## Credits & licences

- Weather data: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0), ERA5 reanalysis (Copernicus)
- Visibility labels: [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) METAR archive
- Map: [Leaflet](https://leafletjs.com/) (BSD-2), © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- Fog categories: India Meteorological Department definitions

**AI tools used:** Claude Code (Anthropic) helped with research, code and docs. All design decisions, data choices, training runs and the deployment were reviewed and run by the team.

Code licence: MIT.
