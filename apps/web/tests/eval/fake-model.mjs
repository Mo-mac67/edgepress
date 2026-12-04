// Eval self-test only (tests/eval/run.mjs --model --fake): answers OpenAI chat requests with a recorded mockup
// answer, so the model part of the eval runs end to end without a key. Its scores mean nothing.
const ANSWER = {
  pageTitle: "Eval page",
  design: { brand: "#212529", accent: "#ffc800", bg: "#ffffff", ink: "#212529", fontPair: "modern", radius: "soft", headerStyle: "dark" },
  site: { brandName: "Eval", menu: ["Home", "About", "Contact"], headerButton: "", headerLayout: "inline", topBar: "", footer: { style: "dark", columns: [], social: [] } },
  sections: [
    { type: "hero", data: { title: "Welcome to our studio", subtitle: "It's nice to meet you" } },
    { type: "cards", data: { title: "Services", items: [{ title: "E-Commerce", text: "Lorem ipsum" }, { title: "Responsive Design", text: "Lorem ipsum" }] } },
    { type: "cta", data: { title: "Contact us", subtitle: "Send a message" } },
  ],
  services: [],
  notes: [],
};
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input?.url ?? String(input);
  if (url.startsWith("https://api.openai.com/v1/chat/completions")) {
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(ANSWER) } }], usage: { prompt_tokens: 1000, completion_tokens: 300 } }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return real(input, init);
};
