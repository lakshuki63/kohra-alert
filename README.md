# Kohra Alert ≋

**Dense-fog forecast for your highway, hour by hour. Know when *not* to leave.**

Built for **WeMakeDevs Winter Hacks 2026** (theme: helping people get through winter).

## The problem

Every winter, dense fog (*kohra*) covers the Indo-Gangetic plain. Visibility drops below 50 m within minutes, and vehicles pile up on the Yamuna Expressway, NH44 and NH48.

- **34,262 road accidents in 2022** were caused by fog and mist (MoRTH, via [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424)).
- The same government statement says **IMD has no advance fog warning system for roads**.
- Drivers find out about fog when they are already in it.

## What Kohra Alert does

1. **Pick your highway**: a preset (Yamuna Expressway, Delhi→Chandigarh, …) or draw your own on the map.
2. **See every departure hour for the next 18 hours.** Each one shows the worst dense-fog chance you'd drive into, accounting for *when* you reach each stretch of road.
3. **Get the safest slot**, e.g. *"Fog warning: 72% chance near km 48 if you leave at 06:00. Leaving at 11:00 drops it to 9%."*
4. **⌚ Driver readiness:** enter last night's sleep from your watch. Under 6 hours, Kohra Alert warns at a lower fog probability, because a tired driver in fog is the worst combination.
5. **Email alerts:** subscribe with your usual departure time. Every hour AWS re-checks your route and emails you if dense fog is coming.

## The ML: learn at airports, predict anywhere

Airports report real visibility every 30 minutes (METAR). Highways don't. So:

| Step | What |
|---|---|
| **Labels** | Hourly minimum visibility from METAR at 8 fog-belt airports (Delhi, Lucknow, Amritsar, Chandigarh, Jaipur, Patna, Varanasi, Agra), winters 2010-11 → 2024-25. Source: Iowa Environmental Mesonet archive. |
| **Features** | 22 weather-only features from Open-Meteo for the same place and hour: humidity, dew-point depression, wind (3 h mean), night cooling since the 12 h max, low cloud, 6 h radiation, pressure tendency, time of day and season. |
| **Why weather-only** | Open-Meteo's *forecast* API gives the same variables **for any lat/lon**. A model trained at airports therefore scores any point on a highway. |
| **Model** | Two XGBoost classifiers: dense fog (< 200 m, IMD "dense") and any fog (< 1 km). |
| **Honest evaluation** | Time-based split: train 2010–2022, validate 2022-23 (early stopping, alert threshold), **test on winters 2023-24 and 2024-25** that the model never saw. Compared against a forecaster's rule of thumb (RH ≥ 95 %, wind ≤ 7 km/h, night). |
| **Serving** | Trees exported to compact JSON and evaluated by a ~60-line pure-Python scorer in Lambda. No numpy or xgboost in the Lambda, and parity with XGBoost is checked to 1e-4 on every training run. |

Results (test winters): see [`src/model/metrics.json`](src/model/metrics.json). They are also shown live in the app's "How it works" card.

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

 Training:  METAR + Open-Meteo archive ──▶ Amazon S3 ──▶ Amazon SageMaker training job
            (XGBoost container, script mode) ──▶ model.tar.gz ──▶ bundled into the Lambda
```

| AWS service | Role |
|---|---|
| **SageMaker** | Training job on the managed XGBoost container (`ml/sagemaker_job.py`) |
| **S3** | Training dataset, source bundle, model artifacts |
| **Lambda** | Forecast API and hourly alert sweep (Python 3.12, arm64) |
| **API Gateway** | HTTP API with CORS and throttling |
| **DynamoDB** | Subscriptions, plus an Open-Meteo response cache with TTL |
| **EventBridge Scheduler** | Hourly sweep |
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

Deploying to AWS: see [`docs/DEPLOY.md`](docs/DEPLOY.md).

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
