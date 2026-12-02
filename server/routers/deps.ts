import { MarketDataService } from "../market-data/services/MarketDataService";
import { BinanceSpotProvider } from "../market-data/providers/BinanceSpotProvider";
import { OkxSpotProvider } from "../market-data/providers/OkxSpotProvider";
import { BybitSpotProvider } from "../market-data/providers/BybitSpotProvider";
import { KucoinSpotProvider } from "../market-data/providers/KucoinSpotProvider";
import { HistoricalDataIngestionService } from "../historical-data/core/HistoricalDataIngestionService";
import { BinanceSpotHistoricalProvider } from "../historical-data/providers/BinanceSpotHistoricalProvider";
import { DrizzleHistoricalCandleStore } from "../historical-data/core/DrizzleHistoricalCandleStore";
import { MarketIntelligenceOrchestrator } from "../market-intelligence/core/MarketIntelligenceOrchestrator";
import { MarketIntelligenceRateLimiter } from "../market-intelligence/core/MarketIntelligenceRateLimiter";
import { BinanceUsdMFuturesProvider } from "../futures-intelligence/providers/BinanceUsdMFuturesProvider";
import { FuturesLiquidityService } from "../futures-intelligence/core/FuturesLiquidityService";
import { HistoricalOrderBookService } from "../futures-intelligence/core/HistoricalOrderBookService";
import { DrizzleHistoricalOrderBookStore } from "../futures-intelligence/core/DrizzleHistoricalOrderBookStore";
import { ResearchAgent } from "../research-agent/core/ResearchAgent";
import { StrategyFactoryAgent } from "../strategy-factory/core/StrategyFactoryAgent";
import { PaperExecutionService } from "../paper-execution/core/PaperExecutionService";
import {
  PublicSpotPaperSignalRevalidator,
  type PaperSignalMarketDataProvider,
  type PaperSignalMarketDataSource,
} from "../paper-execution/core/PaperSignalRevalidator";
import { DrizzlePaperExecutionStore } from "../paper-execution/core/DrizzlePaperExecutionStore";
import { BinanceUsdMInstrumentRulesProvider } from "../paper-execution/providers/BinanceUsdMInstrumentRulesProvider";

export const marketDataService = new MarketDataService(new BinanceSpotProvider());
export const marketDataServices = {
  binance: marketDataService,
  okx: new MarketDataService(new OkxSpotProvider()),
  bybit: new MarketDataService(new BybitSpotProvider()),
  kucoin: new MarketDataService(new KucoinSpotProvider()),
};
export const paperSignalMarketDataProvider: PaperSignalMarketDataProvider = {
  getCandles(source: PaperSignalMarketDataSource, symbol, interval, limit) {
    const serviceBySource: Record<PaperSignalMarketDataSource, MarketDataService> = {
      "binance-spot": marketDataServices.binance,
      "okx-spot": marketDataServices.okx,
      "bybit-spot": marketDataServices.bybit,
      "kucoin-spot": marketDataServices.kucoin,
    };
    return serviceBySource[source].getCandles(symbol, interval, limit);
  },
};
export const historicalDataService = new HistoricalDataIngestionService(
  new BinanceSpotHistoricalProvider(), new DrizzleHistoricalCandleStore(),
);
export const marketIntelligenceOrchestrator = new MarketIntelligenceOrchestrator();
export const futuresProvider = new BinanceUsdMFuturesProvider();
export const futuresLiquidityService = new FuturesLiquidityService(futuresProvider);
export const historicalOrderBookService = new HistoricalOrderBookService(
  futuresProvider, futuresLiquidityService, new DrizzleHistoricalOrderBookStore(),
);
export const researchAgent = new ResearchAgent();
export const strategyFactoryAgent = new StrategyFactoryAgent();
export const strategyFactoryRateLimiter = new MarketIntelligenceRateLimiter(1, 5);
export const paperExecutionService = new PaperExecutionService(
  new DrizzlePaperExecutionStore(),
  new BinanceUsdMInstrumentRulesProvider(),
  new BinanceUsdMFuturesProvider(),
  Date.now,
  new PublicSpotPaperSignalRevalidator(paperSignalMarketDataProvider),
);
