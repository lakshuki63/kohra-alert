<div align="center">

<sub>[← Back to the short README](../README.md)</sub>

<img src="img/banner.png" alt="Kohra Alert: IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave." width="100%">

### Know when to leave. Know how fast to go. Hear it before the fog does.

[![Live app](https://img.shields.io/badge/LIVE%20APP-kohra--alert.amplify.app-f48434?style=for-the-badge&labelColor=0f0f16)](https://kohra-alert.amplify.app/)
[![Demo video](https://img.shields.io/badge/DEMO%20VIDEO-YouTube-f48434?style=for-the-badge&labelColor=0f0f16&logo=youtube&logoColor=white)](https://youtu.be/BkPtSlm5ZFU)
[![Writeup](https://img.shields.io/badge/WRITEUP-docs%2FWRITEUP.md-f48434?style=for-the-badge&labelColor=0f0f16)](WRITEUP.md)

![AWS](https://img.shields.io/badge/Built%20on-AWS%20Sydney-f48434?style=flat-square&labelColor=0f0f16&logo=amazonaws&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.13-f48434?style=flat-square&labelColor=0f0f16&logo=python&logoColor=white)
![XGBoost](https://img.shields.io/badge/ML-XGBoost%20%C3%974-f48434?style=flat-square&labelColor=0f0f16)
![Bedrock](https://img.shields.io/badge/Co--pilot-Amazon%20Bedrock-f48434?style=flat-square&labelColor=0f0f16)
![Languages](https://img.shields.io/badge/English%20%C2%B7%20%E0%A4%B9%E0%A4%BF%E0%A4%A8%E0%A5%8D%E0%A4%A6%E0%A5%80-voice%20%2B%20text-f48434?style=flat-square&labelColor=0f0f16)
![License](https://img.shields.io/badge/license-MIT-f48434?style=flat-square&labelColor=0f0f16)

*WeMakeDevs Winter Hacks 2026 · theme: helping people get through winter*

[Problem](#problem-statement) · [Solution](#proposed-solution) · [Glimpses](#glimpses) · [Architecture](#system-architecture) · [Results](#results-measured-not-promised) · [Built / not built](#what-is-built-and-what-is-not) · [Run it](#run-it)

</div>

> **Demo video:** [https://youtu.be/BkPtSlm5ZFU](https://youtu.be/BkPtSlm5ZFU)

---

## Problem statement

Every winter, dense fog (*kohra*) covers the Indo-Gangetic plain. Visibility drops below 50 m within minutes, and vehicles pile up on the Yamuna Expressway, NH44 and NH48.

- **34,262 road accidents in 2022** were caused by fog and mist (MoRTH, via [PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424)).
- IMD publishes a [Fog Warning Portal](https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html) that shows where fog is likely, day by day.
- A driver still has to turn that into a decision: *if I leave at 6, will I hit dense fog, where, how fast can I safely go, and is 10 better?* Nothing answers that for **their** road and **their** vehicle, and nothing keeps talking to them once they are driving.

### Meet Ravi *(an illustrative persona)*

Ravi drives a dairy van from Noida to Agra on the Yamuna Expressway. He leaves at 5 AM to beat the traffic, which is exactly when the fog is thickest. Last winter he followed the tail-lights ahead at 80 km/h and saw a stopped truck only at the last second.

With Kohra Alert he types *Noida → Agra*, picks **Truck**, and gets one answer: *"Dense fog likely: better leave at 09:00."* If he must go at 5, the phone, mounted on the dash, tells him in Hindi to keep under 25 km/h near km 138 *before* he reaches it. If he misses a check-in, his family gets an email with his last location.

## Proposed solution

A winter road co-pilot in three moments:

| Before you leave | While you drive | If something goes wrong |
|---|---|---|
| Fog forecast for **every departure hour** along a **real road**, with the safest time starred | **Ride Mode**: GPS follows you and speaks warnings in Hindi or English 10, 5 and 2 km ahead, with a safe speed for your vehicle | **Safe Arrival**: live trip link for family, check-in alert, 112 button |
| One plain answer: *Safe to go*, *Go slower*, or *Leave later* | **Ask Kohra**: ask by voice at a stop, answered by Amazon Bedrock and spoken by Amazon Polly | **Email alerts**: AWS re-checks your route every hour |
| Expected visibility band and safe speed per stretch | **Rider Guard** (cold, smog, warm-up stops) and **Hill Mode** (black ice) | **Public track record**: every forecast checked against real airport reports |

### What makes it different

- **Real ML, honestly measured.** Four XGBoost models, one per IMD fog level, trained on 16 winters at 19 airports and tested on a winter they never saw, with a 16-winter backtest and a public live track record.
- **Predicts anywhere on a road.** Weather-only features mean it works at any point on a highway, not only at airports.
- **It decides *and* speaks.** Not a map layer: a departure time, a safe speed and a voice in the driver's own language.
- **Honest about its limits.** Live skill is lower than the test score, and the app says so (see [Results](#results-measured-not-promised)).

## Glimpses

<table>
<tr>
<td width="33%" align="center"><img src="img/landing.png" alt="Landing page in the dark theme: See the fog on your road before you leave" width="100%"><br><sub><b>Landing</b> · one foggy drive, told in five scenes</sub></td>
<td width="33%" align="center"><img src="img/plan.png" alt="Trip answer: Dense fog likely, better leave at 15:00, with a pull-over plan" width="100%"><br><sub><b>One clear answer</b> · when to leave, where to slow down, where to wait</sub></td>
<td width="33%" align="center"><img src="img/ride.png" alt="Ride Mode: In fog now, under 50 m, consider stopping" width="100%"><br><sub><b>Ride Mode</b> · spoken warnings, safe speed, hands-free co-pilot</sub></td>
</tr>
<tr>
<td align="center"><img src="img/timeline.png" alt="Timeline of 18 departure hours coloured by fog" width="100%"><br><sub><b>Every departure hour</b> · the star marks the least fog</sub></td>
<td align="center"><img src="img/roads.png" alt="Which road is safest: three roads compared by km in fog and drive time" width="100%"><br><sub><b>Which road is safest?</b> · alternatives scored for fog</sub></td>
<td align="center"><img src="img/copilot.png" alt="Kohra Co-pilot answering What if I leave 2 hours later" width="100%"><br><sub><b>Kohra Co-pilot</b> · Amazon Bedrock picks the action, the app gives the numbers</sub></td>
</tr>
<tr>
<td align="center"><img src="img/plan-hi.png" alt="The same trip answer in Hindi" width="100%"><br><sub><b>पूरी तरह हिन्दी में</b> · every screen, warning and answer</sub></td>
<td align="center"><img src="img/proof.png" alt="Proof card: Did we get it right on 17 Dec? Hit, 5 of 8 hours" width="100%"><br><sub><b>Proof, not promises</b> · yesterday's forecast against the airport report</sub></td>
<td align="center"><img src="img/welcome.png" alt="Welcome screen: language, vehicle, family email, no password" width="100%"><br><sub><b>No sign-up</b> · a profile kept on your phone</sub></td>
</tr>
</table>

<p align="center"><img src="img/results.png" alt="Results in plain numbers: 93 of 100 dense-fog hours warned, 8.6 times better than guessing, 16 of 16 winters beat chance, live track record" width="100%"><br><sub><b>How good is it?</b> · the results section of the app, read live from the model</sub></p>

<sub>Screens show the foggy-morning replay (the forecast for 17 Dec) so the fog is visible; map tiles are not shown in these captures.</sub>

## System architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../web/img/arch-dark.svg">
  <img src="../web/img/arch-light.svg" alt="Kohra Alert architecture: phone app on AWS Amplify, API Gateway, Lambda with the XGBoost fog model, Amazon Location, DynamoDB, Bedrock, Polly, EventBridge, SNS and CloudWatch; Open-Meteo, Groq, OpenStreetMap and METAR outside AWS; offline training of four XGBoost models" width="100%">
</picture>

The middle lane is AWS in `ap-southeast-2` (Sydney), all defined in `template.yaml` (SAM); the right lane is outside AWS; the bottom lane is the one-time training whose output ships inside the Lambda. Numbers 1 to 4 follow a request: the app from Amplify, the API, the Lambda that scores the model, and the scheduled alerts and accuracy check. The same diagram is in the app under How it works and follows its dark or light theme.

**What happens when you tap "Check my route"**

```mermaid
flowchart LR
    A[Phone: From, To, vehicle] --> B[API Gateway]
    B --> C[Lambda: API]
    C --> D[Amazon Location<br/>real road + travel times]
    C --> E[Open-Meteo<br/>weather at ~every 10 km]
    D --> F[Arrival hour at each point]
    E --> G[20 weather features]
    F --> H[XGBoost trees<br/>4 IMD fog levels]
    G --> H
    H --> I[Per hour: worst fog on the route,<br/>visibility band, safe speed]
    I --> J[Answer + 18-hour timeline + coloured map]
```

**What happens during a ride**

```mermaid
sequenceDiagram
    participant R as Rider (phone, GPS)
    participant W as Web app
    participant A as API (Lambda)
    participant P as Amazon Polly / Bedrock
    R->>W: Start ride
    W->>A: forecast for the chosen departure
    A-->>W: fog zones, safe speeds
    loop every GPS fix
        W->>W: position on route, distance to next fog zone
        W-->>R: beep + spoken warning (10, 5, 2 km, entering, leaving)
    end
    R->>W: "Is it safe to go faster?" (while stopped)
    W->>A: /ask (question + trip facts)
    A->>P: Bedrock (Nova Lite) writes the answer
    P-->>W: answer text + Polly audio (Hindi voice Kajal)
```

## Technical approach

| Layer | Choice | Why |
|---|---|---|
| **Model** | XGBoost, four classifiers (under 50 m, 200 m, 500 m, 1 km), isotonic calibration | Matches IMD's fog levels; calibrated so "30 %" means about 30 % |
| **Data** | METAR visibility from 19 North Indian airports, 16 winters, plus Open-Meteo weather | Real observations as labels; free, open data |
| **Serving** | Trees exported to JSON, scored by a ~60-line pure-Python scorer in Lambda | No heavy libraries in Lambda; parity with XGBoost checked to 1e-4 |
| **Routing** | Amazon Location Service | Real roads, travel times and speed limits |
| **Voice** | Browser voices for warnings; Amazon Polly (Kajal) for Ask Kohra answers | Warnings must work with no network round trip |
| **Generative AI** | Amazon Bedrock (Nova Lite) → Qwen on Groq → fixed rules | Answers always arrive; numbers always come from the app |
| **Alerts** | EventBridge hourly sweep → SNS email | Serverless, no always-on server |
| **Frontend** | Plain HTML/JS + Leaflet on AWS Amplify | Light enough for a phone on a highway |

Full details: [The ML](#the-ml-learn-at-airports-predict-anywhere) · [Safe speed](#safe-speed) · [Results](#results-measured-not-promised) · [Architecture details](#architecture-on-aws-details)

## Feasibility and viability

- **Technically proven:** it is live, on real AWS services, with a public repo and tests.
- **Data is free and open:** Open-Meteo (CC BY 4.0), IEM METAR, OpenStreetMap. No paid weather feed.
- **Costs scale with use:** serverless and pay-per-use. On 19 Dec the AWS bill was $0.13 month to date, inside the free credits (see [Cost](#cost)).
- **Works on a normal phone:** no app install, no special hardware, English and Hindi.
- **Honest risks:** forecast accuracy is limited (live skill below test skill), Open-Meteo is a third-party dependency, and the safe-speed figures are guidance, not a guarantee. See [Limitations](#limitations-read-before-trusting-it).

## Impact and benefits

- **Drivers** (commuters, truck and bus operators, families on winter trips) get a concrete leave-time and a speed instead of a regional warning.
- **Families** know where a loved one is and get an alert if a check-in is missed.
- **Hindi voice** reaches drivers who would not read an English map layer.
- **Complements IMD, does not replace it:** every answer points to IMD for official warnings.
- **Scalable:** weather-only features mean the same model scores any road in the fog belt; adding airports extends where it can learn.

## Future scope *(not built)*

SageMaker training in the pipeline (script ready), live airport nowcast, offline mode, per-vehicle profiles, highway-authority integrations.

---

## What is built, and what is not

| Feature | Status |
|---|---|
| Fog forecast for every departure hour on a real road (4 IMD levels, 16-winter backtest) | **Live** |
| Safe speed per stretch (stopping distance, wet-road braking) | **Live** |
| Ride Mode with Hindi/English voice warnings, Demo ride | **Live.** One speech queue for every feature: warnings play before Ask Kohra answers and never over each other (Node tests + Playwright) |
| Hourly email alerts, daily public track record vs real airport reports | **Live.** A real dense-fog alert arrived by email on 19 Dec (sweep run by hand) |
| Ask Kohra: questions by voice or text, spoken back by Amazon Polly (Hindi voice Kajal) | **Live, Amazon Bedrock (Nova Lite)**, with Qwen on Groq and then fixed rules as fallbacks (`source: "bedrock"`, `"llm"` or `"rules"`) |
| Safe Arrival: family share link, check-in alert by SNS email, 112 button | **Live.** "Share my trip" shows the link at once, with Share on WhatsApp, and says why no email went out (contact not confirmed, none added); checked on the dev server with Playwright at phone size, English and Hindi. Tested on 19 Dec with a real inbox: SNS confirmation, share email and check-in alert email all arrived (the impact was simulated in a browser; not yet tried on a real phone) |
| Rider Guard: wind chill at riding speed, warm-up stops, smog (Open-Meteo Air Quality) | **Live**, checked in a browser |
| Hill Mode: black-ice and snow warnings (**rules, not ML, not backtested**) | **Live**, checked in a browser |
| Welcome screen and profile: name, vehicle, family email, language (no login, no password, kept only on the phone) | Built, checked on the dev server with Playwright at phone size, English and Hindi |
| Plan page tidy-up: Email alerts, Hill Mode, Rider Guard and Safe Arrival fold into one-line sections (open state kept), tables stack on phones, Safe Arrival reuses the profile, link preview image | Built, checked on the dev server with Playwright at 390x844 and 1440x900, English and Hindi |
| Ride co-pilot: Ask Kohra knows where you are (fog ahead from your km, nearest fuel/food/hospital/police/EV **ahead**, temperature and feels-like, road class and limit, "can I stop here", arrival time, emergency) | **Live.** 15 questions asked on the live API on 19 Dec (English and Hindi, rider at km 80 of Greater Noida-Agra); Bedrock picked the tool every time except "can I stop here", which is a fixed rule that never goes to a model |
| Proactive co-pilot: ~12 km before dense fog it names the best stop and asks "stop there?" (voice yes/no or tap), then counts down to it; "fog ends in X km" inside fog; cold alert on a bike | **Live**, checked on the live site with Playwright (390x844, English car and Hindi bike) with a simulated "yes"; not yet on a real phone |
| Hands-free ask: tap the lower half of the ride screen to talk, question chips while stopped | **Live**, checked on the live site with Playwright; not yet on a real phone. Bluetooth earphone button: not built |
| Safest road: 2-3 road routes scored for your departure (km where visibility may drop under 500 m, time with the fog slowdown), each with its own label; ★ only if one is clearly safer (15 % fewer fog km or a better worst band), else "All roads have similar fog; take the fastest"; "Use this road" | **Live**, checked on the live site with Playwright |
| Training on Amazon SageMaker | **Not used.** Script is ready (`ml/sagemaker_job.py`); the deployed model was trained locally with the same `ml/train.py`. |
| Live airport nowcast, offline PWA | Not built |


## Feature tour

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

## Results (measured, not promised)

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

**Live skill is lower.** The test above uses recorded weather. On real day-ahead forecasts for Nov 18 to Dec 17 2026, early in the season, the current model caught 41 % of dense-fog hours (67 of 165), and 26 % of its warnings were right (with the old labels and model it was 35 % and 24 %). Early-season fog was also harder to predict in past winters. These are backfilled days, not live ones. Live days start with Dec 19: its forecast was saved on Dec 18 at 18:00 IST and the daily job scores it on Dec 20 after 18:00 IST. Dec 18 has no live forecast, because the job first ran that evening.

Full numbers: [`src/model/metrics.json`](../src/model/metrics.json) and [`src/model/backtest.json`](../src/model/backtest.json). They are also shown in the app's "How it works" card.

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

## Architecture on AWS (details)

The diagram is at the top of this page ([System architecture](#system-architecture)). The same flow as text, then a service-by-service table:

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

Deploying to AWS: see [`docs/DEPLOY.md`](DEPLOY.md). The live stack runs in **ap-southeast-2 (Sydney)**. The API only calls Open-Meteo, so the region choice changes little for users in India.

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

## Measured

Engineering numbers, measured on 19 Dec 2026 (not estimates):

| What | Measured | How |
|---|---|---|
| Forecast latency, live API | 3.1-4.5 s for a road's first request, 1.3-2.0 s when its route and weather are cached | 6 `POST /forecast` calls with curl from India to the Sydney API: Delhi-Agra, Delhi-Amritsar (the longest), Delhi-Jaipur |
| Tests | 267 pytest tests, all passing; 4 of them run 33 Node tests for the browser logic (Ride Mode, speech queue, Safe Arrival check-in, bike buzz) | `pytest`, `node --test tests/<file>.test.js` |
| Co-pilot latency, live API | `/ask` with a tool 1.1-5.6 s (the first question on a road builds its forecast); `/routes/compare` 2.2 s for 3 roads; `/copilot/ahead` 1.0-1.5 s | curl from India to the Sydney API, 19 Dec |
| AWS cost to date | $0.10 of usage from 1 to 19 Dec 2026, all covered by credits: **$0.00 billed**. Amazon Location is $0.098 of it (route and place searches); DynamoDB $0.004; API Gateway, Polly, S3 under $0.001 each | AWS Cost Explorer. It lags about a day, and Bedrock charges have not shown up in it yet |

## Ask Kohra: voice questions (Amazon Bedrock, Nova Lite)

In Ride Mode you can ask about the fog ahead, your safe speed or when to leave, in English or Hindi. While stopped (under 5 km/h) by mic or text box; while moving there is no text box, only one large Tap to talk button; the answer is cut to 2 sentences, spoken and shown in large text. A question written in Devanagari is answered in Hindi whatever the page language (`POST /ask`, `POST /speak`, `web/features/ask-kohra*`). The answer is worded from the trip facts the browser sends, and Amazon Polly (voice Kajal) speaks it. Three things can write it, in this order:

1. **Amazon Nova Lite on Amazon Bedrock** (`apac.amazon.nova-lite-v1:0`, Converse API; the Lambda role is the only credential)
2. **Qwen** (`qwen/qwen3.8-27b`) on [Groq](https://groq.com/), outside AWS, if Bedrock fails
3. **Fixed rules** over the same numbers, if both fail

**Co-pilot tools.** In Ride Mode each question carries where you are (km along the road, GPS, speed, ride clock). Bedrock tool use picks one of: `fog_ahead` (start, end, minutes to reach and cross at the safe speed, when it should clear), `nearby(kind)` (Amazon Location SearchNearby around points ahead, projected onto the road: only places ahead of you, nearest 3, before or inside the fog), `weather_here`, `road_here` (road class, name and limit from the route's own spans: RoadAttributes, RouteNumbers, Names), `can_stop_here`, `eta` (with the fog slowdown), `emergency` (nearest hospital and police within 20 km, 112 button, live link) and `compare_routes`. After a tool, the spoken words are the app's own sentence from the tool result, never the model's, so every number comes from the tool. "Can I stop here" is a fixed rule: on an expressway or highway, never on the shoulder, go to the next fuel station or toll plaza ahead; on a local road, pull fully off with hazard lights. The same tools also answer without any model, by matching the question (English and Hindi). The map data has no toilet category, so "toilet" lists the fuel stations and dhabas ahead and says so.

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
- Map: [Leaflet](https://leafletjs.com/) 1.9.4 (BSD-2, served from `web/vendor/leaflet`), © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- Roads and places: Amazon Location Service
- Hindi speech: Amazon Polly (Kajal)
- Ask Kohra's answers: Amazon Nova Lite on Amazon Bedrock; fallback [Qwen](https://github.com/QwenLM) `qwen/qwen3.8-27b`, served by [Groq](https://groq.com/)
- Type: [IBM Plex](https://github.com/IBM/plex) (OFL), via Google Fonts
- Fog categories: India Meteorological Department definitions

**AI tools used:** Claude Code (Anthropic) helped with research, code and docs. All design decisions, data choices, training runs and the deployment were reviewed and run by the team.

Code licence: MIT.
