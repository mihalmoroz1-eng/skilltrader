import { systemRouter } from "./_core/systemRouter";
import { router } from "./_core/trpc";
import { authRouter } from "./routers/auth";
import { mfaRouter } from "./routers/mfa";
import { agentBrainRouter, agentDecisionsRouter } from "./routers/agentControl";
import { paperRouter } from "./routers/paper";
import { strategyFactoryRouter } from "./routers/strategyFactory";
import { researchAgentRouter } from "./routers/researchAgent";
import { futuresIntelligenceRouter } from "./routers/futuresIntelligence";
import { backtestingRouter } from "./routers/backtesting";
import { historicalDataRouter } from "./routers/historicalData";
import { marketDataRouter } from "./routers/marketData";
import { marketIntelligenceRouter } from "./routers/marketIntelligence";
import { traderAssistantRouter } from "./routers/traderAssistant";

export const appRouter = router({
  // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: authRouter,
  mfa: mfaRouter,
  agentDecisions: agentDecisionsRouter,
  agentBrain: agentBrainRouter,
  paper: paperRouter,
  strategyFactory: strategyFactoryRouter,
  researchAgent: researchAgentRouter,
  futuresIntelligence: futuresIntelligenceRouter,
  backtesting: backtestingRouter,
  historicalData: historicalDataRouter,
  marketData: marketDataRouter,
  marketIntelligence: marketIntelligenceRouter,
  traderAssistant: traderAssistantRouter,

  // TODO: add feature routers here, e.g.
  // todo: router({
  //   list: protectedProcedure.query(({ ctx }) =>
  //     db.getUserTodos(ctx.user.id)
  //   ),
  // }),
});

export type AppRouter = typeof appRouter;
