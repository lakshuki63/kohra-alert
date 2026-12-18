# Demo video script (target 2:45, hard limit 3:00)

Record at 1080p. Voice over the screen. Upload to YouTube as **Unlisted** and test the link in a signed-out browser.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:20 | News clip or photo of a fog pile-up on an expressway, then the stat card | "In 2022, fog and mist were behind over 34,000 road accidents in India. IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave." |
| 0:20–0:35 | App home | "Pick your highway, and for every departure hour you see the worst dense fog you'd drive into, and which hour is safer." |
| 0:35–1:20 | Pick Yamuna Expressway, set sleep 4.5 h (show watch sleep screen for 2 s), click Check | "I'm driving Noida to Agra. My watch says I slept four and a half hours. Leaving now: [read the % and km on screen] chance of dense fog. Each bar is a departure time. The star is the safest. If I leave at [starred hour], it drops to [%]. Tap a bar and the map shows where on the road the fog will be when I get there." |
| 1:20–1:35 | Alerts form → SNS confirmation email → alert email | "Subscribe once. Every hour AWS re-checks my route and emails me before I leave." |
| 1:35–2:15 | Architecture diagram, then SageMaker training job page, Lambda, DynamoDB, EventBridge, SNS consoles (2–3 s each) | "Under the hood: the model learned from 16 winters of real visibility reports at 19 North Indian airports. We trained XGBoost on Amazon SageMaker. Because it only uses weather inputs, it can score any point on a highway. Lambda serves it behind API Gateway, DynamoDB caches forecasts and stores subscriptions, EventBridge runs the hourly check, SNS sends alerts, and Amplify hosts the app." |
| 2:15–2:35 | Model card in the app (metrics vs rule of thumb) | "Tested on a winter the model never saw, it caught 93% of dense-fog hours, versus 63% for the usual rule of thumb. On live forecasts it is lower, and the app shows that track record openly." |
| 2:35–2:50 | Back to the map | "Kohra Alert: know when not to leave. Built for Winter Hacks on AWS." |

Checklist before recording: real model deployed · a foggy route picked (check a few in the morning) · alert email already received once · browser zoom 110 %.
