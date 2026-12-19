# Optional features

A feature never edits core files except one line in each of these places:

| Where | The one line |
|---|---|
| `web/index.html` | its name in `window.KOHRA_FEATURES = [ ... ]` (one per line, alphabetical) |
| `src/handlers.py` | `from kohra import <feature>  # noqa: F401` in the "Feature routes" block (only if it has API routes) |
| `template.yaml` | its own resources/IAM/env vars inside its own comment blocks (only if it needs AWS resources) |

## Web: `web/features/<name>.js` and `web/features/<name>.i18n.js`

Both are loaded after the app, in list order. Wrap code in an IIFE; don't add globals.

```js
// <name>.i18n.js: strings for both languages
Kohra.i18n({ en: { ak_title: "Ask Kohra" }, hi: { ak_title: "कोहरा से पूछें" } });

// <name>.js
(() => {
  const box = document.getElementById("plan-extras");   // or ride-extras, how-extras, home-extras
  const el = document.createElement("section");
  el.className = "panel";
  box.appendChild(el);
  const render = () => { el.innerHTML = ""; /* build with t("ak_title") */ };
  Kohra.on("forecast", (result) => render());
  Kohra.on("lang", render);
  render();
})();
```

Prefix string keys and CSS classes with a short feature tag (`ak_`, `.ak-`) so nothing collides.
For CSS, add `web/features/<name>.css` and inject it from your JS with a `<link>`.
Use `data-i18n="key"` on static nodes and they re-translate on language switch.

**Events** (`Kohra.on(name, fn)`, returns an unsubscribe function):

| Event | Payload |
|---|---|
| `forecast` | the `/forecast` result, after it is shown (also after a ride re-route) |
| `view` | `"home"`, `"plan"` or `"how"` |
| `lang` | `"en"` or `"hi"` |
| `ride:start` | `{ sim, vehicle, result }` |
| `ride:position` | `{ lat, lon, speed, km, sim, offRoute, accuracy, at, heading }` (speed km/h or null, km along route, `at` = ride clock "YYYY-MM-DDTHH:MM" IST, heading in degrees) |
| `ride:fogzone` | `{ zone, inside, km, aheadKm }` when the next fog zone changes or you enter/leave it; `zone` null = clear |
| `ride:arrive` | `{ km, sim }` |
| `ride:end` | `{ km, sim, arrived }` |
| `profile` | the saved profile `{ name, vehicle, family, lang }` (features/profile.js) |
| `departure` | `{ index, time }` when the selected departure changes (timeline tap or new forecast) |
| `ride:warning` | `{ kind: "approach" \| "enter" \| "leave" \| "pullover", zone, km }` each warning Ride Mode gives |
| `pullover:plan` | a `/pullover` answer to show (the co-pilot's find_safe_stop) |
| `copilot:share` | a Safe Arrival `/trip` answer made by the co-pilot (safe-arrival adopts it while riding) |
| `copilot:action` | every co-pilot action from `/ask` (`places`, `emergency`, `routes`, ...): copilot-here and safest-route draw them |
| `copilot:waypoint` | the stop the rider accepted before dense fog (copilot-ride) |
| `ask:listening` | `true` / `false` when Ask Kohra's mic opens or closes |
| `ask:answer` | `{ text, moving }` each Ask Kohra answer |

**State** (read-only, always current): `Kohra.state.result`, `.trip`, `.selected`, `.lang`, `.view`, `.riding`.
**API:** `await Kohra.api("/path")` (GET) or `Kohra.api("/path", body)` (POST); throws `AppError` with `.text`.
**Re-plan:** `Kohra.replan("YYYY-MM-DDTHH:MM")` runs the forecast again for leaving at that time (IST) and shows it.
**Routes:** `Kohra.setRoute(n)` forecasts road route n of `POST /routes/compare` (0 = usual); `Kohra.routeBody()` is the trip body; `Kohra.map()` the plan map, `Kohra.rideMap()` the ride map.
**Ride hold:** set `Kohra.rideHold = true` to pause a demo ride while you wait for the rider (copilot-ride's yes/no).
**Ask Kohra:** `Kohra.askKohra.listen()` / `.ask(text)` / `.moving()`; `Kohra.copilotHere.here()` is the position sent with each `/ask`.

**Speech:** never call `speechSynthesis` yourself. `Kohra.speak(text, { priority: "warning" | "answer", lang, tag })` queues it (web/speech.js): one voice at a time, warnings first. `Kohra.speech.cancel(tag)` drops only your own lines.

Ride Mode is hands-free while moving: anything in `#ride-extras` must not need a tap while the vehicle moves.

## API: `src/kohra/<feature>.py`

```python
from kohra import routes

@routes.route("POST", "/ask", feature="ask-kohra")
def ask(req):            # req.body, req.query, req.params, req.event
    return {"answer": "..."}   # 200; or return (status, dict); raise ValueError -> 400
```

No template change is needed for a new path: the API has a `/{proxy+}` catch-all (GET and POST).
`FEATURES` env var (stack parameter `Features`, default `*`) switches features on. `GET /features` lists them.
Tests go in `tests/test_<feature>.py`. Run the dev server on its own port per worktree:
`python scripts/dev_server.py --port 8001`.
