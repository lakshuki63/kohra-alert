"use strict";
/* English / Hindi text. {name} placeholders are filled by t(key, values).
   Static page text is marked with data-i18n="key" in index.html. */

const STRINGS = {
  en: {
    title: "Kohra Alert: know when to leave",
    tagline: "IMD tells you where fog is likely. Kohra Alert tells you, on your road, when to leave.",
    nav_how: "How it works", other_lang: "हिन्दी",
    config_missing: "The app isn't connected to its forecast service yet (web/config.js has no API address).",
    plan_h: "1 · Plan your trip", from: "From", to: "To", search_ph: "Search a city, area or landmark",
    use_loc: "📍 Use my location", locating: "Finding you…", my_location: "My location",
    loc_denied: "Location permission is off. Type a place instead, or allow location in your browser settings.",
    loc_failed: "Couldn't get your location. Type a place instead.", no_places: "No matches in India",
    quick: "Quick picks:", vehicle: "Vehicle", v_bike: "🏍 Bike / scooter", v_car: "🚗 Car", v_truck: "🚚 Truck / bus",
    trip_sum: "{km} km by road · about {dur} by {veh}", veh_bike: "bike", veh_car: "car", veh_truck: "truck",
    dur: "{h} h {m} min",
    leave: "Leave", leave_now: "Now: show best time", leave_at: "At a planned time", planned: "Planned departure",
    sleep: "Sleep last night (hours)", sleep_tag: "⌚ watch", optional: "optional",
    go: "Check fog on my route", going: "Checking the fog…",
    low: "Low", moderate: "Moderate", high: "High", severe: "Severe", legend_note: "chance of dense fog (under 200 m)",
    result_h: "2 · When to leave",
    tired: "⌚ {h} h sleep: we warn you from {to} instead of {from}.",
    timeline_hint: "Each bar is a departure hour. Its height is the worst dense-fog chance you'd drive into. Tap a bar to see that trip on the map. The dashed line is the alert level; ★ is the safest hour.",
    timeline_label: "Dense-fog risk by departure hour", bar_tip: "Leave {time}: {risk} dense-fog risk",
    selected: "Leaving {time}: worst {risk}, near km {km} of {total} km", safest: "★ safest hour",
    popup: "<b>km {km}</b> · arrive {time}<br>Expect visibility: <b>{vis}</b><br>Safe speed: <b>{safe}</b><br>Dense fog (under 200 m): {dense}<br>Any fog (under 1 km): {fog}",
    sel_stop: "Visibility may drop under 50 m near km {km}. Consider stopping somewhere safe until it clears.",
    sel_safe: "Near km {km} expect {band}: safe speed {v} km/h.", stop_short: "consider stopping",
    safe_note: "Safe speeds let you stop within 75% of the forecast visibility's lower edge, because fog was thicker than forecast in about 1 in 4 foggy hours. If you can see less, slow down more.",
    band_very_dense: "under 50 m (very dense fog)", band_dense: "50–200 m (dense fog)", band_moderate: "200–500 m (moderate fog)",
    band_shallow: "500 m–1 km (shallow fog)", band_clear: "over 1 km",
    alerts_h: "3 · Get warned before you leave",
    alerts_hint: "We re-check your route every hour. If dense fog is likely within 12 hours of your usual departure, you get an email.",
    email: "Email", depart: "Daily departure", subscribe: "Alert me", subscribing: "Subscribing…",
    subscribed: "✓ Almost done: open the email from AWS and confirm it. Alerts start after that.",
    track_h: "Track record", track_hint: "Every evening we save the next day's forecast for {n} airports, then check it against the visibility they actually reported.",
    d7: "Last 7 days", d30: "Last 30 days",
    caught: "Dense-fog hours caught", caught_sub: "{a} of {b} foggy hours",
    right: "Warnings that were right", right_sub: "{a} of {b} warnings", checked: "Airport-hours checked", checked_sub: "{live} live days, {back} backfilled",
    none: "None", no_fog: "no dense fog reported", no_warn: "no warnings issued",
    track_chart: "Foggy hours and warnings per day", hits: "Fog, warned", misses: "Fog, missed", false_alarms: "Warned, no dense fog",
    track_tip: "{day}: {h} caught, {m} missed, {f} false alarms ({src})", live: "live", backfill: "backfilled",
    backfill_note: "Backfilled days are from before launch. They use today's model on the weather forecast made the day before.",
    track_empty: "No checked days yet. The first result appears about two days after launch.",
    day: "Day", source: "Source",
    how_h: "How it works",
    how1: "<b>Learn from airports.</b> Airports report real visibility, usually every 30 minutes. We matched {w} winters of those reports, from {n} North Indian airports, with the weather at that hour.",
    how2: "<b>Predict anywhere.</b> The model uses only weather and time, so it can score any point on a highway, not just airports.",
    how3: "<b>Forecast your trip.</b> For every departure hour, we work out when you reach each stretch of road and take the worst fog you'd meet.",
    recall: "Dense-fog hours caught", precision: "Warnings that were right", rule: "rule of thumb: {v}", prauc: "PR-AUC (dense fog)", prauc_fog: "PR-AUC (any fog)", chance: "chance level: {v}",
    model_note: "Tested on winter {w}, which the model never saw. {h} labelled hours in total. These scores use recorded weather; live forecasts are harder, and the track record shows how they do.",
    bt_title: "Each winter, predicted by a model that never saw it (dense fog)", bt_chance: "Chance level",
    bt_tip: "{w}: PR-AUC {a}, chance {c} · caught {r}, right {p}", table: "Show as a table",
    winter: "Winter", airports: "Airports", caught_short: "Caught", right_short: "Right",
    rel_title: "When we say 60%, does it happen 60% of the time?", rel_name: "Kohra Alert", rel_ideal: "Perfect match",
    rel_tip: "Forecast {p}: dense fog happened {o} of the time ({n} hours)", rel_head: "Forecast", rel_obs: "Happened", hours: "Hours",
    footer: "Guidance only. Always follow {imd} warnings. Weather: {om} (CC BY 4.0) · Visibility: Iowa Environmental Mesonet METAR archive · Map © OpenStreetMap contributors.",
    retry: "Try again",
    err_offline: "Can't reach Kohra Alert. Check your internet connection and try again.",
    err_weather: "The weather service isn't responding right now, so we can't give a forecast. Don't treat this as all clear. Try again in a few minutes.",
    err_busy: "Too many requests just now. Wait a few seconds and try again.",
    err_input: "Please check your details: {msg}", err_other: "Something went wrong on our side. Don't treat this as all clear. Try again shortly.",
    err_late: "We can forecast departures up to 18 hours ahead. Pick an earlier time, or check again closer to your trip.",
    err_trip: "Pick both From and To from the suggestions (or tap a quick pick).",
    err_no_route: "We couldn't find a road between these two places. Try a nearby town.",
    err_maps: "The maps service isn't responding right now. Try again in a minute, or use a quick pick.", err_track: "The track record couldn't be loaded.",
  },
  hi: {
    title: "कोहरा अलर्ट: जानिए कब निकलें",
    tagline: "IMD बताता है कोहरा कहाँ हो सकता है। कोहरा अलर्ट बताता है कि आपकी सड़क पर कब निकलना ठीक है।",
    nav_how: "यह कैसे काम करता है", other_lang: "English",
    config_missing: "ऐप अभी पूर्वानुमान सेवा से जुड़ा नहीं है (web/config.js में API पता नहीं है)।",
    plan_h: "1 · अपनी यात्रा चुनें", from: "कहाँ से", to: "कहाँ तक", search_ph: "शहर, इलाक़ा या जगह खोजें",
    use_loc: "📍 मेरी लोकेशन", locating: "आपकी लोकेशन ढूँढ रहे हैं…", my_location: "मेरी लोकेशन",
    loc_denied: "लोकेशन की अनुमति बंद है। जगह का नाम लिखें, या ब्राउज़र सेटिंग में लोकेशन चालू करें।",
    loc_failed: "आपकी लोकेशन नहीं मिल सकी। जगह का नाम लिखें।", no_places: "भारत में कोई जगह नहीं मिली",
    quick: "जल्दी चुनें:", vehicle: "वाहन", v_bike: "🏍 बाइक / स्कूटर", v_car: "🚗 कार", v_truck: "🚚 ट्रक / बस",
    trip_sum: "सड़क से {km} किमी · {veh} से लगभग {dur}", veh_bike: "बाइक", veh_car: "कार", veh_truck: "ट्रक",
    dur: "{h} घंटे {m} मिनट",
    leave: "निकलना", leave_now: "अभी: सबसे अच्छा समय दिखाएँ", leave_at: "तय समय पर", planned: "निकलने का समय",
    sleep: "कल रात की नींद (घंटे)", sleep_tag: "⌚ घड़ी", optional: "ज़रूरी नहीं",
    go: "मेरे रास्ते का कोहरा देखें", going: "कोहरा देख रहे हैं…",
    low: "कम", moderate: "मध्यम", high: "ज़्यादा", severe: "बहुत ज़्यादा", legend_note: "घने कोहरे की संभावना (200 मीटर से कम)",
    result_h: "2 · कब निकलें",
    tired: "⌚ {h} घंटे की नींद: हम {from} की जगह {to} पर ही चेतावनी देंगे।",
    timeline_hint: "हर पट्टी निकलने का एक घंटा है। ऊँचाई बताती है कि रास्ते में घने कोहरे की सबसे ज़्यादा संभावना कितनी है। पट्टी पर टैप करें और नक्शे पर यात्रा देखें। टूटी रेखा चेतावनी का स्तर है; ★ सबसे सुरक्षित घंटा है।",
    timeline_label: "निकलने के घंटे के हिसाब से घने कोहरे का ख़तरा", bar_tip: "{time} निकलें: घने कोहरे की संभावना {risk}",
    selected: "{time} निकलने पर: सबसे ज़्यादा {risk}, {total} में से {km} किमी के पास", safest: "★ सबसे सुरक्षित घंटा",
    popup: "<b>{km} किमी</b> · पहुँचने का समय {time}<br>संभावित दृश्यता: <b>{vis}</b><br>सुरक्षित रफ़्तार: <b>{safe}</b><br>घना कोहरा (200 मीटर से कम): {dense}<br>कोई भी कोहरा (1 किमी से कम): {fog}",
    sel_stop: "{km} किमी के पास दृश्यता 50 मीटर से कम हो सकती है। कोहरा छँटने तक किसी सुरक्षित जगह रुकने पर विचार करें।",
    sel_safe: "{km} किमी के पास दृश्यता {band} रह सकती है: सुरक्षित रफ़्तार {v} किमी/घंटा।", stop_short: "रुकने पर विचार करें",
    safe_note: "सुरक्षित रफ़्तार ऐसी है कि आप अनुमानित दृश्यता की निचली सीमा के 75% में रुक सकें, क्योंकि लगभग हर 4 में से 1 कोहरे वाले घंटे में कोहरा अनुमान से ज़्यादा घना था। कम दिखे तो और धीमे चलें।",
    band_very_dense: "50 मीटर से कम (बहुत घना कोहरा)", band_dense: "50–200 मीटर (घना कोहरा)", band_moderate: "200–500 मीटर (मध्यम कोहरा)",
    band_shallow: "500 मीटर–1 किमी (हल्का कोहरा)", band_clear: "1 किमी से ज़्यादा",
    alerts_h: "3 · निकलने से पहले चेतावनी पाएँ",
    alerts_hint: "हम हर घंटे आपका रास्ता जाँचते हैं। आपके निकलने के समय से 12 घंटे पहले तक घने कोहरे की संभावना हुई तो आपको ईमेल मिलेगा।",
    email: "ईमेल", depart: "रोज़ निकलने का समय", subscribe: "मुझे चेतावनी दें", subscribing: "जोड़ रहे हैं…",
    subscribed: "✓ बस एक कदम और: AWS का ईमेल खोलकर पुष्टि करें। उसके बाद चेतावनी शुरू होगी।",
    track_h: "हमारा रिकॉर्ड", track_hint: "हर शाम हम {n} हवाई अड्डों के लिए अगले दिन का पूर्वानुमान सहेजते हैं, फिर उसे वहाँ दर्ज असली दृश्यता से मिलाते हैं।",
    d7: "पिछले 7 दिन", d30: "पिछले 30 दिन",
    caught: "घने कोहरे के घंटे पकड़े", caught_sub: "{b} में से {a} घंटे",
    right: "सही निकली चेतावनियाँ", right_sub: "{b} में से {a} चेतावनियाँ", checked: "जाँचे गए घंटे (सभी हवाई अड्डे)", checked_sub: "{live} लाइव दिन, {back} पुराने दिन",
    none: "कोई नहीं", no_fog: "घना कोहरा दर्ज नहीं हुआ", no_warn: "कोई चेतावनी नहीं दी गई",
    track_chart: "हर दिन कोहरे के घंटे और चेतावनियाँ", hits: "कोहरा, चेतावनी दी", misses: "कोहरा, चूक गए", false_alarms: "चेतावनी दी, घना कोहरा नहीं",
    track_tip: "{day}: {h} पकड़े, {m} चूके, {f} ग़लत चेतावनी ({src})", live: "लाइव", backfill: "पुराना डेटा",
    backfill_note: "पुराने दिन लॉन्च से पहले के हैं। इनमें आज का मॉडल एक दिन पहले के मौसम पूर्वानुमान पर चलाया गया है।",
    track_empty: "अभी कोई दिन जाँचा नहीं गया। पहला नतीजा लॉन्च के लगभग दो दिन बाद दिखेगा।",
    day: "दिन", source: "स्रोत",
    how_h: "यह कैसे काम करता है",
    how1: "<b>हवाई अड्डों से सीखना।</b> हवाई अड्डे आम तौर पर हर 30 मिनट में असली दृश्यता बताते हैं। हमने उत्तर भारत के {n} हवाई अड्डों की {w} सर्दियों की रिपोर्ट को उसी घंटे के मौसम से मिलाया।",
    how2: "<b>कहीं भी अनुमान।</b> मॉडल सिर्फ़ मौसम और समय देखता है, इसलिए वह हाईवे की किसी भी जगह का अनुमान लगा सकता है।",
    how3: "<b>आपकी यात्रा।</b> निकलने के हर घंटे के लिए हम देखते हैं कि आप सड़क के हर हिस्से पर कब पहुँचेंगे और सबसे ज़्यादा कोहरा कहाँ मिलेगा।",
    recall: "घने कोहरे के घंटे पकड़े", precision: "सही निकली चेतावनियाँ", rule: "सामान्य नियम: {v}", prauc: "PR-AUC (घना कोहरा)", prauc_fog: "PR-AUC (कोई भी कोहरा)", chance: "संयोग का स्तर: {v}",
    model_note: "{w} की सर्दी पर जाँचा गया, जिसे मॉडल ने पहले नहीं देखा था। कुल {h} घंटों का डेटा। ये अंक दर्ज मौसम पर हैं; लाइव पूर्वानुमान ज़्यादा कठिन है, और उसका नतीजा हमारे रिकॉर्ड में दिखता है।",
    bt_title: "हर सर्दी का अनुमान, उस मॉडल से जिसने उसे नहीं देखा (घना कोहरा)", bt_chance: "संयोग का स्तर",
    bt_tip: "{w}: PR-AUC {a}, संयोग {c} · पकड़े {r}, सही {p}", table: "तालिका में देखें",
    winter: "सर्दी", airports: "हवाई अड्डे", caught_short: "पकड़े", right_short: "सही",
    rel_title: "जब हम 60% कहते हैं, तो क्या 60% बार ऐसा होता है?", rel_name: "कोहरा अलर्ट", rel_ideal: "बिल्कुल सही",
    rel_tip: "अनुमान {p}: असल में {o} बार घना कोहरा हुआ ({n} घंटे)", rel_head: "अनुमान", rel_obs: "असल में", hours: "घंटे",
    footer: "यह सिर्फ़ मार्गदर्शन है। हमेशा {imd} की चेतावनी मानें। मौसम: {om} (CC BY 4.0) · दृश्यता: Iowa Environmental Mesonet METAR संग्रह · नक्शा © OpenStreetMap योगदानकर्ता।",
    retry: "फिर कोशिश करें",
    err_offline: "कोहरा अलर्ट से संपर्क नहीं हो पा रहा। इंटरनेट देखें और फिर कोशिश करें।",
    err_weather: "मौसम सेवा अभी जवाब नहीं दे रही, इसलिए पूर्वानुमान नहीं मिल सका। इसका मतलब यह नहीं कि रास्ता साफ़ है। कुछ मिनट बाद फिर कोशिश करें।",
    err_busy: "अभी बहुत ज़्यादा अनुरोध हैं। कुछ सेकंड रुककर फिर कोशिश करें।",
    err_input: "कृपया जानकारी जाँचें: {msg}", err_other: "हमारी तरफ़ कुछ गड़बड़ हुई। इसका मतलब यह नहीं कि रास्ता साफ़ है। थोड़ी देर में फिर कोशिश करें।",
    err_late: "हम सिर्फ़ अगले 18 घंटों के अंदर निकलने का पूर्वानुमान दे सकते हैं। पहले का समय चुनें, या यात्रा के क़रीब फिर देखें।",
    err_trip: "सुझावों में से 'कहाँ से' और 'कहाँ तक' दोनों चुनें (या जल्दी चुनें वाला रास्ता टैप करें)।",
    err_no_route: "इन दो जगहों के बीच सड़क का रास्ता नहीं मिला। पास का कोई शहर चुनकर देखें।",
    err_maps: "नक्शा सेवा अभी जवाब नहीं दे रही। एक मिनट बाद फिर कोशिश करें, या जल्दी चुनें वाला रास्ता लें।", err_track: "रिकॉर्ड लोड नहीं हो सका।",
    routes: {
      "yamuna-expressway": "यमुना एक्सप्रेसवे (ग्रेटर नोएडा → आगरा)",
      "agra-lucknow-expressway": "आगरा–लखनऊ एक्सप्रेसवे",
      "delhi-chandigarh": "दिल्ली → चंडीगढ़ (NH44)",
      "delhi-jaipur": "दिल्ली → जयपुर (NH48)",
      "delhi-amritsar": "दिल्ली → अमृतसर (NH44)",
      "lucknow-varanasi": "लखनऊ → वाराणसी",
    },
  },
};

let lang = "en";
try {
  lang = localStorage.getItem("kohra-lang") || (navigator.language.startsWith("hi") ? "hi" : "en");
} catch (_) { /* storage blocked: start in English */ }
if (!STRINGS[lang]) lang = "en";

const t = (key, vals = {}) =>
  (STRINGS[lang][key] ?? STRINGS.en[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vals[k] ?? "");
const routeName = (id, fallback) => STRINGS[lang].routes?.[id] ?? fallback;
const locale = () => (lang === "hi" ? "hi-IN" : "en-IN");

function applyLanguage() {
  document.documentElement.lang = lang;
  document.title = t("title");
  document.querySelectorAll("[data-i18n]").forEach((n) => { n.textContent = t(n.dataset.i18n); });
  document.querySelectorAll("[data-i18n-ph]").forEach((n) => { n.placeholder = t(n.dataset.i18nPh); });
}

function setLanguage(next) {
  lang = next;
  try { localStorage.setItem("kohra-lang", next); } catch (_) { /* not saved, still works */ }
  applyLanguage();
}
