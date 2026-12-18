# Demo video script (target 2:45, hard limit 3:00)

Record at 1080p from https://kohra-alert.amplify.app/ in a desktop browser, zoom 110 %. Voice over the screen, and keep system sound on so the beeps and spoken warnings are recorded. Upload to YouTube as **Unlisted** and test the link in a signed-out browser.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:15 | A stat card (your own slide): "34,262 road accidents from fog and mist in 2022 (MoRTH)" | "In 2022, fog and mist were behind over 34,000 road accidents in India. IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave, and warns you on the way." |
| 0:15–0:30 | Landing page: the headline, then scroll slowly past the example answer, the three steps and the visibility-to-speed strip | "It's built for ordinary drivers: plain words, in English or Hindi, on a phone." |
| 0:30–1:05 | Click **Plan a trip**. Tap the Delhi → Amritsar quick pick, keep Car, click **Check my route**. Point at the answer box, then the coloured road on the map | "Delhi to Amritsar by car. One answer at the top: [read the box, e.g. 'dense fog likely, better leave at 12:00']. It tells me where, and how slow: [read the km and km/h]. The map colours the road by how far I'll see when I get there: yellow, orange, red." |
| 1:05–1:20 | Scroll to **Other times to leave**. Tap two or three bars, ending on **03:00** | "Each bar is a time to leave. Tap one and the answer and the map change. The star is the least fog. Let's take the worst one: leaving at three in the morning." |
| 1:20–2:05 | Click **Watch a demo ride (leaving … 03:00)**. Start at 60×. Let one warning play (beep, then voice). Switch to 120× on a clear stretch, then 30× near the next fog. Press Pause once, then Resume | "This is Ride Mode, replayed with simulated GPS. The phone is mounted: while moving there are only two buttons, mute and end ride, because using a phone while driving is an offence. [let a warning play] It warns ten, five and two kilometres ahead, when I enter the fog and when I leave it, with a safe speed for my vehicle. The arrival time already allows for slowing down in the fog ahead." |
| 2:05–2:15 | Click **हिन्दी**, start the demo again for a few seconds so a Hindi warning plays | "The same in Hindi, for truck and bus drivers who'd rather hear it in their own language." |
| 2:15–2:40 | **How it works** tab: the model card numbers, the 4 fog levels table, the backtest chart, the architecture flow | "Under the hood: four XGBoost models, one per IMD fog level, trained on 16 winters of real visibility reports from 19 North Indian airports. They use only weather inputs, so they can score any point on a highway. Tested on a winter the model never saw, it caught 93 % of dense-fog hours. Live forecasts are harder: about 41 %, and the app shows that track record openly. It runs on Lambda, API Gateway, DynamoDB, EventBridge, SNS, Amazon Location and Amplify." |
| 2:40–2:50 | Back to the landing page headline | "Kohra Alert: see the fog on your road before you leave. Built for Winter Hacks." |

## If you have time (optional inserts, keep the total under 3:00)

- **Email alert (10 s):** the Get a warning by email form, the AWS confirmation email, then an alert email. Only if the end-to-end alert test has been done and you received a real alert email.
- **SageMaker (5 s):** the training job page. Only if `ml/sagemaker_job.py` has actually been run. Otherwise don't say "trained on SageMaker": the deployed model was trained locally.
- **Phone (10 s):** the same trip on an Android phone in a car mount, Start ride, a spoken warning.

## Checklist before recording

- Live site loads the new design (if not, close and reopen the tab).
- Pick the route in the morning of recording: check that the 03:00 departure has fog stretches (red or orange on the map). If Delhi → Amritsar has none, try Delhi → Chandigarh or the Yamuna Expressway.
- Read the actual numbers off the screen; the bracketed lines above are placeholders.
- Do one test run of the demo ride with sound, so the browser has voices loaded (Chrome loads them on first use).
- Sound recording on, notifications off.
