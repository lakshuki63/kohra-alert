# Kohra Alert: writeup

## Problem
Dense winter fog across North India causes tens of thousands of road accidents a year (34,262 fog/mist accidents in 2022, MoRTH). IMD's Fog Warning Portal shows, day by day, where fog is likely, including on national highways. What commuters, truckers, bus drivers and families still have to work out alone is the decision: *on my road, if I leave at this hour, will I drive into a wall of fog, and would leaving later help?*

**IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave.**

## Meet Ravi
*An illustrative persona.* Ravi drives a dairy van from Noida to Agra at 5 AM, the hour the fog is thickest. IMD tells him fog is likely in UP; it does not tell him whether leaving at 5 or 9 is better, or where on his road to slow down. Kohra Alert answers that for his truck, in Hindi, by voice, and can email his family if a check-in goes unanswered.

## Who it's for
Anyone driving the fog belt between November and February: the Yamuna and Agra–Lucknow Expressways, NH44 and NH48. That includes daily commuters, intercity drivers, truck and bus operators, and families travelling for winter weddings and holidays.

## What we built
A bilingual (English / Hindi) web app with three parts:

- **Plan a trip**, in plain words. Enter From, To and your vehicle, and get one answer for leaving now: *Safe to go now*, *Some fog risk: go slower* (with where and how fast), or *Dense fog likely: better leave at 12:00*. A timeline shows every departure hour in the next 18 hours, and the map colours the road by the visibility you would meet when you get there. It adjusts for a tired driver (sleep hours from the user's watch) and can email alerts before a regular trip.
- **Ride Mode**, for the drive itself. The phone is mounted and hands-free: it follows GPS along the route and speaks fog warnings in English or Hindi 10, 5 and 2 km ahead, on entering and on leaving each fog stretch, with a safe speed for your vehicle. While moving, the screen has only Mute and End ride. A **demo ride** replays any departure with simulated GPS (1× to 120×, with pause): you watch the vehicle drive into the coloured fog stretches and hear each warning where it belongs.
- **Ask Kohra**, inside Ride Mode: while stopped, ask by voice or text (while moving, one large Tap to talk button, no typing: a 2-sentence answer, spoken and shown large) about fog, safe speed or when to leave, in English or Hindi. Amazon Nova Lite on Amazon Bedrock answers from your forecast, with Qwen on Groq and then fixed rules as fallbacks, and Amazon Polly speaks the answer.
- **Ride co-pilot**: Ask Kohra knows where you are. "Nearest petrol pump", "till where is the fog", "temperature", "is this an expressway", "how far to Agra" are answered from your current km, looking only ahead (Amazon Location for places and road data, Bedrock tool use to pick the tool). "Can I stop here?" is a fixed rule, never a model. About 12 km before dense fog it offers the best stop and asks "stop there?"; say yes and it counts you down to it. Tap the lower half of the ride screen to talk. On the Plan page, 2-3 roads are scored by km where visibility may drop under 500 m; a road gets a star only if it is clearly safer, otherwise the app says to take the fastest.
- **How it works**, for the technical reader: the model card, all four fog levels, calibration, the 16-winter backtest, the live track record, the safe-speed formula, data sources, the AWS architecture and the limitations.

## How it works
- **ML:** XGBoost classifiers trained on METAR visibility from 19 North Indian airports (16 winters, 2010-11 to 2025-26), paired with Open-Meteo weather features. The model uses weather-only inputs, so it predicts anywhere on a highway, not only at airports.
- **Evaluation:** tested on winter 2025-26, which the model never saw. Four classifiers follow IMD's fog levels (very dense < 50 m, dense < 200 m, moderate < 500 m, fog < 1 km), and each point on the route gets an expected visibility band. Dense-fog PR-AUC 0.419 (chance 0.049); it catches 93 % of dense-fog hours, and 27 % of its warnings are right. A forecaster's rule of thumb catches 63 % at 33 %. Holding out each of the 16 winters in turn, every level beats chance in every winter (dense mean PR-AUC 0.349 vs 0.041). Visibility labels are snapped back to the METAR reporting steps, so "dense" means what IMD means. Probabilities are calibrated with isotonic regression.
- **Live skill is lower:** on real day-ahead forecasts for Nov 18 to Dec 17 2026, the current model caught 41 % of dense-fog hours (67 of 165), and 26 % of its warnings were right. Those days are backfilled. The first live day, Dec 19 (forecast saved Dec 18 at 18:00 IST), is scored on Dec 20 after 18:00 IST. We also tried training on archived forecasts (Open-Meteo Historical Forecast API, 2021 onward) so training matches the live inputs, and re-tuned all four levels. Neither beat the deployed model on both the test winter and the live period, so we kept it: tested, not better.
- **Trip logic:** for each departure hour, compute the arrival time at forecast points about every 10 km along the road (from Amazon Location's travel times) and take the worst fog on the way.
- **Safe speed:** you should be able to stop within the distance you can see. With a 2.5 s reaction time and wet-road braking (car 2.38, bike 1.75, truck 1.4 m/s²), planning for 75 % of the visibility band's lower edge gives about 30 km/h by car in 50–200 m and 75 km/h in 200–500 m. Under 50 m the advice is to stop somewhere safe.
- **Arrival time in Ride Mode:** steps forward along the road, slowing to the safe speed in each fog stretch at the hour you would reach it, then scales by the pace you have actually managed.

## Related work

- **[IMD Fog Warning Portal](https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html)**: the official source. It maps fog warnings for national highways and railways, by day, up to five days ahead. Check it first.
- **WiFEX (IITM Pune / MoES)**: the Winter Fog Experiment at Delhi airport. [Pithani et al. (2020)](https://impacts.ucar.edu/en/publications/real-time-forecast-of-dense-fog-events-over-delhi-the-performance/) ran the WRF weather model at 2 km and report a hit rate of 0.78 over 43 very dense fog episodes.
- **[Shankar, Kumar & Sinha (2024), MAUSAM 75(4)](https://mausamjournal.imd.gov.in/index.php/MAUSAM/article/view/5919)**: fog and dense-fog prediction at Patna airport with a stacked ensemble that includes XGBoost.
- **Cerda Castillo (2025)**: XGBoost on METAR data, for [fog transfer between distant airports](https://arxiv.org/abs/2510.21819) and for [visibility nowcasting at 11 airports, including Delhi](https://arxiv.org/abs/2512.16967).

We build on this work rather than claim to beat it. Those efforts forecast fog for an area or an airport. Kohra Alert applies a similar model to a driver's question: on this road, at this departure time, how bad is the worst stretch, and would leaving later help?

## Where AWS fits
- **SageMaker** training job script (XGBoost container) with data and artifacts in **S3** (`ml/sagemaker_job.py`; the deployed model was trained locally with the same `ml/train.py`)
- **Amazon Location Service** for road routes, travel times, speed limits and place search
- **Lambda** + **API Gateway** serve forecasts
- **DynamoDB** caches forecasts (TTL) and stores subscriptions
- **EventBridge Scheduler** runs an hourly alert sweep and a daily check of yesterday's forecasts against airport reports
- **CloudWatch** alarms email the operator when a Lambda fails
- **SNS** sends the email alerts
- **Bedrock** (Nova Lite) writes Ask Kohra's answers and **Polly** speaks them
- **Amplify** hosts the frontend
- Everything is defined in **SAM**

## Status, honestly
- **Live:** forecast for every departure hour, safe speed, Ride Mode and Demo ride with Hindi/English voice, hourly email alerts, public track record, Polly Hindi voice for Ask Kohra.
- **Ask Kohra: Amazon Bedrock (Nova Lite), with Groq/Qwen and rules as fallbacks.** Live answers carry `source: "bedrock"`, or `"llm"` (Groq, outside AWS) or `"rules"` if the one before fails or states a speed the app did not give.
- **Safe Arrival emails tested** on 19 Dec with a real inbox: confirmation, share and check-in alert. The impact was simulated in a browser; not yet tried on a real phone.
- **Checked on the dev server only** (Playwright, phone size, English and Hindi): one speech queue for all spoken lines, Share on WhatsApp and the "why no email" message, the welcome screen and on-phone profile (no login, no password), Leaflet served from the site itself, foldable Plan sections with one-line summaries, phone-friendly tables, Safe Arrival filled from the profile, a link preview image.
- **Ride co-pilot live** (19 Dec): 15 questions on the live API in English and Hindi answered from the rider's position; proactive stop offer, tap-to-talk and route cards checked on the live site with Playwright at phone size. Not yet on a real phone.
- **Rule-based, not ML:** Hill Mode (black ice and snow). Not backtested.
- **Not used:** SageMaker (training job script is ready; the deployed model was trained locally).
- **Not built:** live airport nowcast, offline PWA, vehicle profiles.

## Measured (19 Dec 2026)
| What | Measured |
|---|---|
| Forecast latency, live API | 3.1-4.5 s for a road's first request, 1.3-2.0 s cached (curl from India to the Sydney API) |
| Tests | 267 pytest tests, all passing (4 of them run 33 Node tests for the browser logic) |
| Co-pilot latency, live API | `/ask` with a tool 1.1-5.6 s; road comparison 2.2 s for 3 roads |
| AWS cost to date | $0.10 of usage, 1-19 Dec 2026, all covered by credits: $0.00 billed (Cost Explorer; Bedrock not posted yet) |

## AI tools used
Claude Code (Anthropic) for research, scaffolding, code and documentation. In the app: Amazon Nova Lite on Amazon Bedrock writes Ask Kohra's answers; the fallback is Qwen (`qwen/qwen3.8-27b`) served by Groq.

## Links
Repo: https://github.com/lakshuki63/kohra-alert · Live app: https://kohra-alert.amplify.app/ · Demo video: https://youtu.be/BkPtSlm5ZFU
