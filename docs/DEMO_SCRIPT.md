# Demo video script (target 2:50, hard limit 3:00)

Record at 1080p from https://kohra-alert.amplify.app/ in a desktop browser, zoom 110 %. Voice over the screen and keep system sound on, so the beeps and spoken warnings are recorded. Read the real numbers off the screen; [brackets] are placeholders.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:20 | Landing page headline | "This is Ravi, a persona we designed for. He drives a dairy van from Noida to Agra at 5 AM, when fog is thickest. IMD tells him fog is likely in UP. It doesn't tell him whether to leave at 5 or at 9, or where on his road to slow down. Kohra Alert does." |
| 0:20–0:50 | **Plan a trip**: tap a quick pick with fog, keep the vehicle, **Check my route**. Point at the answer box, the coloured road, then tap the worst departure bar | "One answer at the top: [read it]. The map colours the road by how far he'll see when he gets there. Each bar is a time to leave." |
| 0:50–1:25 | **Watch a demo ride**. Let one warning play (beep, then voice). Switch to 120× on clear road, 30× near fog | "Ride Mode, replayed with simulated GPS. It warns before the fog, with a safe speed for his vehicle, hands-free." |
| 1:25–1:55 | Before the fog, let the co-pilot's offer play ("Dense fog in 11 km… stop there?") and tap **Yes**: the stop appears on the map. Then press **Pause** and tap the chips **Nearest petrol pump** and **Can I stop here?** | "Before the fog, the co-pilot offers a safe stop and asks. Stopped, he can ask anything about where he is: Amazon Nova Lite on Bedrock picks the right tool, Amazon Location finds what is ahead, Polly speaks it. Can he stop on the shoulder? Never: that answer is a fixed rule, not AI." |
| 1:55–2:05 | **Safe Arrival insert**: still paused, tap **Share with family**; cut to the family track page on a second tab | "His family can follow the ride, and get an email if he doesn't answer a safety check-in." |
| 2:05–2:40 | **AWS console**, about 5 s each (list below) | "It runs on AWS: Lambda scores the model, DynamoDB stores trips and subscriptions, EventBridge sweeps every hour, SNS sends the emails, Amplify hosts the site, Amazon Location finds the roads Bedrock answers and Polly speaks." |
| 2:40–2:55 | **How it works** tab: 4-level table and the four backtest charts | "Four XGBoost models, one per IMD fog level, trained on 16 winters of airport reports. On a winter it never saw, it caught 93 % of dense-fog hours. Live is harder, about 41 %, and the app shows that openly. Kohra Alert, built for Winter Hacks." |

## AWS console shots (region: Sydney, ap-southeast-2)

1. **Lambda**: the function list filtered by `kohra-alert`. **Do not open Configuration → Environment variables of the API function: the Groq key is readable there.**
2. **DynamoDB**: the table list (the two `kohra-alert-` tables). Don't open items: they hold trip positions.
3. **EventBridge → Scheduler → Schedules**: the hourly sweep and the daily 18:00 check.
4. **SNS → Topics**: the three `kohra-alert-` topics. Don't open Subscriptions: it shows email addresses.
5. **Amplify**: the app's deployments page (in the region where the app was created).
6. **Amazon Location**: the service page. The app calls its Places and Routes APIs directly, so there are no resources to list.
7. **Bedrock**: the model catalog page for **Nova Lite**.
8. **Polly**: the text-to-speech page, voice **Kajal**, Hindi, one sentence.

Hide the account number and your email (crop the top-right corner).

## Optional (only if the total stays under 3:00)

- **Email alert (8 s):** the alert email in the inbox, address blurred. Only a real one you received.
- Don't say "trained on SageMaker": it was never run.

## Before recording

- Reload the live site so it has the latest version.
- Record in the evening or early morning and pick a route whose selected departure shows fog on the map. Otherwise Ask Kohra will say there's no fog ahead.
- Do one test run with sound, so the browser has loaded its voices.
- Notifications off.

## After recording

1. Upload to YouTube as **Unlisted**.
2. Open the link in a signed-out (incognito) window and check it plays in 1080p.
3. Paste the link into `README.md` ("Demo video") and `docs/WRITEUP.md`.
