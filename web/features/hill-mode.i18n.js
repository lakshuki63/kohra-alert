// Hill Mode strings (black ice and snow on mountain roads)
Kohra.i18n({
  en: {
    hm_title: "Hill Mode: black ice and snow",
    hm_badge: "rule-based, not ML",
    hm_loading: "Checking black ice and snow on the hill stretches…",
    hm_failed: "Hill check unavailable right now.",
    hm_quick: "Hill routes:",
    hm_times: "Black ice by departure time",
    hm_lg_low: "Ice: low",
    hm_lg_med: "Ice: medium",
    hm_lg_high: "Ice: high",
    hm_lg_snow: "Snow",
    hm_best: "Safest start for ice: {time}",
    hm_leave: "Leaving {time}",
    hm_lvl_0: "no ice",
    hm_lvl_1: "low",
    hm_lvl_2: "medium",
    hm_lvl_3: "high",
    hm_snow_1: "snow lying",
    hm_snow_2: "snowfall",
    hm_cell: "{time}: ice {lvl}{snow}",
    hm_elev: "Highest point on the route about {m} m.",
    hm_rules:
      "How this works: rule-based, not ML. A stretch above 1200 m, or at 3 °C or colder, is checked hour by hour with Open-Meteo forecasts. " +
      "Black ice needs the road (ground temperature) or air at 1 °C or colder plus moisture: rain or snow in the last 12 h, melting snow, or a dew point within 2 °C. " +
      "A clear, calm night or early morning raises the level. Snow: snowfall within 2 h of when you pass, or snow lying. " +
      "Black ice is invisible: treat this as a warning, not a promise. Always check HP Police / district advisories and road status.",
    hm_popup: "km {km} · {elev} m · ice {lvl}{snow}{place}",
    hm_ride_ice: "Black ice possible from km {km}",
    hm_ride_snow: "Snow on the road from km {km}",
    hm_ride_clear: "Hill Mode: no ice or snow expected ahead",
    hm_v_ice: "Black ice possible ahead. Slow down, no sudden braking.",
    hm_v_snow: "Snow ahead. Slow down, low gear, no sudden braking.",
  },
  hi: {
    hm_title: "पहाड़ी मोड: ब्लैक आइस और बर्फ़",
    hm_badge: "नियम-आधारित, ML नहीं",
    hm_loading: "पहाड़ी हिस्सों पर ब्लैक आइस और बर्फ़ की जाँच हो रही है…",
    hm_failed: "पहाड़ी जाँच अभी उपलब्ध नहीं है।",
    hm_quick: "पहाड़ी रास्ते:",
    hm_times: "निकलने के समय के हिसाब से ब्लैक आइस",
    hm_lg_low: "बर्फ़ीली सड़क: कम",
    hm_lg_med: "बर्फ़ीली सड़क: मध्यम",
    hm_lg_high: "बर्फ़ीली सड़क: ज़्यादा",
    hm_lg_snow: "बर्फ़",
    hm_best: "बर्फ़ के हिसाब से सबसे सुरक्षित समय: {time}",
    hm_leave: "{time} निकलने पर",
    hm_lvl_0: "कोई ख़तरा नहीं",
    hm_lvl_1: "कम",
    hm_lvl_2: "मध्यम",
    hm_lvl_3: "ज़्यादा",
    hm_snow_1: "बर्फ़ जमी है",
    hm_snow_2: "बर्फ़बारी",
    hm_cell: "{time}: ब्लैक आइस {lvl}{snow}",
    hm_elev: "रास्ते का सबसे ऊँचा हिस्सा लगभग {m} मीटर।",
    hm_rules:
      "यह कैसे काम करता है: नियम-आधारित, ML नहीं। 1200 मीटर से ऊँचे या 3 °C या उससे ठंडे हिस्सों को Open-Meteo पूर्वानुमान से हर घंटे जाँचा जाता है। " +
      "ब्लैक आइस के लिए सड़क (ज़मीन का तापमान) या हवा 1 °C या उससे ठंडी हो और नमी हो: पिछले 12 घंटों में बारिश या बर्फ़, पिघलती बर्फ़, या ओस बिंदु 2 °C के अंदर। " +
      "साफ़ और शांत रात या सुबह में ख़तरा बढ़ जाता है। बर्फ़: आपके गुज़रने के 2 घंटे के अंदर बर्फ़बारी, या सड़क किनारे जमी बर्फ़। " +
      "ब्लैक आइस दिखती नहीं: इसे चेतावनी मानें, गारंटी नहीं। हमेशा HP पुलिस / ज़िला प्रशासन की एडवाइज़री और सड़क की स्थिति देखें।",
    hm_popup: "{km} किमी · {elev} मीटर · ब्लैक आइस {lvl}{snow}{place}",
    hm_ride_ice: "{km} किमी से ब्लैक आइस संभव",
    hm_ride_snow: "{km} किमी से सड़क पर बर्फ़",
    hm_ride_clear: "पहाड़ी मोड: आगे बर्फ़ या ब्लैक आइस की संभावना नहीं",
    hm_v_ice: "आगे ब्लैक आइस हो सकती है। धीरे चलें, अचानक ब्रेक न लगाएँ।",
    hm_v_snow: "आगे बर्फ़ है। धीरे चलें, छोटे गियर में रहें, अचानक ब्रेक न लगाएँ।",
  },
});
