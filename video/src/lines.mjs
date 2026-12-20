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
