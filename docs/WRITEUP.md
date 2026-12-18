# Kohra Alert: writeup

## Problem
Dense winter fog across North India causes tens of thousands of road accidents a year (34,262 fog/mist accidents in 2022, MoRTH). IMD's Fog Warning Portal shows, day by day, where fog is likely, including on national highways. What commuters, truckers, bus drivers and families still have to work out alone is the decision: *on my road, if I leave at this hour, will I drive into a wall of fog, and would leaving later help?*

**IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave.**

## Who it's for
Anyone driving the fog belt between November and February: the Yamuna and Agra–Lucknow Expressways, NH44 and NH48. That includes daily commuters, intercity drivers, truck and bus operators, and families travelling for winter weddings and holidays.

## What we built
A web app that forecasts dense fog (< 200 m) along a route for every departure hour in the next 18 hours, picks the safest slot, adjusts for a tired driver (sleep hours read off the user's watch), and emails alerts before a planned trip.

## How it works
- **ML:** XGBoost classifiers trained on METAR visibility from 19 North Indian airports (16 winters, 2010-11 to 2025-26), paired with Open-Meteo weather features. The model uses weather-only inputs, so it predicts anywhere on a highway, not only at airports.
- **Evaluation:** tested on winter 2025-26, which the model never saw. Four classifiers follow IMD's fog levels (very dense < 50 m, dense < 200 m, moderate < 500 m, fog < 1 km), and each point on the route gets an expected visibility band. Dense-fog PR-AUC 0.419 (chance 0.049); it catches 93 % of dense-fog hours, and 27 % of its warnings are right. A forecaster's rule of thumb catches 63 % at 33 %. Holding out each of the 16 winters in turn, every level beats chance in every winter (dense mean PR-AUC 0.349 vs 0.041). Visibility labels are snapped back to the METAR reporting steps, so "dense" means what IMD means. Probabilities are calibrated with isotonic regression.
- **Live skill is lower:** on real day-ahead forecasts for Nov 18 to Dec 17 2026, the current model caught 41 % of dense-fog hours (67 of 165), and 26 % of its warnings were right. The app publishes this track record and updates it daily.
- **Trip logic:** for each departure hour, compute the arrival time at every ~20 km of road and take the worst fog probability on the way.

## Related work

- **[IMD Fog Warning Portal](https://dss.imd.gov.in/dwr_img/GIS/fogwarningportal/main.html)**: the official source. It maps fog warnings for national highways and railways, by day, up to five days ahead. Check it first.
- **WiFEX (IITM Pune / MoES)**: the Winter Fog Experiment at Delhi airport. [Pithani et al. (2020)](https://impacts.ucar.edu/en/publications/real-time-forecast-of-dense-fog-events-over-delhi-the-performance/) ran the WRF weather model at 2 km and report a hit rate of 0.78 over 43 very dense fog episodes.
- **[Shankar, Kumar & Sinha (2024), MAUSAM 75(4)](https://mausamjournal.imd.gov.in/index.php/MAUSAM/article/view/5919)**: fog and dense-fog prediction at Patna airport with a stacked ensemble that includes XGBoost.
- **Cerda Castillo (2025)**: XGBoost on METAR data, for [fog transfer between distant airports](https://arxiv.org/abs/2510.21819) and for [visibility nowcasting at 11 airports, including Delhi](https://arxiv.org/abs/2512.16967).

We build on this work rather than claim to beat it. Those efforts forecast fog for an area or an airport. Kohra Alert applies a similar model to a driver's question: on this road, at this departure time, how bad is the worst stretch, and would leaving later help?

## Where AWS fits
- **SageMaker** training job (XGBoost container) with data and artifacts in **S3**
- **Lambda** + **API Gateway** serve forecasts
- **DynamoDB** caches forecasts (TTL) and stores subscriptions
- **EventBridge Scheduler** runs an hourly alert sweep and a daily check of yesterday's forecasts against airport reports
- **CloudWatch** alarms email the operator when a Lambda fails
- **SNS** sends the email alerts
- **Amplify** hosts the frontend
- Everything is defined in **SAM**

## AI tools used
Claude Code (Anthropic) for research, scaffolding, code and documentation.

## Links
Repo: https://github.com/lakshuki63/kohra-alert · Live app: __ · Demo video: __
