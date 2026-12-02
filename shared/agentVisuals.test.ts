import { describe, expect, it } from "vitest";
import { AI_AGENT_IDS } from "./agentRegistry";
import { AGENT_VISUAL_COLORS, AGENT_VISUAL_PALETTES } from "./agentVisuals";

describe("agent visual identity", () => {
  it("defines a complete palette for every registered agent", () => {
    expect(Object.keys(AGENT_VISUAL_PALETTES).sort()).toEqual([...AI_AGENT_IDS].sort());
  });

  it("assigns a unique primary color to every agent", () => {
    const colors = AI_AGENT_IDS.map(agentId => AGENT_VISUAL_COLORS[agentId]);
    expect(new Set(colors).size).toBe(AI_AGENT_IDS.length);
  });

  it("uses valid six-digit hex colors for all palette tones", () => {
    for (const palette of Object.values(AGENT_VISUAL_PALETTES)) {
      expect(palette.main).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(palette.shade).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(palette.accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
});
