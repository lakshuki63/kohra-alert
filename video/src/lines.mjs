// Voice lines. start = when the line begins in its video (s), end = end of its scene (s).
// captions = how the line is split into on-screen caption chunks (must join back to `text`).
export const lines = [
  {
    id: "s2", video: "intro", lang: "en-IN", rate: "95%", start: 4.0, end: 9,
    text: "At five in the morning, fog can drop visibility to fifty metres in minutes.",
    ssml: 'At five in the morning,<break time="200ms"/> fog can drop visibility to fifty metres in minutes.',
    captions: ["At five in the morning,", "fog can drop visibility to fifty metres in minutes."],
  },
  {
    id: "s3", video: "intro", lang: "en-IN", rate: "105%", start: 9.0, end: 14,
    text: "In 2022, fog and mist caused over thirty-four thousand road accidents in India.",
    ssml: 'In twenty twenty-two,<break time="100ms"/> fog and mist caused over thirty-four thousand road accidents in India.',
    captions: ["In 2022, fog and mist caused", "over thirty-four thousand road accidents in India."],
  },
  {
    id: "s4", video: "intro", lang: "en-IN", rate: "128%", start: 13.95, end: 21,
    text: "Ravi drives a dairy van to Agra every morning. He knows fog is likely. But when should he leave, and how fast can he go?",
    ssml: 'Ravi drives a dairy van to Agra every morning. He knows fog is likely. But when should he leave, and how fast can he go?',
    captions: ["Ravi drives a dairy van to Agra every morning.", "He knows fog is likely.", "But when should he leave, and how fast can he go?"],
  },
  {
    id: "s5", video: "intro", lang: "en-IN", rate: "95%", start: 21.3, end: 26,
    text: "Kohra Alert answers that, for his road.",
    ssml: 'Kohra Alert answers that,<break time="200ms"/> for his road.',
    captions: ["Kohra Alert answers that, for his road."],
  },
  {
    id: "s6", video: "intro", lang: "hi-IN", rate: "95%", start: 26.4, end: 30,
    text: "कोहरे में, सही समय पर निकलें।",
    ssml: 'कोहरे में,<break time="200ms"/> सही समय पर निकलें।',
    captions: ["कोहरे में, सही समय पर निकलें।"],
  },
  {
    id: "outro", video: "outro", lang: "en-IN", rate: "95%", start: 1.2, end: 10,
    text: "Kohra Alert. See the fog on your road before you leave.",
    ssml: 'Kohra Alert.<break time="300ms"/> See the fog on your road before you leave.',
    captions: ["Kohra Alert.", "See the fog on your road before you leave."],
  },
];


// ---- Full 3-minute video narration. start/end are relative to the section; the
// section offsets live in src/timeline.json and scripts/voice.mjs adds them.
const L = (id, section, start, end, text, ssml, captions, rate = "97%") =>
  ({ id, video: "full", section, lang: "en-IN", rate, start, end, text, ssml, captions });
