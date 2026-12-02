import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import type { AgentVoiceEvent } from "@shared/agentVoice";
import { createIdleAgentVoicePresence, reduceAgentVoicePresence } from "@shared/agentVoicePresence";
import { Activity, BrainCircuit, CircleDot, Network, Radio, ShieldCheck } from "lucide-react";
import { AI_AGENT_REGISTRY, AI_AGENT_IDS, type AiAgentId } from "@shared/agentRegistry";
import { AGENT_VISUAL_COLORS } from "@shared/agentVisuals";
import "./AgentGlobe.css";
import AgentMascot from "./AgentMascot";

export type AgentPresenceStatus = "idle" | "thinking" | "speaking" | "listening" | "reviewing" | "warning" | "offline";
type AgentPoint = { id: AiAgentId; latitude: number; longitude: number; color: string; lane: number };
type AgentGlobeProps = {
  statusByAgent?: Partial<Record<AiAgentId, AgentPresenceStatus>>;
  voiceEventSource?: { subscribe: (listener: (event: AgentVoiceEvent) => void) => () => void };
};
const STATUS_LABELS: Record<AgentPresenceStatus, string> = {
  idle: "Ожидает", thinking: "Думает", speaking: "Говорит", listening: "Слушает",
  reviewing: "Проверяет", warning: "Требует внимания", offline: "Не в сети",
};
const AGENT_POINTS: AgentPoint[] = [
  { id: "market", latitude: 18, longitude: -48, color: AGENT_VISUAL_COLORS.market, lane: 0 },
  { id: "strategy", latitude: 42, longitude: 8, color: AGENT_VISUAL_COLORS.strategy, lane: 1 },
  { id: "risk", latitude: -18, longitude: 58, color: AGENT_VISUAL_COLORS.risk, lane: 2 },
  { id: "critic", latitude: 8, longitude: 142, color: AGENT_VISUAL_COLORS.critic, lane: 3 },
  { id: "bull", latitude: 48, longitude: 108, color: AGENT_VISUAL_COLORS.bull, lane: 4 },
  { id: "bear", latitude: -42, longitude: 18, color: AGENT_VISUAL_COLORS.bear, lane: 5 },
  { id: "research", latitude: -24, longitude: -108, color: AGENT_VISUAL_COLORS.research, lane: 6 },
  { id: "strategy_author", latitude: 58, longitude: -142, color: AGENT_VISUAL_COLORS.strategy_author, lane: 7 },
];
const LINKS: [AiAgentId, AiAgentId][] = [
  ["market", "strategy"], ["market", "risk"], ["strategy", "critic"], ["risk", "critic"],
  ["bull", "critic"], ["bear", "critic"], ["research", "strategy"], ["strategy_author", "strategy"],
  ["critic", "strategy_author"], ["research", "market"], ["bull", "bear"],
];
const TAU = Math.PI * 2;
type ProjectedPoint = { x: number; y: number; z: number };

function project(latitude: number, longitude: number, rotation: number, radius: number, cx: number, cy: number): ProjectedPoint {
  const lat = latitude * Math.PI / 180;
  const lon = longitude * Math.PI / 180 + rotation;
  const x = Math.cos(lat) * Math.sin(lon);
  const y = Math.sin(lat);
  const z = Math.cos(lat) * Math.cos(lon);
  return { x: cx + x * radius, y: cy - y * radius, z };
}

