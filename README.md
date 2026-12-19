# Kohra Alert ≋

**IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave.**

Built for **WeMakeDevs Winter Hacks 2026** (theme: helping people get through winter).

**Live app:** https://kohra-alert.amplify.app/ · English and हिन्दी · works on phones

**Demo video:** _add the YouTube link here before submitting_ · **Writeup:** [`docs/WRITEUP.md`](docs/WRITEUP.md)

## Meet Ravi

*Ravi is an illustrative persona, not a real interview.*

Ravi drives a dairy van from Noida to Agra on the Yamuna Expressway. To beat the traffic he leaves at 5 AM, and every December that is exactly when the fog is thickest. Last winter he followed the car ahead's tail-lights at 80 km/h and only saw the stopped truck at the last second. IMD's portal told him "dense fog likely in UP" - but not whether 5 AM or 8 AM was the better time, or where on his road to slow down.

With Kohra Alert, Ravi types *Noida → Agra*, picks **Truck**, and gets one answer: *"Dense fog likely: better leave at 09:00."* If he must go at 5, the app tells him to keep under 25 km/h near km 138 and speaks the warning in Hindi, hands-free, before he reaches it. If he does not answer a check-in, his family gets an email with his last location.

## The problem

Every winter, dense fog (*kohra*) covers the Indo-Gangetic plain. Visibility drops below 50 m within minutes, and vehicles pile up on the Yamuna Expressway, NH44 and NH48.

- **34,262 road accidents in 2022** were caused by fog and mist (MoRTH, via [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424)).
- IMD now publishes a [Fog Warning Portal](https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html) with national-highway layers. It shows where fog is likely, day by day.
- A driver still has to turn that into a decision: *if I leave at 6, will I hit dense fog, where, and is 10 better?* Kohra Alert answers that.

## What Kohra Alert does

The site has three parts: a landing page, **Plan a trip** (plain words, for anyone) and **How it works** (the technical detail). Links are shareable: `#plan`, `#how`.

**Plan a trip**

1. **From, To, vehicle, Check.** Search places (or "Use my location", or tap a popular route) and pick bike, car or truck. Amazon Location Service finds the real road, and its travel times give an arrival time for each stretch. Departure time and last night's sleep sit under "More options".
2. **One clear answer** for leaving now (or at your planned time):
   - green: *"Safe to go now"*
   - yellow: *"Some fog risk: go slower"*, with where and how fast, e.g. *"Near km 138 you may see only 200–500 m ahead: keep under 75 km/h there."*
   - red: *"Dense fog likely: better leave at 12:00"*, or *"avoid this trip if you can"* when no hour in the next 18 is clear.
3. **Other times to leave:** a bar for every departure hour in the next 18 hours, coloured with the same answer. Tap one to see that trip; ★ marks the least fog. The map colours the road by the visibility you'd meet when you get there: yellow 200–500 m, orange 50–200 m, red under 50 m.
4. **Safe speed per stretch,** from stopping sight distance (see below). Under 50 m the advice is to stop somewhere safe rather than crawl.
5. **Ride Mode (mount the phone, hands-free):** follows your GPS along the route and speaks warnings in English or Hindi, each after a short beep: 10, 5 and 2 km before each fog zone, on entering it ("slow to 30 km/h") and on leaving it. While moving the screen has only **Mute** and **End ride**: using a phone while driving is an offence (MV Act s.184). The arrival time drives forward along the road, slowing to the safe speed in each fog stretch at the hour you'd reach it, then adjusts to your actual pace. Off-route and lost GPS are announced; re-routing is offered only once you've stopped. The screen stays awake (Wake Lock).
6. **Watch a demo ride:** replays the departure selected in the timeline through the same pipeline with simulated GPS. A bike, car or truck drives along the road with the map following it into the coloured fog stretches. Speed 1×, 10×, 30×, 60× or 120×, plus Pause; the demo holds still while a warning is spoken, so each one plays at the right place on the road. Tap the 03:00 bar first to see a night-fog trip in daytime.
7. **Driver readiness:** with under 6 hours of sleep (from your watch), Kohra Alert warns at a lower fog probability, because a tired driver in fog is the worst combination.
8. **Email alerts:** subscribe with your usual departure time. Every hour AWS re-checks your route and emails you if dense fog is coming.
9. **English and Hindi** throughout, including voice warnings and alert emails.