lines.push(
  L("p1", "problem", 0.4, 5.6, "Today's fog warnings cover a whole district, for a whole day.",
    'Today\'s fog warnings cover a whole district,<break time="100ms"/> for a whole day.',
    ["Today's fog warnings cover a whole district, for a whole day."]),
  L("p2", "problem", 5.8, 15, "But Ravi needs to know: if he leaves at five, will he hit dense fog? Where? How fast can he go? Is nine better?",
    'But Ravi needs to know:<break time="150ms"/> if he leaves at five, will he hit dense fog?<break time="200ms"/> Where?<break time="200ms"/> How fast can he go?<break time="200ms"/> Is nine better?',
    ["But Ravi needs to know: if he leaves at five, will he hit dense fog?", "Where?", "How fast can he go?", "Is nine better?"], "104%"),
  L("p3", "problem", 15.1, 20, "Nothing answers that for his road, his vehicle, his hour.",
    'Nothing answers that<break time="150ms"/> for his road,<break time="80ms"/> his vehicle,<break time="80ms"/> his hour.',
    ["Nothing answers that for his road, his vehicle, his hour."]),
  L("h1", "how", 0.3, 5, "Highways have no visibility sensors. Airports do, every thirty minutes.",
    'Highways have no visibility sensors.<break time="200ms"/> Airports do,<break time="80ms"/> every thirty minutes.',
    ["Highways have no visibility sensors.", "Airports do, every thirty minutes."], "106%"),
  L("h2", "how", 5.1, 11, "So four XGBoost models learn fog from sixteen winters of airport reports, using weather alone.",
    'So four <sub alias="X G Boost">XGBoost</sub> models learn fog from sixteen winters of airport reports,<break time="100ms"/> using weather alone.',
    ["So four XGBoost models learn fog from sixteen winters", "of airport reports, using weather alone."], "106%"),
  L("h3", "how", 11.1, 17.5, "Forecasts exist for every point, so Kohra Alert scores every ten kilometres of your road, at the hour you'll reach it.",
    'Forecasts exist for every point,<break time="100ms"/> so Kohra Alert scores every ten kilometres of your road,<break time="80ms"/> at the hour you\'ll reach it.',
    ["Forecasts exist for every point, so Kohra Alert scores", "every ten kilometres of your road, at the hour you'll reach it."], "106%"),
  L("h4", "how", 17.6, 22, "Then it turns visibility into a safe speed: one you can stop within.",
    'Then it turns visibility into a safe speed:<break time="150ms"/> one you can stop within.',
    ["Then it turns visibility into a safe speed: one you can stop within."], "106%"),
  // demo: starts are relative to the demo segment named in `seg` (resolved in voice.mjs)
  { ...L("d1", "demo", 0.3, 0, "Ravi picks his road and his bike. Kohra Alert checks every stretch, and plans a safe stop until the fog clears.",
    'Ravi picks his road and his bike.<break time="150ms"/> Kohra Alert checks every stretch,<break time="80ms"/> and plans a safe stop until the fog clears.',
    ["Ravi picks his road and his bike.", "Kohra Alert checks every stretch, and plans a safe stop until the fog clears."], "100%"), seg: "plan" },
  { ...L("d2", "demo", 0.1, 0, "Or he can just ask.", "Or he can just ask.", ["Or he can just ask."]), seg: "ask1" },
  { ...L("q1", "demo", 1.5, 0, "When should I leave?", "When should I leave?", ["“When should I leave?”"], "100%"), seg: "ask1", question: true },
  { ...L("d3", "demo", 0.15, 0, "Ride Mode talks him through the road.", "Ride Mode talks him through the road.", ["Ride Mode talks him through the road."], "105%"), seg: "ride" },
  { ...L("d4", "demo", 0.2, 0, "It warns ten, five and two kilometres before the fog, with a safe speed for his vehicle.",
    'It warns ten,<break time="60ms"/> five<break time="60ms"/> and two kilometres before the fog,<break time="80ms"/> with a safe speed for his vehicle.',
    ["It warns ten, five and two kilometres before the fog,", "with a safe speed for his vehicle."], "102%"), seg: "fast" },
  { ...L("q2", "demo", 0.5, 0, "Where does the fog start?", "Where does the fog start?", ["“Where does the fog start?”"], "100%"), seg: "ask2", question: true },
  { ...L("q3", "demo", 0.4, 0, "Where can I stop?", "Where can I stop?", ["“Where can I stop?”"], "100%"), seg: "ask3", question: true },
  { ...L("d5", "demo", 0.2, 0, "In trouble, one tap on SOS shares his location and offers to call 112.",
    'In trouble,<break time="80ms"/> one tap on <say-as interpret-as="characters">SOS</say-as> shares his location and offers to call one one two.',
    ["In trouble, one tap on SOS shares his location and offers to call 112."], "100%"), seg: "sos" },
  { ...L("d6", "demo", 0.3, 0, "His family gets the live trip by email, and can see he's in dense fog right now.",
    'His family gets the live trip by email,<break time="80ms"/> and can see he\'s in dense fog right now.',
    ["His family gets the live trip by email,", "and can see he's in dense fog right now."], "100%"), seg: "email" },
  L("a1", "arch", 0.4, 18, "It all runs on AWS. Amplify serves the app. API Gateway and Lambda score the model. Amazon Location finds the road, DynamoDB caches it, and Bedrock with Polly answers out loud. Every hour, EventBridge re-checks saved trips, and SNS emails the driver and family.",
    'It all runs on <say-as interpret-as="characters">AWS</say-as>.<break time="150ms"/> Amplify serves the app.<break time="80ms"/> <say-as interpret-as="characters">API</say-as> Gateway and Lambda score the model.<break time="80ms"/> Amazon Location finds the road,<break time="60ms"/> DynamoDB caches it,<break time="60ms"/> and Bedrock with Polly answers out loud.<break time="150ms"/> Every hour,<break time="60ms"/> EventBridge re-checks saved trips,<break time="60ms"/> and <say-as interpret-as="characters">SNS</say-as> emails the driver and family.',
    ["It all runs on AWS. Amplify serves the app.", "API Gateway and Lambda score the model.", "Amazon Location finds the road, DynamoDB caches it,", "and Bedrock with Polly answers out loud.", "Every hour, EventBridge re-checks saved trips,", "and SNS emails the driver and family."], "112%"),
  L("r1", "results", 0.4, 12, "Tested on a winter it never saw, it warned for 93 of every 100 dense-fog hours. On live forecasts it's 41, and the app shows that openly.",
    'Tested on a winter it never saw,<break time="80ms"/> it warned for ninety-three of every hundred dense fog hours.<break time="200ms"/> On live forecasts it\'s forty-one,<break time="80ms"/> and the app shows that openly.',
    ["Tested on a winter it never saw,", "it warned for 93 of every 100 dense-fog hours.", "On live forecasts it's 41, and the app shows that openly."], "103%"),
);
