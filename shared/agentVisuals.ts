import type { AiAgentId } from "./agentRegistry";

export type AgentVisualPalette = {
  main: string;
  shade: string;
  accent: string;
};

export const AGENT_VISUAL_PALETTES: Record<AiAgentId, AgentVisualPalette> = {
  market: { main: "#16C8F5", shade: "#087A9C", accent: "#B9F3FF" },
  strategy: { main: "#A56BFF", shade: "#6036A8", accent: "#E2CCFF" },
  risk: { main: "#35D878", shade: "#176D43", accent: "#C5FFE0" },
  critic: { main: "#F05CE5", shade: "#96358E", accent: "#FFD3FA" },
  bull: { main: "#B5EF35", shade: "#648B16", accent: "#E8FFB4" },
  bear: { main: "#FF665C", shade: "#9C3936", accent: "#FFD0CC" },
  research: { main: "#FFB547", shade: "#98601C", accent: "#FFE6B8" },
  strategy_author: { main: "#71DFFF", shade: "#287F9C", accent: "#D7F8FF" },
};

export const AGENT_VISUAL_COLORS: Record<AiAgentId, string> = Object.fromEntries(
  Object.entries(AGENT_VISUAL_PALETTES).map(([agentId, palette]) => [agentId, palette.main]),
) as Record<AiAgentId, string>;
