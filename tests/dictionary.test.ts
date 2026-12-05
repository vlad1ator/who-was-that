import { describe, expect, it } from "vitest";
import { correctTranscript, KEYTERMS } from "@/lib/config/owner";

describe("accent dictionary", () => {
  it.each([
    ["I'll send him the worse stop deck", "I'll send him the WorthStop deck"],
    ["the worst stop app", "the WorthStop app"],
    ["World Stop and worth stop", "WorthStop and WorthStop"],
    ["I run eye house in Palo Alto", "I run AI House in Palo Alto"],
    ["a i house community", "AI House community"],
    ["he worked at ansropic", "he worked at Anthropic"],
    ["an tropic and Entropic", "Anthropic and Anthropic"],
    ["meet in Auckland next week", "meet in Oakland next week"],
    ["polo alto and palo auto", "Palo Alto and Palo Alto"],
    ["an expert from shop if i", "an expert from Shopify"],
  ])("%s", (heard, fixed) => {
    expect(correctTranscript(heard)).toBe(fixed);
  });

  it("leaves normal words alone", () => {
    const s = "It was worth it, stop by the house, the AI agent will top up the fund.";
    expect(correctTranscript(s)).toBe(s);
  });

  it("asks Deepgram for the new words", () => {
    for (const w of ["Oakland", "Shopify", "WorthStop", "Anthropic"]) expect(KEYTERMS).toContain(w);
  });
});
