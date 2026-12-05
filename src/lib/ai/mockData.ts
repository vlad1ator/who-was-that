// Canned voice notes for mock mode. They let the whole flow run without any API keys.

export const MOCK_TOGETHER_TRANSCRIPTS = [
  "This is Priya, she's building voice agents for clinics in San Francisco. I'll introduce her to two hospital buyers by Wednesday, and she'll send me the beta link.",
  "Okay, Marcus from Foothill Ventures, he invests in mobility and climate. I'll send him the World Stop deck tomorrow, and he'll intro me to his partner who covers EV.",
  "Dana runs EV charging partnerships at VoltGrid in San Jose. She'll check if they have pilot budget this quarter, and I'll send her our one-pager on Monday.",
  "Leo, a hacker from Oakland building MCP servers for robots. We said we'll team up at the next hackathon, and he'll send me his repo.",
  "Sofia, head of product at a fintech in Palo Alto, hiring AI product managers. She'll share the job description, I'll send my resume this week.",
];

export const MOCK_PRIVATE_TRANSCRIPTS = [
  "Really strong, she's ahead on voice for healthcare. Top priority, intro by Wednesday, maybe an advisor.",
  "Investor, warm, follow up Monday with the deck. Priority one.",
  "Nice guy, early, no clear fit right now. Low priority.",
];

let togetherIdx = 0;
let privateIdx = 0;

export function nextMockTranscript(mode: "together" | "private"): string {
  if (mode === "private") {
    const t = MOCK_PRIVATE_TRANSCRIPTS[privateIdx % MOCK_PRIVATE_TRANSCRIPTS.length];
    privateIdx++;
    return t;
  }
  const t = MOCK_TOGETHER_TRANSCRIPTS[togetherIdx % MOCK_TOGETHER_TRANSCRIPTS.length];
  togetherIdx++;
  return t;
}
