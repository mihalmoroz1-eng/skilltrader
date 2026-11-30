import type { CSSProperties } from "react";
import type { AiAgentId } from "@shared/agentRegistry";
import { AGENT_VISUAL_PALETTES } from "@shared/agentVisuals";
import "./AgentMascot.css";

type AgentMascotProps = {
  agentId: AiAgentId;
  size?: "sm" | "md" | "lg";
  status?: "idle" | "thinking" | "speaking" | "listening" | "reviewing" | "warning" | "offline";
};

const SPRITES: Record<AiAgentId, string[]> = {
  market: [
    "00111100","01111110","11111111","11011011",
    "11111111","01111110","00100100","01100110",
  ],
  strategy: [
    "00011000","00111100","01111110","11111111",
    "11011011","11111111","00100100","01100110",
  ],
  risk: [
    "00111100","01111110","11111111","11100111",
    "11111111","01111110","00111100","00100100",
  ],
  critic: [
    "00111100","01111110","11011011","11111111",
    "11111111","01111110","00111100","01000010",
  ],
  bull: [
    "00011000","00111100","01111110","11111111",
    "11111111","01111110","00100100","01100110",
  ],
  bear: [
    "00111100","01111110","11111111","11011011",
    "11111111","01111110","00100100","01011010",
  ],
  research: [
    "00111100","01111110","11011011","11111111",
    "11111111","01111110","00111100","01100110",
  ],
  strategy_author: [
    "00011000","00111100","01111110","11011011",
    "11111111","11111111","00111100","01000010",
  ],
};

const STATUS_LABELS = {
  idle: "Ожидает",
  thinking: "Думает",
  speaking: "Говорит",
  listening: "Слушает",
  reviewing: "Проверяет",
  warning: "Требует внимания",
  offline: "Не в сети",
} as const;

export default function AgentMascot({ agentId, size = "md", status = "idle" }: AgentMascotProps) {
  const palette = AGENT_VISUAL_PALETTES[agentId];
  const style = {
    "--mascot-main": palette.main,
    "--mascot-shade": palette.shade,
    "--mascot-accent": palette.accent,
  } as CSSProperties;

  return (
    <span className={`agent-mascot agent-mascot--${size} agent-mascot--${status}`} style={style}
      role="img" aria-label={`${agentId}: ${STATUS_LABELS[status]}`} title={STATUS_LABELS[status]}>
      <span className="agent-mascot-pixels" aria-hidden="true">
        {SPRITES[agentId].flatMap((line, y) => [...line].map((pixel, x) => (
          <i key={`${y}-${x}`} className={pixel === "1" ? ((x + y) % 5 === 0 ? "is-accent" : "is-main") : "is-empty"} />
        )))}
      </span>
      <span className="agent-mascot-status" aria-hidden="true" />
    </span>
  );
}
