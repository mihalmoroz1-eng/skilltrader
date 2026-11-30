import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BrainCircuit, Database, Play, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { MARKET_DATA_INTERVALS } from "@shared/marketData";
import "./HistoricalBacktestPanel.css";

const ACCEPTANCE_POLICY_STATUS_LABELS: Record<string, string> = {
  screening_passed: "Фильтр пройден",
  screening_failed: "Фильтр не пройден",
  insufficient_evidence: "Недостаточно данных",
};
const ACCEPTANCE_CHECK_LABELS: Record<string, string> = {
  oos_trade_count: "Количество OOS-сделок",
  oos_window_count: "Независимые OOS-окна",
  median_oos_return: "Медианная OOS-доходность",
  positive_oos_windows: "Положительные OOS-окна",
  worst_oos_drawdown: "Худшая OOS-просадка",
  cost_stress: "Стресс издержек",
  monte_carlo: "Monte Carlo на OOS-сделках",
  parameter_variant_profitability: "Положительные варианты параметров",
  parameter_variant_drawdown: "Просадка вариантов параметров",
};
const ACCEPTANCE_CHECK_STATUS_LABELS: Record<string, string> = {
  passed: "Пройдено",
  failed: "Не пройдено",
  insufficient: "Недостаточно данных",
};

const OFFLINE_MODE = import.meta.env.VITE_APP_MODE === "android-demo";
const INTERVAL_OPTIONS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
type MarketInterval = (typeof MARKET_DATA_INTERVALS)[number];

function utcDateInput(daysAgo = 0): string {
  return new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
}
function money(value: number): string {
  return Number.isFinite(value)
    ? value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}
function safeError(error: unknown): string {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  if (code === "UNAUTHORIZED") return "Требуется авторизованная сессия.";
  if (code === "TOO_MANY_REQUESTS") return "Лимит запросов достигнут. Подождите перед повтором.";
  if (code === "BAD_REQUEST") return "Проверьте символ, интервал и временной диапазон.";
  if (code === "SERVICE_UNAVAILABLE") return "Историческое хранилище временно недоступно.";
  return "Операция не завершена. Проверьте доступность базы данных и источника.";
}