**How it works** (in the app): the model card, all four fog levels with their scores, the calibration chart, the 16-winter backtest, the public track record (every evening the next day's forecast for 19 airports is saved and later scored against what they reported), the safe-speed formula and table, data sources, the AWS architecture and the limitations.

## The ML: learn at airports, predict anywhere

Airports report real visibility every 30 minutes (METAR). Highways don't. So:

| Step | What |
|---|---|
| **Labels** | Hourly minimum visibility from METAR at 19 North Indian airports, winters 2010-11 → 2025-26. Source: Iowa Environmental Mesonet archive. About 7 airports have dense records throughout; most of the others only from December 2023. |
| **Features** | 20 weather-only features from Open-Meteo for the same place and hour: humidity, dew-point depression, wind (3 h mean), night cooling since the 12 h max, 6 h radiation, pressure tendency, time of day and season. |
| **Why weather-only** | Open-Meteo's *forecast* API gives the same variables **for any lat/lon**. A model trained at airports therefore scores any point on a highway. |
| **Labels match IMD** | The archive stores visibility in miles rounded to 0.01, so a "0200" report comes back as 193 m. We snap every value back to the METAR reporting step, so "< 200 m" means IMD's dense fog (50-199 m) and boundary reports aren't counted in the worse class. |
| **Model** | Four XGBoost classifiers, one per IMD level: very dense (< 50 m), dense (< 200 m), moderate (< 500 m) and fog (< 1 km). Their probabilities are kept consistent (P(< 50 m) ≤ P(< 200 m) ≤ …), with dense fog as the anchor. |
| **Visibility band** | Each point and hour gets the band to prepare for: under 50 m, 50-200 m, 200-500 m, 500 m-1 km or over 1 km. A band under 200 m appears exactly when the dense-fog alert fires. |
| **Honest evaluation** | Time-based split: train on winters 2010-11 to 2023-24, validate on 2024-25 (early stopping, calibration, alert threshold), **test on winter 2025-26**, which the model never saw. `ml/backtest.py` repeats this for all 16 winters. Compared against a forecaster's rule of thumb (RH ≥ 95 %, wind ≤ 7 km/h, night). |
| **Calibration** | Isotonic regression on the validation winter, so a 30 % forecast means fog about 30 % of the time. The alert threshold counts a missed fog hour as worse than a false alarm (F2). |
| **Tuning** | Optuna (`ml/tune.py`) on winters inside the training years only. |
| **Serving** | Trees exported to compact JSON and evaluated by a ~60-line pure-Python scorer in Lambda. No numpy or xgboost in the Lambda, and parity with XGBoost is checked to 1e-4 on every training run. |

## Results

**Test winter 2025-26**, which the model never saw, scored on recorded weather:

| Dense fog (< 200 m) | PR-AUC | Fog hours caught (recall) | Warnings that were right (precision) |
|---|---|---|---|
| Kohra Alert model | **0.419** (chance 0.049) | **93 %** | 27 % |
| Rule of thumb (RH ≥ 95 %, wind ≤ 7 km/h, night) | n/a | 63 % | 33 % |

All four IMD levels on the test winter:

| Level | PR-AUC (chance) | Recall | Precision | 16-winter mean PR-AUC (chance) |
|---|---|---|---|---|
| Very dense (< 50 m) | 0.253 (0.013) | 57 % | 26 % | 0.210 (0.016) |
| Dense (< 200 m) | 0.419 (0.049) | 93 % | 27 % | 0.349 (0.041) |
| Moderate (< 500 m) | 0.529 (0.079) | 93 % | 34 % | 0.457 (0.071) |
| Fog (< 1 km) | 0.700 (0.181) | 95 % | 42 % | 0.631 (0.160) |

- **All 16 winters, each held out in turn** (`ml/backtest.py`): every level beats chance in every winter. Dense-fog PR-AUC ranges from 0.174 (2018-19) to 0.493 (2017-18).
- **Visibility bands:** on the test winter the band matched the reported visibility 65 % of the time (87 % within one band). Visibility was worse than the band's lower edge in 2.1 % of all hours, and in 11 % of foggy hours. Across all 16 winters, that's 4.3 % of all hours and **26 % of foggy hours**: the band is guidance, not a guarantee.
- **Calibration:** isotonic regression on the validation winter. Dense-fog Brier score 0.033.
- **Label fix, Dec 2026:** the numbers before this fix (dense PR-AUC 0.474, 16-winter mean 0.382) counted "0200" reports as dense fog. On the corrected labels the previous model scores 0.441, the new one 0.419: on the validation winter, early stopping picked a 28-tree model (validation PR-AUC barely moves between 28 and 600 trees). We kept the rule that only the validation winter chooses, rather than tune on the test winter.
- **Tuning:** Optuna tried 3,913 settings for the dense-fog model and 1,841 for any fog (on the earlier labels). The tuned dense-fog settings still win on the validation winter with corrected labels (PR-AUC 0.372 vs 0.357), so they are used for dense fog; the other three levels use the defaults.
- **Tested, not better: training on archived forecasts (Dec 2026).** The model learns from ERA5 reanalysis but runs on live forecasts. Open-Meteo's Historical Forecast API keeps what the forecast models actually said (from winter 2021-22), so we trained on that too: forecasts only (2021-24), and a mix of ERA5 up to 2020-21 plus forecasts for 2021-24. We also re-tuned all four levels on the corrected labels. The rule, fixed before looking: replace the deployed model only if dense-fog PR-AUC is higher on both the 2025-26 winter (forecast inputs) and the live period Nov 18 – Dec 17 2026. None passed:

  | Dense-fog PR-AUC | Winter 2025-26 | Live period |
  |---|---|---|
  | **Deployed model** | 0.419 | **0.242** |
  | Re-tuned (ERA5) | 0.415 | 0.214 |
  | Archived forecasts only | 0.417 | 0.181 |
  | ERA5 + archived forecasts | **0.422** | 0.190 |

  The re-tuned model also lost on the validation winter (dense 0.357 vs 0.372). An earlier run of the mixed model scored 0.439 / 0.256, but with different dense-fog settings, so the gain depends on the settings and isn't solid. The live period has only 165 dense-fog hours, so its scores are noisy. We kept the deployed model.
- **The trade-off:** the alert threshold favours catching fog over avoiding false alarms. The model catches far more fog hours than the rule of thumb, but at this threshold slightly fewer of its warnings are right.

**Live skill is lower.** The test above uses recorded weather. On real day-ahead forecasts for Nov 18 to Dec 17 2026, early in the season, the current model caught 41 % of dense-fog hours (67 of 165), and 26 % of its warnings were right (with the old labels and model it was 35 % and 24 %). Early-season fog was also harder to predict in past winters. The app's track record shows this live number and updates it daily.

Full numbers: [`src/model/metrics.json`](src/model/metrics.json) and [`src/model/backtest.json`](src/model/backtest.json). They are also shown in the app's "How it works" card.

## Safe speed

You should be able to stop within the distance you can see: `d = v·t + v²/(2a)`, with reaction time t = 2.5 s and braking a = 3.4 m/s² for a car, 2.5 for a bike and 2.0 for a truck, all ×0.7 because fog wets the road (2.38, 1.75 and 1.4 m/s²). Solved for v (`src/kohra/safety.py`).

- **d** is the lower edge of the expected visibility band ×0.75. Across 16 winters, fog was thicker than the band's lower edge in about 1 in 4 foggy hours, so we plan for less than the edge.
- Capped at the road's speed limit from the route (or 120 km/h car, 80 bike/truck when unknown), rounded down to 5 km/h, at least 10 km/h.

| Expected visibility | Plan for | Car | Bike | Truck |
|---|---|---|---|---|
| Under 50 m | 0 m | consider stopping somewhere safe until it clears | same | same |
| 50-200 m | 37.5 m | 30 km/h | 25 km/h | 25 km/h |
| 200-500 m | 150 m | 75 km/h | 65 km/h | 60 km/h |
| 500 m-1 km | 375 m | road limit | road limit (max 80) | road limit (max 80) |

Each sentence of a warning comes from the level that triggered it: the dense-fog alert, then "visibility may drop under 50 m near km X, consider stopping" only if the very-dense model fires, then the safe speed for the slowest remaining foggy stretch. The very-dense threshold is chosen on the validation winter for at least 30 % precision rather than for recall, because a "stop" message that is usually wrong gets ignored (test winter: 26 % precision, 57 % recall; 16-winter mean: 27 % precision, 29 % recall).

Even 75 % of the lower edge isn't a guarantee: if you can see less, slow down more.

## Architecture on AWS

![Kohra Alert architecture](docs/architecture.svg)

```
            ┌────────────── AWS Amplify Hosting (web/) ───────────────┐
 user ────▶ │  landing · Plan a trip · Ride Mode · How it works       │
            └──────────────────────────┬──────────────────────────────┘
                                       │ HTTPS
                         Amazon API Gateway (HTTP API)
                                       │
                          AWS Lambda  api_handler ──────▶ Open-Meteo forecast
                          │  features → XGBoost trees → departure search
                          ├──▶ Amazon Location Service (routes, travel times, places)
                          ├──▶ Amazon DynamoDB  (forecast cache w/ TTL, subscriptions)
                          └──▶ Amazon SNS       (email subscription, filter policy per user)

 Amazon EventBridge (hourly) ──▶ AWS Lambda  sweep_handler ──▶ SNS email "dense fog on your route"
 Amazon EventBridge (daily)  ──▶ AWS Lambda  verify_handler ─▶ DynamoDB track record (forecast vs METAR)
 Amazon CloudWatch alarms on every Lambda ──▶ SNS email to the operator

 Training:  METAR + Open-Meteo archive ──▶ Amazon S3 ──▶ Amazon SageMaker training job
            (XGBoost container, script mode) ──▶ model.tar.gz ──▶ bundled into the Lambda
            (ready to run; the deployed model was trained locally with the same script)
```

| AWS service | Role |
|---|---|
| **SageMaker** | Training job on the managed XGBoost container (`ml/sagemaker_job.py`, ready to run; the deployed model was trained locally with the same `ml/train.py`) |
| **S3** | SAM deployment bundles (and the training files, if the SageMaker job is run) |
| **Lambda** | Forecast API, hourly alert sweep, daily verification (Python 3.13, arm64) |
| **API Gateway** | HTTP API with CORS and throttling |
| **DynamoDB** | Subscriptions, track record, and an Open-Meteo response cache with TTL |
| **EventBridge Scheduler** | Hourly sweep, daily verification at 18:00 IST |
| **CloudWatch** | Alarms when a Lambda fails |
| **SNS** | Email alerts, one topic with a per-subscriber filter policy |
| **Bedrock** | Amazon Nova Lite writes Ask Kohra's answers |
| **Polly** | Speaks Ask Kohra's answers in English and Hindi |
| **Amazon Location Service** | Road routes with travel times and speed limits (car, scooter, truck), place search |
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

## Hill Mode: black ice and snow (rule-based, not ML)

The fog model knows nothing about ice, so mountain stretches get a separate, plainly rule-based check (`src/kohra/hill.py`, `POST /hill`, `web/features/hill-mode*`). It is **not** a trained model and has not been backtested.

- **Where it applies:** route points above about 1200 m, or at 3 °C or colder (Open-Meteo elevation and hourly forecast).
- **Black ice** needs ground (`soil_temperature_0cm`) or air temperature at 1 °C or colder, plus moisture: rain or snow in the last 12 h, snowmelt, or a dew point within 2 °C of the air. A clear, calm night or early morning (cloud 30% or less, wind 10 km/h or less) raises the level: low, medium, high.
- **Snow on the road:** snowfall within 2 h of when you reach a point, or snow depth of 2 cm or more.
- **Output:** advice such as "Black ice likely 05:00-10:00 near km X (Solang). Cross after 11:00. 4x4 or snow chains advised. Check HP Police / district advisories", the safest start time, blue/white segments on the map, and a spoken warning in Ride Mode.
- **Limits:** a 25 km forecast grid cannot see shaded bends, bridges or tunnel mouths, and Open-Meteo has no road-surface sensor. Treat it as a warning, never as clearance. Rules and thresholds are constants at the top of `hill.py`; tests with crafted weather are in `tests/test_hill.py`.

Why it matters (press reports of black-ice restrictions and crashes on the Manali-Atal Tunnel-Rohtang road; check each article's date):

- [Rohtang Pass shuts beyond Gulaba as black ice makes roads treacherous](https://www.tribuneindia.com/news/himachal/rohtang-pass-shuts-beyond-gulaba-as-black-ice-makes-roads-treacherous/amp), The Tribune
- [Advisory issued after black ice on Manali-Leh road](https://www.tribuneindia.com/news/himachal/advisory-issued-after-black-ice-on-manali-leh-road-467531), The Tribune
- [Black ice renders journey risky on Manali-Keylong road](https://www.tribuneindia.com/news/himachal/black-ice-renders-journey-risky-on-manali-keylong-road-569221), The Tribune
- [Pile-up near Atal Tunnel in Manali](https://www.tribuneindia.com/news/himachal/pile-up-near-atal-tunnel-in-manali-371612), The Tribune
- [Over 200 vehicles stranded near Atal Tunnel guided out after heavy snow](https://www.outlookindia.com/national/over-200-vehicles-stranded-near-atal-tunnel-guided-out-after-heavy-snow-several-roads-shut), Outlook India

## What is built, and what is not

| Feature | Status |
|---|---|
| Fog forecast for every departure hour on a real road (4 IMD levels, 16-winter backtest) | **Live** |
| Safe speed per stretch (stopping distance, wet-road braking) | **Live** |
| Ride Mode with Hindi/English voice warnings, Demo ride | **Live** |
| Hourly email alerts, daily public track record vs real airport reports | **Live.** A real dense-fog alert arrived by email on 19 Dec (sweep run by hand) |
| Ask Kohra: questions by voice or text, spoken back by Amazon Polly (Hindi voice Kajal) | **Live, Amazon Bedrock (Nova Lite)**, with Qwen on Groq and then fixed rules as fallbacks (`source: "bedrock"`, `"llm"` or `"rules"`) |
| Safe Arrival: family share link, check-in alert by SNS email, 112 button | **Live.** Tested on 19 Dec with a real inbox: SNS confirmation, share email and check-in alert email all arrived (the impact was simulated in a browser; not yet tried on a real phone) |
| Rider Guard: wind chill at riding speed, warm-up stops, smog (Open-Meteo Air Quality) | **Live**, checked in a browser |
| Hill Mode: black-ice and snow warnings (**rules, not ML, not backtested**) | **Live**, checked in a browser |
| Training on Amazon SageMaker | **Not used.** Script is ready (`ml/sagemaker_job.py`); the deployed model was trained locally with the same `ml/train.py`. |
| Live airport nowcast, offline PWA, vehicle profiles | Not built |

## Ask Kohra: voice questions (Amazon Bedrock, Nova Lite)

In Ride Mode, while stopped (under 5 km/h), you can ask about the fog ahead, your safe speed or when to leave, in English or Hindi, by mic or text box (`POST /ask`, `POST /speak`, `web/features/ask-kohra*`). The answer is worded from the trip facts the browser sends, and Amazon Polly (voice Kajal) speaks it. Three things can write it, in this order:

1. **Amazon Nova Lite on Amazon Bedrock** (`apac.amazon.nova-lite-v1:0`, Converse API; the Lambda role is the only credential)
2. **Qwen** (`qwen/qwen3.8-27b`) on [Groq](https://groq.com/), outside AWS, if Bedrock fails
3. **Fixed rules** over the same numbers, if both fail

A model is told to use the app's numbers exactly and never to say whether an official warning exists. If its answer states a speed that is not in the trip facts, or it errors, times out or returns nothing, the next one answers. When Groq answers, the question and trip facts go to Groq.

## Limitations (read before trusting it)

- **Guidance, not an official warning.** Always follow IMD.
- Training features come from ERA5 reanalysis (~25 km), while live forecasts come from Open-Meteo's forecast models. The two have different biases, so probabilities are approximate. Training on archived forecasts instead did not help (see Results).
- Airports are flat and open. Fog over a river crossing or a low-lying highway stretch can be denser than any airport sees.
- Forecast points are every ~10 km along the road (~40 points at most), so a fog patch between two points can be missed.
- The safe speed assumes a dry-road braking figure ×0.7 for cars and fixed figures for bikes and trucks; worn tyres, loads and road surface can make real stopping distances longer.

## Cost

Everything is pay-per-use, with nothing running when nobody uses it: Lambda, API Gateway, DynamoDB (on-demand, TTL), EventBridge, SNS email, Amplify Basic and Amazon Location. Forecasts are cached in DynamoDB so one Open-Meteo call serves many requests. Polly speech is only generated for short answers (600 characters at most). Ask Kohra calls Nova Lite on Bedrock (Groq only if that fails); a question is capped at 300 characters and the reply at 200 tokens. We have not measured a monthly bill at real traffic; at hackathon scale it sits inside the free tier and promotional credits.

## Credits & licences

- Weather data: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0), ERA5 reanalysis (Copernicus)
- Visibility labels: [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) METAR archive
- Map: [Leaflet](https://leafletjs.com/) (BSD-2), © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- Roads and places: Amazon Location Service
- Hindi speech: Amazon Polly (Kajal)
- Ask Kohra's answers: Amazon Nova Lite on Amazon Bedrock; fallback [Qwen](https://github.com/QwenLM) `qwen/qwen3.8-27b`, served by [Groq](https://groq.com/)
- Type: [IBM Plex](https://github.com/IBM/plex) (OFL), via Google Fonts
- Fog categories: India Meteorological Department definitions

**AI tools used:** Claude Code (Anthropic) helped with research, code and docs. All design decisions, data choices, training runs and the deployment were reviewed and run by the team.

Code licence: MIT.
