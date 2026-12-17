# Kohra Alert: writeup (draft, fill the metrics after training)

## Problem
Dense winter fog across North India causes tens of thousands of road accidents a year (34,262 fog/mist accidents in 2022, MoRTH). IMD has no road fog warning system. Commuters, truckers, bus drivers and families driving home for the holidays have no way to know, *for their road and their departure time*, whether they'll drive into a wall of fog.

## Who it's for
Anyone driving the fog belt between November and February: the Yamuna and Agra–Lucknow Expressways, NH44 and NH48. That includes daily commuters, intercity drivers, truck and bus operators, and families travelling for winter weddings and holidays.

## What we built
A web app that forecasts dense fog (< 200 m) along a route for every departure hour in the next 18 hours, picks the safest slot, adjusts for a tired driver (sleep hours read off the user's watch), and emails alerts before a planned trip.

## How it works
- **ML:** XGBoost classifiers trained on METAR visibility from 8 fog-belt airports (15 winters), paired with Open-Meteo weather features. The model uses weather-only inputs, so it predicts anywhere on a highway, not only at airports.
- **Evaluation:** tested on two unseen winters (2023-24, 2024-25). Dense-fog PR-AUC __, recall __ at precision __, against a rule-of-thumb baseline at recall __ / precision __.
- **Trip logic:** for each departure hour, compute the arrival time at every ~20 km of road and take the worst fog probability on the way.

## Where AWS fits
- **SageMaker** training job (XGBoost container) with data and artifacts in **S3**
- **Lambda** + **API Gateway** serve forecasts
- **DynamoDB** caches forecasts (TTL) and stores subscriptions
- **EventBridge Scheduler** runs an hourly sweep
- **SNS** sends the email alerts
- **Amplify** hosts the frontend
- Everything is defined in **SAM**

## AI tools used
Claude Code (Anthropic) for research, scaffolding, code and documentation.

## Links
Repo: __ · Live app: __ · Demo video: __
