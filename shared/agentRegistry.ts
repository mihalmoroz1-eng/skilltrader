import { MARKET_INTELLIGENCE_PROMPT_VERSION } from "./marketIntelligence";
import { RESEARCH_AGENT_PROMPT_VERSION } from "./researchAgent";
import { STRATEGY_FACTORY_PROMPT_VERSION } from "./strategyFactory";

export const AI_AGENT_IDS = [
  "market",
  "strategy",
  "risk",
  "critic",
  "bull",
  "bear",
  "research",
  "strategy_author",
] as const;

export type AiAgentId = (typeof AI_AGENT_IDS)[number];
export type MarketIntelligenceAgentId = Exclude<AiAgentId, "research" | "strategy_author">;
export type MarketIntelligenceWorkerId = Exclude<MarketIntelligenceAgentId, "critic">;

type AgentDefinition = {
  label: string;
  responsibility: string;
  group: "market_intelligence" | "research" | "strategy_factory";
  invocation: "required" | "optional";
  promptVersion: string;
  inputScope:
    | "spot_closed_candles_and_indicators"
    | "market_facts_and_core_outputs"
    | "public_spot_and_futures_facts"
    | "owner_strategy_brief";
  outputContract: string;
  maxModelCallsPerRun: number;
  maxCompletionTokens: number;
  timeoutMs: number;
  maxRetries: 0;
  toolsAllowed: false;
  privateAccountDataAllowed: false;
  exchangeDataAccess: "public_read_only";
  tradeSignalAuthority: false;
  paperMutationAuthority: false;
  liveExecutionAuthority: false;
};

const sharedMarketLimits = {
  maxModelCallsPerRun: 1,
  maxCompletionTokens: 180,
  timeoutMs: 20_000,
  maxRetries: 0,
  toolsAllowed: false,
  privateAccountDataAllowed: false,
  exchangeDataAccess: "public_read_only",
  tradeSignalAuthority: false,
  paperMutationAuthority: false,
  liveExecutionAuthority: false,
} as const;

const marketPromptVersion = MARKET_INTELLIGENCE_PROMPT_VERSION;

export const AI_AGENT_REGISTRY = {
  market: {
    ...sharedMarketLimits,
    label: "Market Agent",
    responsibility: "Classify descriptive market regime and momentum from server-calculated Spot facts.",
    group: "market_intelligence",
    invocation: "required",
    promptVersion: marketPromptVersion,
    inputScope: "spot_closed_candles_and_indicators",
    outputContract: "marketAgentOutputSchema",
  },
  strategy: {
    ...sharedMarketLimits,
    label: "Strategy Context Agent",
    responsibility: "Classify technical context without generating a strategy or trade parameters.",
    group: "market_intelligence",
    invocation: "required",
    promptVersion: marketPromptVersion,
    inputScope: "spot_closed_candles_and_indicators",
    outputContract: "strategyAgentOutputSchema",
  },
  risk: {
    ...sharedMarketLimits,
    label: "Risk Context Agent",
    responsibility: "Classify technical volatility evidence; deterministic risk code remains authoritative.",
    group: "market_intelligence",
    invocation: "required",
    promptVersion: marketPromptVersion,
    inputScope: "spot_closed_candles_and_indicators",
    outputContract: "riskAgentOutputSchema",
  },
  critic: {
    ...sharedMarketLimits,
    label: "Critic Agent",
    responsibility: "Check core outputs and the full two-stage Bull/Bear debate against canonical server facts.",
    group: "market_intelligence",
    invocation: "required",
    promptVersion: marketPromptVersion,
    inputScope: "market_facts_and_core_outputs",
    outputContract: "criticAgentOutputSchema",
  },
  bull: {
    ...sharedMarketLimits,
    maxModelCallsPerRun: 2,
    label: "Bull Case Agent",
    responsibility: "Produce an evidence-bounded bullish hypothesis and rebuttal using only approved evidence.",
    group: "market_intelligence",
    invocation: "optional",
    promptVersion: marketPromptVersion,
    inputScope: "spot_closed_candles_and_indicators",
    outputContract: "bullCaseAgentOutputSchema",
  },
  bear: {
    ...sharedMarketLimits,
    maxModelCallsPerRun: 2,
    label: "Bear Case Agent",
    responsibility: "Produce an evidence-bounded bearish hypothesis and rebuttal using only approved evidence.",
    group: "market_intelligence",
    invocation: "optional",
    promptVersion: marketPromptVersion,
    inputScope: "spot_closed_candles_and_indicators",
    outputContract: "bearCaseAgentOutputSchema",
  },
  research: {
    ...sharedMarketLimits,
    label: "Research Agent",
    responsibility: "Review aligned public Spot and USD-M Futures facts using a server evidence allow-list.",
    group: "research",
    invocation: "required",
    promptVersion: RESEARCH_AGENT_PROMPT_VERSION,
    inputScope: "public_spot_and_futures_facts",
    outputContract: "researchAgentOutputSchema",
    maxCompletionTokens: 220,
  },
  strategy_author: {
    ...sharedMarketLimits,
    label: "Strategy Author Agent",
    responsibility: "Propose a bounded strategy hypothesis using only the server-owned deterministic strategy templates.",
    group: "strategy_factory",
    invocation: "optional",
    promptVersion: STRATEGY_FACTORY_PROMPT_VERSION,
    inputScope: "owner_strategy_brief",
    outputContract: "strategySpecSchema",
    maxCompletionTokens: 420,
    timeoutMs: 30_000,
  },
} as const satisfies Record<AiAgentId, AgentDefinition>;

export type AgentRegistryEntry = (typeof AI_AGENT_REGISTRY)[AiAgentId];

export const MARKET_INTELLIGENCE_CORE_AGENT_IDS = [
  "market",
  "strategy",
  "risk",
  "critic",
] as const satisfies readonly MarketIntelligenceAgentId[];

export const MARKET_INTELLIGENCE_DEBATE_AGENT_IDS = [
  "bull",
  "bear",
] as const satisfies readonly MarketIntelligenceAgentId[];

export const MARKET_INTELLIGENCE_MAX_MODEL_CALLS = 8;

export type MarketIntelligenceCallPlan = {
  agentIds: readonly MarketIntelligenceAgentId[];
  modelCallBudget: number;
  maxRetries: 0;
};

export function createMarketIntelligenceCallPlan(
  includeBullBearDebate = false,
): MarketIntelligenceCallPlan {
  const agentIds = includeBullBearDebate
    ? [...MARKET_INTELLIGENCE_CORE_AGENT_IDS.slice(0, 3), ...MARKET_INTELLIGENCE_DEBATE_AGENT_IDS, "critic"] as const
    : MARKET_INTELLIGENCE_CORE_AGENT_IDS;

  const modelCallBudget = agentIds.reduce(
    (total, agentId) => total + AI_AGENT_REGISTRY[agentId].maxModelCallsPerRun,
    0,
  );

  if (modelCallBudget > MARKET_INTELLIGENCE_MAX_MODEL_CALLS) {
    throw new Error("Market Intelligence call plan exceeds the configured model-call budget");
  }

  return {
    agentIds,
    modelCallBudget,
    maxRetries: 0,
  };
}

export function getAgentRegistryEntry(agentId: AiAgentId): AgentRegistryEntry {
  return AI_AGENT_REGISTRY[agentId];
}
