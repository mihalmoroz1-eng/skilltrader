import type { MarketCandle } from "../../market-data/core/MarketDataTypes";
import { calculateATR } from "../../market-data/core/TechnicalIndicators";
import type { BacktestStrategy, StrategySignalProvider } from "./Strategy";

export type DonchianAtrConfig = {
  lookbackPeriod: number;
  atrPeriod: number;
  atrMultiplierBps: number;
  minimumStopBps: number;
  breakoutBufferBps: number;
};

/**
 * Close-confirmed Donchian breakout with a Wilder ATR stop.
 * The range excludes the signal candle. ATR is sampled at that closed signal
 * candle and the shared executor fills at the next candle open.
 */
export const donchianAtrStrategy: BacktestStrategy<DonchianAtrConfig> = {
  id: "donchian_atr",

  minimumHistory(config): number {
    validateConfig(config);
    return Math.max(config.lookbackPeriod + 2, config.atrPeriod + 2);
  },

  createSignalProvider(
    candles: readonly MarketCandle[],
    config: DonchianAtrConfig,
  ): StrategySignalProvider {
    validateConfig(config);
    const numericCandles = candles.map(candle => ({
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
      volume: Number(candle.volume),
    }));
    const atr = calculateATR(numericCandles, config.atrPeriod);

    return {
      signalAt(closedCandleIndex) {
        if (!Number.isInteger(closedCandleIndex) || closedCandleIndex < config.lookbackPeriod ||
            closedCandleIndex >= candles.length || atr[closedCandleIndex] === null) return null;

        const close = Number(candles[closedCandleIndex].close);
        if (!Number.isFinite(close) || close <= 0) return null;

        let highestHigh = Number.NEGATIVE_INFINITY;
        let lowestLow = Number.POSITIVE_INFINITY;
        const start = closedCandleIndex - config.lookbackPeriod;
        for (let index = start; index < closedCandleIndex; index += 1) {
          const high = Number(candles[index].high);
          const low = Number(candles[index].low);
          if (!Number.isFinite(high) || !Number.isFinite(low) || low <= 0 || high < low) return null;
          highestHigh = Math.max(highestHigh, high);
          lowestLow = Math.min(lowestLow, low);
        }

        const buffer = config.breakoutBufferBps / 10_000;
        if (close > highestHigh * (1 + buffer)) return "LONG";
        if (close < lowestLow * (1 - buffer)) return "SHORT";
        return null;
      },

      stopDistanceAt(closedCandleIndex, entryPrice) {
        const currentAtr = atr[closedCandleIndex];
        if (currentAtr === null || !Number.isFinite(entryPrice) || entryPrice <= 0) return null;
        const atrDistance = currentAtr * config.atrMultiplierBps / 10_000;
        const minimumDistance = entryPrice * config.minimumStopBps / 10_000;
        const distance = Math.max(atrDistance, minimumDistance);
        return Number.isFinite(distance) && distance > 0 ? distance : null;
      },
    };
  },
};

function validateConfig(config: DonchianAtrConfig): void {
  if (!Number.isSafeInteger(config.lookbackPeriod) || config.lookbackPeriod < 2 || config.lookbackPeriod > 500 ||
      !Number.isSafeInteger(config.atrPeriod) || config.atrPeriod < 2 || config.atrPeriod > 100 ||
      !Number.isSafeInteger(config.atrMultiplierBps) || config.atrMultiplierBps < 5_000 || config.atrMultiplierBps > 50_000 ||
      !Number.isSafeInteger(config.minimumStopBps) || config.minimumStopBps < 10 || config.minimumStopBps > 5_000 ||
      !Number.isSafeInteger(config.breakoutBufferBps) || config.breakoutBufferBps < 0 || config.breakoutBufferBps > 500) {
    throw new RangeError("Donchian + ATR parameters are invalid");
  }
}