export default function AgentGlobe({ statusByAgent: externalStatusByAgent, voiceEventSource }: AgentGlobeProps) {
  const [eventPresence, setEventPresence] = useState(createIdleAgentVoicePresence);
  useEffect(() => {
    if (!voiceEventSource) return;
    return voiceEventSource.subscribe(event => {
      setEventPresence(current => reduceAgentVoicePresence(current, event));
    });
  }, [voiceEventSource]);
  const statusByAgent: Partial<Record<AiAgentId, AgentPresenceStatus>> = externalStatusByAgent ?? eventPresence;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [selected, setSelected] = useState<AiAgentId>("critic");
  const rotationRef = useRef(-0.6);
  const selectedAgent = AI_AGENT_REGISTRY[selected];
  const agentPoints = useMemo(() => AGENT_POINTS, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ctx = context;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rotation = -0.6;
    let lastTime = 0;
    let animationFrame = 0;
    let disposed = false;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(280, rect.width);
      height = Math.max(300, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const draw = (time: number) => {
      if (disposed) return;
      const delta = lastTime ? Math.min((time - lastTime) / 1000, 0.05) : 0;
      lastTime = time;
      if (!reducedMotion) rotation = (rotation + delta * 0.075) % TAU;
      rotationRef.current = rotation;
      ctx.clearRect(0, 0, width, height);
      const radius = Math.min(width * 0.31, height * 0.39, 190);
      const cx = width * 0.5;
      const cy = height * 0.49;
      const glow = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 1.4);
      glow.addColorStop(0, "rgba(55, 105, 112, .2)");
      glow.addColorStop(0.68, "rgba(32, 70, 88, .09)");
      glow.addColorStop(1, "rgba(10, 13, 18, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, TAU);
      ctx.clip();
      const ocean = ctx.createRadialGradient(cx - radius * .35, cy - radius * .4, radius * .08, cx, cy, radius * 1.1);
      ocean.addColorStop(0, "#173d4a");
      ocean.addColorStop(.55, "#102936");
      ocean.addColorStop(1, "#09151f");
      ctx.fillStyle = ocean;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      // Spherical latitude and longitude grid.
      ctx.lineWidth = 0.7;
      ctx.strokeStyle = "rgba(111, 190, 193, .19)";
      for (let latitude = -60; latitude <= 60; latitude += 30) {
        const y = cy - Math.sin(latitude * Math.PI / 180) * radius;
        const rx = Math.cos(latitude * Math.PI / 180) * radius;
        ctx.beginPath();
        ctx.ellipse(cx, y, rx, Math.max(2, radius * .075), 0, 0, TAU);
        ctx.stroke();
      }
      for (let longitude = 0; longitude < 180; longitude += 30) {
        const angle = longitude * Math.PI / 180 + rotation;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.abs(Math.sin(angle)) * radius, radius, 0, 0, TAU);
        ctx.stroke();
      }

      // Abstract continent-like land masses, intentionally not a geographic map.
      ctx.fillStyle = "rgba(96, 165, 132, .19)";
      const landShapes = [
        [[-.68,-.18],[-.54,-.42],[-.34,-.38],[-.26,-.16],[-.4,.03],[-.55,.08]],
        [[-.25,.12],[-.08,.22],[-.05,.5],[-.19,.72],[-.31,.45]],
        [[.02,-.48],[.28,-.58],[.5,-.42],[.44,-.18],[.22,-.12],[.08,.04],[-.02,-.2]],
        [[.22,.12],[.43,.05],[.52,.26],[.38,.52],[.2,.4]],
        [[.58,-.06],[.75,-.2],[.88,-.04],[.78,.2],[.6,.16]],
      ];
      for (const shape of landShapes) {
        ctx.beginPath();
        shape.forEach(([x, y], index) => index ? ctx.lineTo(cx + x * radius, cy + y * radius) : ctx.moveTo(cx + x * radius, cy + y * radius));
        ctx.closePath();
        ctx.fill();
      }

      const projected = new Map(agentPoints.map(agent => [agent.id, project(agent.latitude, agent.longitude, rotation, radius, cx, cy)]));
      // Communication arcs and moving packets.
      for (let index = 0; index < LINKS.length; index += 1) {
        const [fromId, toId] = LINKS[index];
        const from = projected.get(fromId)!;
        const to = projected.get(toId)!;
        if (from.z < -0.18 || to.z < -0.18) continue;
        const bend = (index % 2 ? -1 : 1) * radius * (0.18 + (index % 3) * .035);
        const mx = (from.x + to.x) / 2 + bend * (-(to.y - from.y) / Math.max(radius, 1));
        const my = (from.y + to.y) / 2 + bend * ((to.x - from.x) / Math.max(radius, 1));
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.quadraticCurveTo(mx, my, to.x, to.y);
        ctx.strokeStyle = "rgba(99, 220, 205, .28)";
        ctx.lineWidth = 1;
        ctx.stroke();
        const progress = reducedMotion ? .5 : ((time / 2600 + index * .137) % 1);
        const packetX = (1-progress)*(1-progress)*from.x + 2*(1-progress)*progress*mx + progress*progress*to.x;
        const packetY = (1-progress)*(1-progress)*from.y + 2*(1-progress)*progress*my + progress*progress*to.y;
        ctx.beginPath();
        ctx.arc(packetX, packetY, 2.2, 0, TAU);
        ctx.fillStyle = "#a5f24c";
        ctx.shadowBlur = 9;
        ctx.shadowColor = "#a5f24c";
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      for (const agent of agentPoints) {
        const point = projected.get(agent.id)!;
        if (point.z < -0.18) continue;
        const isSelected = selected === agent.id;
        const nodeRadius = isSelected ? 6 : 4.2;
        ctx.globalAlpha = .45 + Math.max(0, point.z) * .55;
        ctx.beginPath();
        ctx.arc(point.x, point.y, nodeRadius * (isSelected ? 2.5 : 2), 0, TAU);
        ctx.fillStyle = agent.color;
        ctx.globalAlpha *= .15;
        ctx.fill();
        ctx.globalAlpha = .45 + Math.max(0, point.z) * .55;
        ctx.beginPath();
        ctx.arc(point.x, point.y, nodeRadius, 0, TAU);
        ctx.fillStyle = agent.color;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "rgba(7, 13, 18, .9)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, TAU);
      ctx.strokeStyle = "rgba(113, 206, 201, .46)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "rgba(229, 241, 235, .7)";
      ctx.font = "600 9px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("WOLF AI BRAIN", cx, cy + radius + 22);

      frame += 1;
      if (!reducedMotion || frame === 1) animationFrame = window.requestAnimationFrame(draw);
    };
    animationFrame = window.requestAnimationFrame(draw);
    return () => {
      disposed = true;
      observer.disconnect();
      window.cancelAnimationFrame(animationFrame);
    };
  }, [agentPoints, selected]);

  const selectFromCanvas = (event: MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const radius = Math.min(rect.width * .31, rect.height * .39, 190);
    const cx = rect.width * .5;
    const cy = rect.height * .49;
    const rotation = rotationRef.current;
    const candidates = agentPoints.map(agent => ({ agent, point: project(agent.latitude, agent.longitude, rotation, radius, cx, cy) }))
      .filter(item => item.point.z > -.05)
      .map(item => ({ ...item, distance: Math.hypot(item.point.x - x, item.point.y - y) }))
      .sort((a, b) => a.distance - b.distance);
    if (candidates[0] && candidates[0].distance < 24) setSelected(candidates[0].agent.id);
  };

  return (
    <section className="agent-globe-section" id="agent-network">
      <div className="agent-globe-heading">
        <div><div className="eyebrow">WOLF AI BRAIN · MULTI-AGENT NETWORK</div><h2>Глобус взаимодействия агентов</h2><p>Восемь специализированных ролей · коллективный анализ и обмен гипотезами</p></div>
        <span className="agent-network-mode"><span /> PAPER · LIVE OFF</span>
      </div>
      <div className="agent-globe-layout">
        <div className="agent-globe-stage">
          <div className="globe-stage-top"><span><Radio size={13} /> СХЕМА СВЯЗЕЙ</span><span>3D SPHERE</span></div>
          <canvas ref={canvasRef} onClick={selectFromCanvas} role="img" aria-label="Вращающийся трёхмерный глобус с восемью узлами AI-агентов и линиями обмена сообщениями" />
          <div className="globe-stage-legend"><span><i className="legend-dot" /> агент</span><span><i className="legend-line" /> канал сообщений</span><span><i className="legend-packet" /> пакет данных</span></div>
        </div>
        <aside className="agent-globe-side">
          <div className="agent-network-stats"><div><Network size={15} /><strong>08</strong><span>агентов</span></div><div><Activity size={15} /><strong>11</strong><span>связей в схеме</span></div><div><ShieldCheck size={15} /><strong>0</strong><span>LIVE-действий</span></div></div>
          <div className="agent-roster-title"><span>УЧАСТНИКИ СЕТИ</span><span>ВЫБЕРИТЕ АГЕНТА</span></div>
          <div className="agent-roster">
            {AI_AGENT_IDS.map(id => {
              const definition = AI_AGENT_REGISTRY[id];
              return <button key={id} className={selected === id ? "agent-roster-item selected" : "agent-roster-item"} style={{ "--agent-color": AGENT_VISUAL_COLORS[id] } as CSSProperties} onClick={() => setSelected(id)}>
                <AgentMascot agentId={id} size="sm" status={statusByAgent[id] ?? "idle"} /><span><strong>{definition.label}</strong><small>{STATUS_LABELS[statusByAgent[id] ?? "idle"]} · {definition.group.replaceAll("_", " ")}</small></span><CircleDot size={13} />
              </button>;
            })}
          </div>
          <div className="agent-focus-card" style={{ "--agent-color": AGENT_VISUAL_COLORS[selected] } as CSSProperties}>
            <div className="agent-focus-top"><AgentMascot agentId={selected} size="md" status={statusByAgent[selected] ?? "idle"} /><span>ПЕРСОНАЖ · РОЛЬ АГЕНТА</span><b>{STATUS_LABELS[statusByAgent[selected] ?? "idle"].toUpperCase()}</b></div>
            <strong>{selectedAgent.label}</strong>
            <p>{selectedAgent.responsibility}</p>
            <div className="agent-focus-safety"><ShieldCheck size={13} /> Нет доступа к ключам и исполнению ордеров</div>
          </div>
        </aside>
      </div>
      <p className="agent-globe-disclaimer">Пиксельные персонажи — визуальные аватары ролей. Статусы принимаются через statusByAgent; до подключения аудио-транспорта интерфейс показывает состояние ожидания.</p>
    </section>
  );
}