export default function HistoricalBacktestPanel() {
  const auth = trpc.auth.me.useQuery(undefined, {
    enabled: !OFFLINE_MODE, retry: false, staleTime: 30_000, refetchOnWindowFocus: false,
  });
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setInterval] = useState<MarketInterval>("1h");
  const [startDate, setStartDate] = useState(() => utcDateInput(30));
  const [endDate, setEndDate] = useState(() => utcDateInput());
  const [queryEnabled, setQueryEnabled] = useState(false);
  const [startingCapital, setStartingCapital] = useState("10000");
  const [riskBps, setRiskBps] = useState("50");
  const [stopLossBps, setStopLossBps] = useState("200");
  const [takeProfitBps, setTakeProfitBps] = useState("400");
  const [allowShort, setAllowShort] = useState(false);
  const [strategy, setStrategy] = useState<"ema_crossover" | "rsi_mean_reversion" | "macd_momentum" | "breakout" | "donchian_atr">("ema_crossover");
  const [fastEmaPeriod, setFastEmaPeriod] = useState("20");
  const [slowEmaPeriod, setSlowEmaPeriod] = useState("50");
  const [rsiPeriod, setRsiPeriod] = useState("14");
  const [rsiOversoldLevel, setRsiOversoldLevel] = useState("30");
  const [rsiOverboughtLevel, setRsiOverboughtLevel] = useState("70");
  const [macdFastPeriod, setMacdFastPeriod] = useState("12");
  const [macdSlowPeriod, setMacdSlowPeriod] = useState("26");
  const [macdSignalPeriod, setMacdSignalPeriod] = useState("9");
  const [breakoutLookbackPeriod, setBreakoutLookbackPeriod] = useState("20");
  const [breakoutBufferBps, setBreakoutBufferBps] = useState("10");
  const [donchianLookbackPeriod, setDonchianLookbackPeriod] = useState("20");
  const [donchianAtrPeriod, setDonchianAtrPeriod] = useState("14");
  const [donchianAtrMultiplierBps, setDonchianAtrMultiplierBps] = useState("20000");
  const [donchianMinimumStopBps, setDonchianMinimumStopBps] = useState("150");
  const [donchianBreakoutBufferBps, setDonchianBreakoutBufferBps] = useState("10");
  const [strategyObjective, setStrategyObjective] = useState("Найди устойчивую трендовую или пробойную гипотезу с умеренной частотой сделок и контролем просадки. Нужна проверяемая стратегия, а не обещание доходности.");

  const startTime = Date.parse(`${startDate}T00:00:00.000Z`);
  const endTime = Date.parse(`${endDate}T23:59:59.999Z`);
  const rangeValid = Number.isFinite(startTime) && Number.isFinite(endTime) &&
    endTime > startTime && endTime - startTime <= 366 * 86_400_000 &&
    /^[A-Z0-9]{2,20}$/.test(symbol.trim().toUpperCase());
  const rangeInput = useMemo(() => ({
    symbol: symbol.trim().toUpperCase(),
    interval,
    startTime: Number.isFinite(startTime) ? startTime : 0,
    endTime: Number.isFinite(endTime) ? endTime : 0,
    limit: 50_001,
  }), [symbol, interval, startTime, endTime]);

  const candles = trpc.historicalData.candles.useQuery(rangeInput, {
    enabled: !OFFLINE_MODE && !!auth.data && queryEnabled && rangeValid,
    retry: false, refetchOnWindowFocus: false, staleTime: 0,
  });
  const ingest = trpc.historicalData.ingest.useMutation({
    onSuccess: () => setQueryEnabled(true),
  });
  const backtest = trpc.backtesting.run.useMutation();
  const strategyFactory = trpc.strategyFactory.propose.useMutation();
  const strategyEvaluation = trpc.strategyFactory.evaluate.useMutation();

  useEffect(() => {
    setQueryEnabled(false);
    ingest.reset();
    backtest.reset();
    strategyFactory.reset();
    strategyEvaluation.reset();
  }, [symbol, interval, startDate, endDate, strategy, rsiPeriod, rsiOversoldLevel, rsiOverboughtLevel, macdFastPeriod, macdSlowPeriod, macdSignalPeriod, breakoutLookbackPeriod, breakoutBufferBps, donchianLookbackPeriod, donchianAtrPeriod, donchianAtrMultiplierBps, donchianMinimumStopBps, donchianBreakoutBufferBps, fastEmaPeriod, slowEmaPeriod]);

  const loadedCandles = candles.data ?? [];
  const canBacktest = rangeValid && loadedCandles.length > 0 && loadedCandles.length <= 50_000 &&
    Number.isFinite(Number(startingCapital)) && Number(startingCapital) >= 1 && Number(startingCapital) <= 1_000_000_000 &&
    Number.isInteger(Number(riskBps)) && Number(riskBps) >= 1 && Number(riskBps) <= 1_000 &&
    Number.isInteger(Number(stopLossBps)) && Number(stopLossBps) >= 10 && Number(stopLossBps) <= 5_000 &&
    Number.isInteger(Number(takeProfitBps)) && Number(takeProfitBps) >= 10 && Number(takeProfitBps) <= 10_000 &&
    Number(riskBps) < Number(stopLossBps) &&
    (strategy !== "ema_crossover" || (Number.isInteger(Number(fastEmaPeriod)) && Number(fastEmaPeriod) >= 2 && Number(fastEmaPeriod) <= 100 && Number.isInteger(Number(slowEmaPeriod)) && Number(slowEmaPeriod) > Number(fastEmaPeriod) && Number(slowEmaPeriod) <= 300)) &&
    (strategy !== "macd_momentum" || (Number.isInteger(Number(macdFastPeriod)) && Number(macdFastPeriod) >= 2 && Number(macdFastPeriod) <= 100 && Number.isInteger(Number(macdSlowPeriod)) && Number(macdSlowPeriod) > Number(macdFastPeriod) && Number(macdSlowPeriod) <= 300 && Number.isInteger(Number(macdSignalPeriod)) && Number(macdSignalPeriod) >= 2 && Number(macdSignalPeriod) <= 100)) &&
    (strategy !== "rsi_mean_reversion" || (Number.isInteger(Number(rsiPeriod)) && Number(rsiPeriod) >= 2 && Number(rsiPeriod) <= 100 &&
      Number.isInteger(Number(rsiOversoldLevel)) && Number(rsiOversoldLevel) >= 5 && Number(rsiOversoldLevel) <= 45 &&
      Number.isInteger(Number(rsiOverboughtLevel)) && Number(rsiOverboughtLevel) >= 55 && Number(rsiOverboughtLevel) <= 95 &&
      Number(rsiOverboughtLevel) - Number(rsiOversoldLevel) >= 10)) &&
    (strategy !== "breakout" || (Number.isInteger(Number(breakoutLookbackPeriod)) && Number(breakoutLookbackPeriod) >= 2 && Number(breakoutLookbackPeriod) <= 500 &&
      Number.isInteger(Number(breakoutBufferBps)) && Number(breakoutBufferBps) >= 0 && Number(breakoutBufferBps) <= 500)) &&
    (strategy !== "donchian_atr" || (
      Number.isInteger(Number(donchianLookbackPeriod)) && Number(donchianLookbackPeriod) >= 2 && Number(donchianLookbackPeriod) <= 500 &&
      Number.isInteger(Number(donchianAtrPeriod)) && Number(donchianAtrPeriod) >= 2 && Number(donchianAtrPeriod) <= 100 &&
      Number.isInteger(Number(donchianAtrMultiplierBps)) && Number(donchianAtrMultiplierBps) >= 5000 && Number(donchianAtrMultiplierBps) <= 50000 &&
      Number.isInteger(Number(donchianMinimumStopBps)) && Number(donchianMinimumStopBps) > Number(riskBps) && Number(donchianMinimumStopBps) <= 5000 &&
      Number.isInteger(Number(donchianBreakoutBufferBps)) && Number(donchianBreakoutBufferBps) >= 0 && Number(donchianBreakoutBufferBps) <= 500));

  const requestStrategyDraft = () => {
    if (!rangeValid || strategyObjective.trim().length < 20) return;
    strategyFactory.mutate({
      objective: strategyObjective.trim(),
      symbol: symbol.trim().toUpperCase(),
      interval,
      allowedStrategies: ["ema_crossover", "rsi_mean_reversion", "macd_momentum", "breakout", "donchian_atr"],
    });
  };

  const applyStrategyDraft = () => {
    const spec = strategyFactory.data?.spec;
    if (!spec) return;
    setStrategy(spec.strategyId);
    const parameters = spec.parameters;
    if (spec.strategyId === "ema_crossover") {
      if (parameters.fastEmaPeriod !== null) setFastEmaPeriod(String(parameters.fastEmaPeriod));
      if (parameters.slowEmaPeriod !== null) setSlowEmaPeriod(String(parameters.slowEmaPeriod));
    } else if (spec.strategyId === "rsi_mean_reversion") {
      if (parameters.rsiPeriod !== null) setRsiPeriod(String(parameters.rsiPeriod));
      if (parameters.rsiOversoldLevel !== null) setRsiOversoldLevel(String(parameters.rsiOversoldLevel));
      if (parameters.rsiOverboughtLevel !== null) setRsiOverboughtLevel(String(parameters.rsiOverboughtLevel));
    } else if (spec.strategyId === "macd_momentum") {
      if (parameters.macdFastPeriod !== null) setMacdFastPeriod(String(parameters.macdFastPeriod));
      if (parameters.macdSlowPeriod !== null) setMacdSlowPeriod(String(parameters.macdSlowPeriod));
      if (parameters.macdSignalPeriod !== null) setMacdSignalPeriod(String(parameters.macdSignalPeriod));
    } else if (spec.strategyId === "breakout") {
      if (parameters.breakoutLookbackPeriod !== null) setBreakoutLookbackPeriod(String(parameters.breakoutLookbackPeriod));
      if (parameters.breakoutBufferBps !== null) setBreakoutBufferBps(String(parameters.breakoutBufferBps));
    } else if (spec.strategyId === "donchian_atr") {
      if (parameters.donchianLookbackPeriod !== null) setDonchianLookbackPeriod(String(parameters.donchianLookbackPeriod));
      if (parameters.donchianAtrPeriod !== null) setDonchianAtrPeriod(String(parameters.donchianAtrPeriod));
      if (parameters.donchianAtrMultiplierBps !== null) setDonchianAtrMultiplierBps(String(parameters.donchianAtrMultiplierBps));
      if (parameters.donchianMinimumStopBps !== null) setDonchianMinimumStopBps(String(parameters.donchianMinimumStopBps));
      if (parameters.donchianBreakoutBufferBps !== null) setDonchianBreakoutBufferBps(String(parameters.donchianBreakoutBufferBps));
    }
    backtest.reset();
  };

  const runStrategyEvaluation = () => {
    const spec = strategyFactory.data?.spec;
    if (!spec || !canBacktest || loadedCandles.length < 800) return;
    strategyEvaluation.mutate({
      spec,
      execution: {
        symbol: symbol.trim().toUpperCase(),
        interval,
        startTime,
        endTime,
        startingCapital: Number(startingCapital),
        riskBps: Number(riskBps),
        stopLossBps: Number(stopLossBps),
        takeProfitBps: Number(takeProfitBps),
        feeBps: 5,
        slippageBps: 5,
        allowShort,
      },
      walkForward: {
        trainingCandles: 500,
        validationCandles: 100,
        stepCandles: 100,
        windowCount: 3,
      },
    });
  };

  const startIngestion = () => {
    setQueryEnabled(false);
    ingest.mutate({
      symbol: symbol.trim().toUpperCase(), interval, startTime, endTime, pageLimit: 1000,
    });
  };
  const loadStoredCandles = () => {
    if (rangeValid) setQueryEnabled(true);
  };
  const runBacktest = () => {
    if (!canBacktest) return;
    backtest.mutate({
      symbol: symbol.trim().toUpperCase(), interval, startTime, endTime,
      startingCapital: Number(startingCapital), riskBps: Number(riskBps),
      stopLossBps: Number(stopLossBps), takeProfitBps: Number(takeProfitBps),
      feeBps: 5, slippageBps: 5, fastEmaPeriod: Number(fastEmaPeriod), slowEmaPeriod: Number(slowEmaPeriod), allowShort,
      strategy, rsiPeriod: Number(rsiPeriod), rsiOversoldLevel: Number(rsiOversoldLevel), rsiOverboughtLevel: Number(rsiOverboughtLevel),
      macdFastPeriod: Number(macdFastPeriod), macdSlowPeriod: Number(macdSlowPeriod), macdSignalPeriod: Number(macdSignalPeriod),
      breakoutLookbackPeriod: Number(breakoutLookbackPeriod), breakoutBufferBps: Number(breakoutBufferBps),
      donchianLookbackPeriod: Number(donchianLookbackPeriod), donchianAtrPeriod: Number(donchianAtrPeriod),
      donchianAtrMultiplierBps: Number(donchianAtrMultiplierBps), donchianMinimumStopBps: Number(donchianMinimumStopBps),
      donchianBreakoutBufferBps: Number(donchianBreakoutBufferBps),
    });
  };

  if (OFFLINE_MODE) {
    return (
      <section className="panel history-backtest-panel" id="historical-backtesting">
        <div className="history-panel-heading"><div><div className="eyebrow">HISTORICAL DATA · BACKTEST</div><h2>История рынка и тестирование</h2></div><span className="history-mode-tag">OFFLINE APK</span></div>
        <p className="history-note">Серверное историческое хранилище недоступно в автономной Android-сборке. Демо-симуляция работает отдельно.</p>
      </section>
    );
  }

  return (
    <section className="panel history-backtest-panel" id="historical-backtesting" aria-labelledby="history-backtest-title">
      <div className="history-panel-heading">
        <div><div className="eyebrow">HISTORICAL DATA · BACKTEST</div><h2 id="history-backtest-title">Исторические данные и тестирование</h2><p>Публичные свечи Binance Spot → хранилище → детерминированный backtest.</p></div>
        <span className="history-mode-tag"><ShieldCheck size={13} /> RESEARCH ONLY</span>
      </div>
      <div className="history-safety-note"><ShieldCheck size={14} /> Результаты предназначены для исследования. Они не создают сигналы или ордера и не разрешают LIVE-исполнение.</div>

      {auth.isLoading && <p className="history-note">Проверка авторизованной сессии…</p>}
      {auth.isError && <p className="history-error">Не удалось проверить авторизацию. Запросы к источнику не запускались.</p>}
      {!auth.isLoading && !auth.isError && !auth.data && <p className="history-note">Для исторического хранилища требуется авторизованная сессия.</p>}

      {auth.data && (
        <>
          <div className="history-controls">
            <label>Символ
              <input value={symbol} onChange={event => setSymbol(event.target.value.toUpperCase())} maxLength={20} placeholder="BTCUSDT" />
            </label>
            <label>Интервал
              <select value={interval} onChange={event => setInterval(event.target.value as MarketInterval)}>
                {INTERVAL_OPTIONS.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label>Начало (UTC)<input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} /></label>
            <label>Конец (UTC)<input type="date" value={endDate} onChange={event => setEndDate(event.target.value)} /></label>
          </div>
          {!rangeValid && <p className="history-error">Укажите корректный диапазон до 366 дней и символ из 2–20 латинских букв или цифр.</p>}
          <div className="history-actions">
            <button type="button" onClick={startIngestion} disabled={!rangeValid || ingest.isPending}>
              <Database size={14} /> {ingest.isPending ? "Загрузка страниц…" : "Загрузить Binance в хранилище"}
            </button>
            <button type="button" className="history-secondary" onClick={loadStoredCandles} disabled={!rangeValid || candles.isFetching}>
              <RefreshCw size={14} /> Читать из хранилища
            </button>
          </div>
          {ingest.error && <p className="history-error">{safeError(ingest.error)}</p>}
          {ingest.data && (
            <div className="history-ingest-result" role="status">
              <strong>Загрузка завершена · {ingest.data.candlesStored.toLocaleString("ru-RU")} свечей</strong>
              <span>{ingest.data.pagesFetched} страниц · источник {ingest.data.source} · пропусков: {ingest.data.quality.gaps.length}</span>
              <span>{ingest.data.quality.complete ? "Диапазон прошёл проверку полноты" : "Диапазон неполный: проверьте границы и пропуски"}</span>
            </div>
          )}
          {candles.isFetching && <p className="history-note">Чтение исторических свечей…</p>}
          {candles.error && <p className="history-error">{safeError(candles.error)}</p>}
          {candles.data && (
            <div className="history-stored-result">
              <div><strong>{loadedCandles.length.toLocaleString("ru-RU")}</strong><span>свечей в хранилище</span></div>
              <div><strong>{loadedCandles.length > 0 ? new Date(loadedCandles[0].openTime).toLocaleDateString("ru-RU") : "—"}</strong><span>первая свеча</span></div>
              <div><strong>{loadedCandles.length > 0 ? new Date(loadedCandles[loadedCandles.length - 1].openTime).toLocaleDateString("ru-RU") : "—"}</strong><span>последняя свеча</span></div>
              {loadedCandles.length > 50_000 && <span className="history-warning"><AlertTriangle size={13} /> Свыше лимита backtest (50 000)</span>}
            </div>
          )}

          <div className="history-backtest-divider" />
          <div className="history-backtest-subheading">
            <div><div className="eyebrow">AI STRATEGY FACTORY</div><h3><BrainCircuit size={17} /> ИИ-конструктор стратегий</h3></div>
            <span>1 draft · no execution authority</span>
          </div>
          <div className="history-ai-factory">
            <p>AI Strategy Author предлагает гипотезу в рамках четырёх встроенных шаблонов. Генерируемый текст не исполняется как код.</p>
            <label>Задача для ИИ
              <textarea
                value={strategyObjective}
                onChange={event => setStrategyObjective(event.target.value)}
                maxLength={600}
                rows={3}
                placeholder="Опишите, какую рыночную гипотезу нужно исследовать…"
              />
            </label>
            <div className="history-actions">
              <button type="button" onClick={requestStrategyDraft}
                disabled={!rangeValid || strategyObjective.trim().length < 20 || strategyFactory.isPending}>
                <Sparkles size={14} /> {strategyFactory.isPending ? "Формирование черновика…" : "Создать стратегию с ИИ"}
              </button>
            </div>
            {strategyFactory.error && <p className="history-error">{safeError(strategyFactory.error)}</p>}
            {strategyFactory.data && (
              <div className="history-ai-proposal" role="status">
                <div className="history-result-heading">
                  <strong>{strategyFactory.data.spec.name}</strong>
                  <span>DRAFT · {strategyFactory.data.spec.strategyId}</span>
                </div>
                <p>{strategyFactory.data.spec.hypothesis}</p>
                <div className="history-ai-logic">
                  <div><span>Вход</span>{strategyFactory.data.spec.entryLogic}</div>
                  <div><span>Выход</span>{strategyFactory.data.spec.exitLogic}</div>
                </div>
                <div className="history-ai-parameters">
                  {Object.entries(strategyFactory.data.spec.parameters)
                    .filter((entry): entry is [string, number] => typeof entry[1] === "number")
                    .map(([key, value]) => <span key={key}>{key}: <strong>{value}</strong></span>)}
                </div>
                <div className="history-result-foot">
                  Model: {strategyFactory.data.provenance.model} · Prompt: {strategyFactory.data.provenance.promptVersion}
                  · Calls: {strategyFactory.data.modelCallCount} · Digest: {strategyFactory.data.provenance.specDigest.slice(0, 12)}
                </div>
                <ul className="history-ai-warnings">
                  {strategyFactory.data.warnings.map(item => <li key={item}>{item}</li>)}
                </ul>
                <button type="button" className="history-backtest-run" onClick={applyStrategyDraft}>
                  Применить параметры к Backtest
                </button>
                <button type="button" className="history-backtest-run" onClick={runStrategyEvaluation}
                  disabled={!canBacktest || loadedCandles.length < 800 || strategyEvaluation.isPending}>
                  <ShieldCheck size={14} /> {strategyEvaluation.isPending ? "OOS / Monte Carlo анализ…" : "Запустить полную OOS-оценку"}
                </button>
                {loadedCandles.length < 800 && <p className="history-note">Для трёх непересекающихся OOS-окон и периода обучения требуется минимум 800 непрерывных свечей.</p>}
                {strategyEvaluation.error && <p className="history-error">{safeError(strategyEvaluation.error)}</p>}
                {strategyEvaluation.data && (
                  <div className="history-ai-evaluation">
                    <div className="history-result-heading">
                      <strong>Исследовательская оценка · {strategyEvaluation.data.researchAssessment.status.toUpperCase()}</strong>
                      <span>Run {strategyEvaluation.data.runId.slice(0, 12)}</span>
                    </div>
                    <section className="history-ai-acceptance-policy" aria-label="Предзаданная политика оценки стратегии">
                      <div className="history-ai-acceptance-heading">
                        <strong>Предзаданная политика · {ACCEPTANCE_POLICY_STATUS_LABELS[strategyEvaluation.data.acceptancePolicy.status] ?? strategyEvaluation.data.acceptancePolicy.status}</strong>
                        <span>{strategyEvaluation.data.acceptancePolicy.version}</span>
                      </div>
                      <div className="history-ai-acceptance-checks">
                        {strategyEvaluation.data.acceptancePolicy.checks.map(check => (
                          <article className="history-ai-acceptance-check" data-state={check.status} key={check.key}>
                            <div>
                              <strong>{ACCEPTANCE_CHECK_LABELS[check.key] ?? check.key}</strong>
                              <span>{ACCEPTANCE_CHECK_STATUS_LABELS[check.status] ?? check.status}</span>
                            </div>
                            <p>
                              Факт: {check.observed === null ? "—" : check.unit === "trades"
                                ? check.observed.toLocaleString("ru-RU")
                                : check.unit === "windows"
                                  ? check.observed.toLocaleString("ru-RU")
                                  : `${check.observed.toFixed(2)}%`}
                              {" · "}порог: {check.threshold}
                            </p>
                            <small>{check.reason}</small>
                          </article>
                        ))}
                      </div>
                      <p>{strategyEvaluation.data.acceptancePolicy.disclaimer}</p>
                    </section>
                    <div className="history-metrics">
                      <div><span>Базовая доходность</span><strong>{money(strategyEvaluation.data.baseline.returnPct)}%</strong></div>
                      <div><span>Базовая просадка</span><strong>{money(strategyEvaluation.data.baseline.maxDrawdownPct)}%</strong></div>
                      <div><span>Медиана OOS</span><strong>{money(strategyEvaluation.data.walkForward.metrics.medianValidationReturnPct)}%</strong></div>
                      <div><span>Положительные окна OOS</span><strong>{strategyEvaluation.data.walkForward.metrics.positiveValidationWindows}/{strategyEvaluation.data.walkForward.metrics.windowCount}</strong></div>
                      <div><span>Худшая просадка OOS</span><strong>{money(strategyEvaluation.data.walkForward.metrics.worstValidationDrawdownPct)}%</strong></div>
                      <div><span>Преимущество к risk-matched B&H</span><strong>{money(strategyEvaluation.data.benchmark.comparison.excessReturnVsRiskMatchedPctPoints)} п.п.</strong></div>
                    </div>
                    <div className="history-ai-cost-table">
                      <strong>Чувствительность к издержкам</strong>
                      <div className="history-ai-parameters">
                        {strategyEvaluation.data.costSensitivity.scenarios.map(item => (
                          <span key={item.multiplier}>
                            {item.multiplier}× · медиана OOS {item.medianOutOfSampleReturnPct.toFixed(2)}%
                          </span>
                        ))}
                      </div>
                      <p>
                        Худшая просадка OOS при максимальных издержках: {strategyEvaluation.data.costSensitivity.scenarios[2].worstOutOfSampleDrawdownPct.toFixed(2)}%
                        · сделок 1×: {strategyEvaluation.data.costSensitivity.scenarios[0].totalOutOfSampleTrades}
                      </p>
                      <p>Изменение медианной доходности OOS при 2× комиссиях и проскальзывании: {strategyEvaluation.data.costSensitivity.returnChangeAt2xPctPoints.toFixed(2)} п.п.</p>
                    </div>
                    <div className="history-ai-cost-table">
                      <strong>Monte Carlo · {strategyEvaluation.data.monteCarlo.status === "completed" ? strategyEvaluation.data.monteCarlo.simulations + " симуляций" : "недостаточная выборка"}</strong>
                      {strategyEvaluation.data.monteCarlo.status === "completed" ? (
                        <>
                          <div className="history-ai-parameters">
                            <span>P05: <strong>{strategyEvaluation.data.monteCarlo.finalReturnPct.p05?.toFixed(2)}%</strong></span>
                            <span>Медиана: <strong>{strategyEvaluation.data.monteCarlo.finalReturnPct.median?.toFixed(2)}%</strong></span>
                            <span>P95: <strong>{strategyEvaluation.data.monteCarlo.finalReturnPct.p95?.toFixed(2)}%</strong></span>
                          </div>
                          <p>Вероятность отрицательного результата в bootstrap-путях: {strategyEvaluation.data.monteCarlo.probabilityOfLossPct?.toFixed(1)}% · риск просадки выше 20%: {strategyEvaluation.data.monteCarlo.probabilityOfDrawdownOver20Pct?.toFixed(1)}%</p>
                        </>
                      ) : (
                        <p>Нужно минимум 10 закрытых исторических сделок. Симуляция не заменяется нулевыми оценками.</p>
                      )}
                    </div>
                    <div className="history-ai-cost-table">
                      <strong>Parameter Sensitivity · {strategyEvaluation.data.parameterSensitivity.scenarios.length} соседних вариантов</strong>
                      <div className="history-ai-parameters">
                        <span>Разброс медианной OOS-доходности: <strong>{strategyEvaluation.data.parameterSensitivity.metrics.medianReturnSpreadPct.toFixed(2)} п.п.</strong></span>
                        <span>Положительные варианты: <strong>{strategyEvaluation.data.parameterSensitivity.metrics.profitableVariantsPct.toFixed(1)}%</strong></span>
                        <span>Худшая просадка: <strong>{strategyEvaluation.data.parameterSensitivity.metrics.worstVariantOutOfSampleDrawdownPct.toFixed(2)}%</strong></span>
                      </div>
                      <div className="history-ai-sensitivity-list">
                        {strategyEvaluation.data.parameterSensitivity.scenarios.map(item => (
                          <div className="history-ai-sensitivity-row" key={item.id}>
                            <strong>{item.id}</strong>
                            <span>{Object.entries(item.parameterOverrides).map(([key, value]) => key + "=" + value).join(" · ")}</span>
                            <small>
                              Медиана OOS: {item.medianOutOfSampleReturnPct.toFixed(2)}% ·
                              худшая доходность: {item.worstOutOfSampleReturnPct.toFixed(2)}% ·
                              худшая просадка: {item.worstOutOfSampleDrawdownPct.toFixed(2)}%
                            </small>
                            <small>
                              Положительных окон: {item.positiveOutOfSampleWindows}/{item.windowCount} ·
                              закрытых сделок: {item.totalOutOfSampleTrades}
                            </small>
                          </div>
                        ))}
                      </div>
                      <p>Варианты не оптимизируются и не выбираются автоматически. Проверка нужна для оценки чувствительности исходной гипотезы к небольшим изменениям параметров.</p>
                    </div>
                    <ul className="history-ai-warnings">
                      {strategyEvaluation.data.researchAssessment.reasons.map(item => <li key={item}>{item}</li>)}
                      {strategyEvaluation.data.warnings.map(item => <li key={item}>{item}</li>)}
                    </ul>
                    <div className="history-result-foot">
                      DATA SHA-256: {strategyEvaluation.data.dataDigest.slice(0, 16)}…
                      · executionEligible=false · paperMutationEligible=false · promotionEligible=false
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="history-backtest-divider" />
          <div className="history-backtest-subheading"><div><div className="eyebrow">STRATEGY ENGINE</div><h3>Параметры backtest</h3></div><span>1x exposure cap</span></div>
          <div className="history-backtest-settings">
            <label>Стратегия<select value={strategy} onChange={event => setStrategy(event.target.value as "ema_crossover" | "rsi_mean_reversion" | "macd_momentum" | "breakout" | "donchian_atr")}>
              <option value="ema_crossover">EMA Crossover</option>
              <option value="rsi_mean_reversion">RSI Mean Reversion</option>
              <option value="macd_momentum">MACD Momentum</option>
              <option value="breakout">Breakout</option>
              <option value="donchian_atr">Donchian + ATR</option>
            </select></label>
            {strategy === "ema_crossover" && <>
              <label>EMA Fast<input type="number" min="2" max="100" value={fastEmaPeriod} onChange={event => setFastEmaPeriod(event.target.value)} /></label>
              <label>EMA Slow<input type="number" min="3" max="300" value={slowEmaPeriod} onChange={event => setSlowEmaPeriod(event.target.value)} /></label>
            </>}
            {strategy === "rsi_mean_reversion" && <>
              <label>RSI Period<input type="number" min="2" max="100" value={rsiPeriod} onChange={event => setRsiPeriod(event.target.value)} /></label>
              <label>RSI Oversold<input type="number" min="5" max="45" value={rsiOversoldLevel} onChange={event => setRsiOversoldLevel(event.target.value)} /></label>
              <label>RSI Overbought<input type="number" min="55" max="95" value={rsiOverboughtLevel} onChange={event => setRsiOverboughtLevel(event.target.value)} /></label>
            </>}
            {strategy === "macd_momentum" && <>
              <label>MACD Fast<input type="number" min="2" max="100" value={macdFastPeriod} onChange={event => setMacdFastPeriod(event.target.value)} /></label>
              <label>MACD Slow<input type="number" min="3" max="300" value={macdSlowPeriod} onChange={event => setMacdSlowPeriod(event.target.value)} /></label>
              <label>MACD Signal<input type="number" min="2" max="100" value={macdSignalPeriod} onChange={event => setMacdSignalPeriod(event.target.value)} /></label>
            </>}
            {strategy === "breakout" && <>
              <label>Breakout Lookback<input type="number" min="2" max="500" value={breakoutLookbackPeriod} onChange={event => setBreakoutLookbackPeriod(event.target.value)} /></label>
              <label>Breakout Buffer, bps<input type="number" min="0" max="500" value={breakoutBufferBps} onChange={event => setBreakoutBufferBps(event.target.value)} /></label>
            </>}
            {strategy === "donchian_atr" && <>
              <label>Donchian Lookback<input type="number" min="2" max="500" value={donchianLookbackPeriod} onChange={event => setDonchianLookbackPeriod(event.target.value)} /></label>
              <label>ATR Period<input type="number" min="2" max="100" value={donchianAtrPeriod} onChange={event => setDonchianAtrPeriod(event.target.value)} /></label>
              <label>ATR Multiplier, bps<input type="number" min="5000" max="50000" step="500" value={donchianAtrMultiplierBps} onChange={event => setDonchianAtrMultiplierBps(event.target.value)} /></label>
              <label>Minimum Stop, bps<input type="number" min="10" max="5000" value={donchianMinimumStopBps} onChange={event => setDonchianMinimumStopBps(event.target.value)} /></label>
              <label>Breakout Buffer, bps<input type="number" min="0" max="500" value={donchianBreakoutBufferBps} onChange={event => setDonchianBreakoutBufferBps(event.target.value)} /></label>
              <p className="history-note">Стоп рассчитывается по ATR закрытой сигнальной свечи. Минимальный стоп должен быть больше бюджета риска; размер позиции ограничен 1× капитала.</p>
            </>}
            <label>Стартовый капитал, USDT<input type="number" min="1" max="1000000000" step="0.01" value={startingCapital} onChange={event => setStartingCapital(event.target.value)} /></label>
            <label>Риск, bps<input type="number" min="1" max="1000" value={riskBps} onChange={event => setRiskBps(event.target.value)} /></label>
            <label>Stop Loss, bps<input type="number" min="10" max="5000" value={stopLossBps} onChange={event => setStopLossBps(event.target.value)} /></label>
            <label>Take Profit, bps<input type="number" min="10" max="10000" value={takeProfitBps} onChange={event => setTakeProfitBps(event.target.value)} /></label>
            <label className="history-checkbox"><input type="checkbox" checked={allowShort} onChange={event => setAllowShort(event.target.checked)} /> Разрешить SHORT</label>
          </div>
          <button type="button" className="history-backtest-run" onClick={runBacktest} disabled={!canBacktest || backtest.isPending}>
            <Play size={14} /> {backtest.isPending ? "Тестирование…" : "Запустить исторический backtest"}
          </button>
          {!candles.data && <p className="history-note">Сначала загрузите свечи или прочитайте ранее сохранённую историю.</p>}
          {candles.data && loadedCandles.length === 0 && <p className="history-note">В выбранном диапазоне свечи не найдены.</p>}
          {backtest.error && <p className="history-error">{safeError(backtest.error)}</p>}
          {backtest.data && (
            <div className="history-backtest-result">
              <div className="history-result-heading"><strong>Результат · {backtest.data.strategy === "rsi_mean_reversion" ? "RSI Mean Reversion" : backtest.data.strategy === "macd_momentum" ? "MACD Momentum" : backtest.data.strategy === "breakout" ? "Breakout" : "EMA Crossover"}</strong><span>{backtest.data.candlesProcessed.toLocaleString("ru-RU")} свечей · {backtest.data.trades.length} сделок</span></div>
              <div className="history-metrics">
                <div><span>Итоговый капитал</span><strong>{money(backtest.data.metrics.finalEquity)} USDT</strong></div>
                <div><span>Чистая прибыль</span><strong className={backtest.data.metrics.netProfit >= 0 ? "is-positive" : "is-negative"}>{money(backtest.data.metrics.netProfit)} USDT</strong></div>
                <div><span>Доходность</span><strong>{money(backtest.data.metrics.totalReturnPct)}%</strong></div>
                <div><span>Макс. просадка</span><strong>{money(backtest.data.metrics.maxDrawdownPct)}%</strong></div>
                <div><span>Win rate</span><strong>{money(backtest.data.metrics.winRatePct)}%</strong></div>
                <div><span>Комиссии</span><strong>{money(backtest.data.metrics.feesPaid)} USDT</strong></div>
              </div>
              <div className="history-result-foot">Run ID: {backtest.data.runId} · executionEligible=false · плечо не моделируется</div>
              <details className="history-assumptions"><summary>Допущения модели</summary><ul>{backtest.data.assumptions.map(item => <li key={item}>{item}</li>)}</ul></details>
            </div>
          )}
        </>
      )}
    </section>
  );
}
