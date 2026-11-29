import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock3, RefreshCw, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import "./LiveMarketDataPanel.css";

const OFFLINE_MODE = import.meta.env.VITE_APP_MODE === "android-demo";
const SYMBOLS = [
  { value: "BTCUSDT", label: "BTC / USDT" },
  { value: "ETHUSDT", label: "ETH / USDT" },
  { value: "SOLUSDT", label: "SOL / USDT" },
  { value: "XRPUSDT", label: "XRP / USDT" },
  { value: "DOGEUSDT", label: "DOGE / USDT" },
] as const;
const INTERVALS = [
  { value: "1m", label: "1м" },
  { value: "3m", label: "3м" },
  { value: "5m", label: "5м" },
  { value: "15m", label: "15м" },
  { value: "30m", label: "30м" },
  { value: "1h", label: "1ч" },
  { value: "2h", label: "2ч" },
  { value: "4h", label: "4ч" },
  { value: "6h", label: "6ч" },
  { value: "12h", label: "12ч" },
  { value: "1d", label: "1д" },
  { value: "1w", label: "1н" },
  { value: "1M", label: "1мес" },
] as const;
type MarketInterval = (typeof INTERVALS)[number]["value"];
type StreamCandle = {
  openTime: number; closeTime: number; open: string; high: string; low: string;
  close: string; volume: string; quoteVolume: string; tradeCount: number;
};
type StreamStatus = "connecting" | "live" | "reconnecting" | "degraded" | "disconnected";
const STREAM_STALE_CHECK_MS = 15_000;
const STREAM_STALE_MIN_MS = 5 * 60_000;
const STREAM_STALE_MAX_MS = 24 * 60 * 60_000;

function marketFreshnessThreshold(interval: MarketInterval): number {
  if (interval === "1M") return STREAM_STALE_MAX_MS;
  const match = /^(\\d+)(m|h|d|w)$/.exec(interval);
  if (!match) return STREAM_STALE_MIN_MS;
  const amount = Number(match[1]);
  const unitMs = match[2] === "m" ? 60_000
    : match[2] === "h" ? 60 * 60_000
      : match[2] === "d" ? 24 * 60 * 60_000
        : 7 * 24 * 60 * 60_000;
  return Math.min(STREAM_STALE_MAX_MS, Math.max(STREAM_STALE_MIN_MS, amount * unitMs * 5));
}

const KUCOIN_STREAM_INTERVALS = new Set<string>(["1m", "3m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "1w"]);

function formatDecimal(value: string): string {
  const [whole, fraction] = value.split(".");
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${groupedWhole}.${fraction}` : groupedWhole;
}

function formatIndicator(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("ru-RU", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(value);
}

function errorMessage(error: unknown): string {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  if (code === "UNAUTHORIZED" || code === "FORBIDDEN") {
    return "Требуется активная авторизованная сессия.";
  }
  if (code === "TOO_MANY_REQUESTS") {
    return "Источник ограничил частоту запросов. Дождитесь следующего обновления.";
  }
  if (code === "SERVICE_UNAVAILABLE" || code === "BAD_GATEWAY") {
    return "Выбранная биржа временно не вернула пригодные данные."
  }
  return "Не удалось получить рыночные данные. Повторите запрос позже.";
}

function StatusLine({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "good" | "warning" }) {
  return <span className={`live-market-status live-market-status-${tone}`}>{children}</span>;
}

export default function LiveMarketDataPanel() {
  const [exchange, setExchange] = useState<"binance" | "okx" | "bybit" | "kucoin">("binance");
  const [symbol, setSymbol] = useState<(typeof SYMBOLS)[number]["value"]>("BTCUSDT");
  const [interval, setInterval] = useState<MarketInterval>("15m");
  const [streamCandles, setStreamCandles] = useState<StreamCandle[]>([]);
  const [streamStatus, setStreamStatus] = useState<StreamStatus>("disconnected");
  const [lastStreamCandleAt, setLastStreamCandleAt] = useState<number | null>(null);
  const [marketDataStale, setMarketDataStale] = useState(false);
  const exchangeLabel = exchange === "okx" ? "OKX Spot" : exchange === "bybit" ? "Bybit Spot" : exchange === "kucoin" ? "KuCoin Spot" : "Binance Spot";
  const supportsStream = exchange === "binance" || exchange === "okx" || exchange === "bybit" ||
    (exchange === "kucoin" && KUCOIN_STREAM_INTERVALS.has(interval));
  const request = useMemo(() => ({ symbol, interval, limit: 96, exchange }), [symbol, interval, exchange]);
  const auth = trpc.auth.me.useQuery(undefined, {
    enabled: !OFFLINE_MODE,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const query = trpc.marketData.analysis.useQuery(request, {
    enabled: !OFFLINE_MODE && Boolean(auth.data),
    retry: false,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    setStreamCandles([]);
    setLastStreamCandleAt(null);
    setMarketDataStale(false);
    if (OFFLINE_MODE || !auth.data || !supportsStream) {
      setStreamStatus("disconnected");
      return;
    }
    setStreamStatus("connecting");
    let recoveryInFlight = false;
    let staleRecoveryStarted = false;
    const params = new URLSearchParams({ exchange, symbol, interval });
    const source = new EventSource("/api/market-stream?" + params.toString());
    const readEvent = (event: Event): Record<string, unknown> | null => {
      try { return JSON.parse((event as MessageEvent<string>).data) as Record<string, unknown>; }
      catch { return null; }
    };
    const onStatus = (event: Event) => {
      const status = readEvent(event)?.status;
      if (status === "live" && recoveryInFlight) return;
      if (status === "connecting" || status === "live" || status === "reconnecting" || status === "degraded") setStreamStatus(status);
      else if (status === "stopped") setStreamStatus("disconnected");
    };
    const onCandle = (event: Event) => {
      const candle = readEvent(event)?.candle as StreamCandle | undefined;
      if (!candle || !Number.isSafeInteger(candle.openTime) || !Number.isSafeInteger(candle.closeTime) ||
          typeof candle.open !== "string" || typeof candle.high !== "string" || typeof candle.low !== "string" ||
          typeof candle.close !== "string" || typeof candle.volume !== "string" ||
          typeof candle.quoteVolume !== "string" || !Number.isSafeInteger(candle.tradeCount)) return;
      setStreamCandles(current => {
        const merged = new Map(current.map(item => [item.openTime, item]));
        merged.set(candle.openTime, candle);
        return [...merged.values()].sort((a, b) => a.openTime - b.openTime).slice(-96);
      });
      latestStreamEventAt = Date.now();
      setLastStreamCandleAt(latestStreamEventAt);
      setMarketDataStale(false);
      staleRecoveryStarted = false;
      if (!recoveryInFlight) setStreamStatus("live");
    };
    const onGap = () => {
      setStreamStatus("degraded");
      if (recoveryInFlight) return;
      recoveryInFlight = true;
      void query.refetch()
        .then(result => setStreamStatus(
          result.isError || result.data?.quality.status !== "ready" ? "degraded" : "live",
        ))
        .catch(() => setStreamStatus("degraded"))
        .finally(() => { recoveryInFlight = false; });
    };
    source.addEventListener("status", onStatus);
    source.addEventListener("candle", onCandle);
    source.addEventListener("gap", onGap);
    source.onerror = () => setStreamStatus("reconnecting");

    // This timer measures market-event age, not SSE keepalive or provider ping/pong.
    // The threshold is deliberately conservative for low-liquidity instruments.
    const freshnessTimer = window.setInterval(() => {
      if (staleRecoveryStarted || recoveryInFlight) return;
      const lastEventAt = latestStreamEventAt;
      if (lastEventAt === null || Date.now() - lastEventAt <= marketFreshnessThreshold(interval)) return;
      staleRecoveryStarted = true;
      setMarketDataStale(true);
      setStreamStatus("degraded");
      recoveryInFlight = true;
      void query.refetch()
        .catch(() => undefined)
        .finally(() => { recoveryInFlight = false; });
    }, STREAM_STALE_CHECK_MS);
    let latestStreamEventAt: number | null = null;
    const trackStreamEvent = (event: Event) => {
      const payload = readEvent(event);
      if (payload && typeof payload.receivedAt === "number" && Number.isSafeInteger(payload.receivedAt)) {
        latestStreamEventAt = payload.receivedAt;
      }
    };
    source.addEventListener("candle", trackStreamEvent);
    return () => {
      window.clearInterval(freshnessTimer);
      source.close();
    };
  }, [auth.data, exchange, symbol, interval, query.refetch, supportsStream]);

  const displayCandles = useMemo(() => {
    if (!query.data) return [];
    if (!supportsStream || streamCandles.length === 0) return query.data.candles;
    const merged = new Map(query.data.candles.map(candle => [candle.openTime, candle]));
    for (const candle of streamCandles) merged.set(candle.openTime, candle);
    return [...merged.values()].sort((a, b) => a.openTime - b.openTime).slice(-96);
  }, [query.data, supportsStream, streamCandles]);

  const chart = useMemo(() => {
    const sourceCandles = displayCandles.slice(-60);
    const values = sourceCandles.map((candle) => ({
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
    }));
    if (values.length < 2 || values.some((candle) =>
      !Number.isFinite(candle.open) || !Number.isFinite(candle.high) ||
      !Number.isFinite(candle.low) || !Number.isFinite(candle.close)
    )) return null;

    const min = Math.min(...values.map((candle) => candle.low));
    const max = Math.max(...values.map((candle) => candle.high));
    const range = max - min || Math.max(Math.abs(max) * 0.000001, 1);
    const y = (price: number) => 276 - ((price - min) / range) * 252;
    const bodyWidth = Math.min(10, Math.max(3, (1000 / values.length) * 0.58));

    return {
      rising: values[values.length - 1].close >= values[0].open,
      startPrice: sourceCandles[0].open,
      endPrice: sourceCandles[sourceCandles.length - 1].close,
      candles: values.map((candle, index) => {
        const openY = y(candle.open);
        const closeY = y(candle.close);
        return {
          x: ((index + 0.5) / values.length) * 1000,
          highY: y(candle.high),
          lowY: y(candle.low),
          bodyY: Math.min(openY, closeY),
          bodyHeight: Math.max(2, Math.abs(openY - closeY)),
          bodyWidth,
          rising: candle.close >= candle.open,
        };
      }),
    };
  }, [displayCandles]);

  if (OFFLINE_MODE) {
    return (
      <section className="panel live-market-panel" aria-labelledby="live-market-title">
        <div className="live-market-heading">
          <div>
            <div className="eyebrow">MARKET DATA INTELLIGENCE</div>
            <h2 id="live-market-title">Биржевые котировки</h2>
          </div>
          <StatusLine>ОФЛАЙН APK</StatusLine>
        </div>
        <p className="panel-subtitle">Сетевой источник отключён в автономной Android-сборке. Демонстрационные графики продолжают работать отдельно.</p>
      </section>
    );
  }

  if (auth.isLoading) {
    return (
      <section className="panel live-market-panel" aria-labelledby="live-market-title">
        <div className="live-market-heading">
          <div>
            <div className="eyebrow">MARKET DATA INTELLIGENCE</div>
            <h2 id="live-market-title">Биржевые котировки</h2>
          </div>
          <StatusLine>ПРОВЕРКА СЕССИИ</StatusLine>
        </div>
        <p className="panel-subtitle">Проверяется авторизованная сессия для защищённого read-only запроса.</p>
      </section>
    );
  }

  if (auth.isError) {
    return (
      <section className="panel live-market-panel" aria-labelledby="live-market-title">
        <div className="live-market-heading">
          <div>
            <div className="eyebrow">MARKET DATA INTELLIGENCE</div>
            <h2 id="live-market-title">Биржевые котировки</h2>
          </div>
          <StatusLine tone="warning"><AlertTriangle size={13} /> СЕССИЯ НЕДОСТУПНА</StatusLine>
        </div>
        <p className="panel-subtitle">Не удалось проверить авторизацию. Запросы к бирже не отправлялись.</p>
      </section>
    );
  }

  if (!auth.data) {
    return (
      <section className="panel live-market-panel" aria-labelledby="live-market-title">
        <div className="live-market-heading">
          <div>
            <div className="eyebrow">MARKET DATA INTELLIGENCE</div>
            <h2 id="live-market-title">Биржевые котировки</h2>
          </div>
          <StatusLine tone="warning"><ShieldCheck size={13} /> ЗАЩИЩЁННЫЙ ДОСТУП</StatusLine>
        </div>
        <p className="panel-subtitle">Для чтения публичных котировок через сервер требуется авторизованная сессия Skill Trader.</p>
      </section>
    );
  }

  const data = query.data;
  const latest = displayCandles[displayCandles.length - 1];
  const latestIndicator = data?.indicators[data.indicators.length - 1];
  const latestCandleClosed = latest ? latest.closeTime < Date.now() : false;
  const qualityLabel = data?.quality.status === "ready"
    ? "КАЧЕСТВО: ГОТОВО"
    : data?.quality.status === "degraded"
      ? "КАЧЕСТВО: ЕСТЬ ПРОПУСКИ"
      : data
        ? "НЕДОСТАТОЧНО ИСТОРИИ"
        : "";
  const updatedAt = data
    ? new Date(data.fetchedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;
  const lastStreamUpdateText = lastStreamCandleAt
    ? new Date(lastStreamCandleAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;
  const statusText = marketDataStale
    ? "РЫНОЧНЫЕ ДАННЫЕ УСТАРЕЛИ"
    : query.error
      ? "ОШИБКА ОБНОВЛЕНИЯ"
      : supportsStream && streamStatus === "live" && lastStreamCandleAt !== null
        ? "WEBSOCKET LIVE"
      : supportsStream && streamStatus === "live"
        ? "ОЖИДАНИЕ ПЕРВОЙ СВЕЧИ"
      : supportsStream && streamStatus === "reconnecting"
        ? "ПЕРЕПОДКЛЮЧЕНИЕ"
        : data?.freshness === "cached"
      ? "СЕРВЕРНЫЙ КЭШ"
      : data
        ? "ПОЛУЧЕНО С БИРЖИ"
        : query.isFetching
          ? "ЗАПРОС К БИРЖЕ"
          : "ОЖИДАНИЕ ДАННЫХ";

  return (
    <section className="panel live-market-panel" aria-labelledby="live-market-title">
      <div className="live-market-heading">
        <div>
          <div className="eyebrow">MARKET DATA INTELLIGENCE</div>
          <h2 id="live-market-title">{symbol.replace("USDT", " / USDT")} · {exchangeLabel}</h2>
          <p className="panel-subtitle">Отдельный публичный поток. Не связан с демо-инструментом, уровнями риска или симуляцией.</p>
        </div>
        <div className="live-market-actions">
          <label className="live-market-exchange-select">
            <span>ИНСТРУМЕНТ</span>
            <select value={symbol} onChange={(event) => setSymbol(event.currentTarget.value as (typeof SYMBOLS)[number]["value"])} aria-label="Выбрать торговую пару">
              {SYMBOLS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="live-market-exchange-select">
            <span>ТАЙМФРЕЙМ</span>
            <select value={interval} onChange={(event) => setInterval(event.currentTarget.value as MarketInterval)} aria-label="Выбрать таймфрейм">
              {INTERVALS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="live-market-exchange-select">
            <span>БИРЖА</span>
            <select value={exchange} onChange={(event) => setExchange(event.currentTarget.value as "binance" | "okx" | "bybit" | "kucoin")} aria-label="Выбрать биржу">
              <option value="binance">Binance Spot</option>
              <option value="okx">OKX Spot</option>
              <option value="bybit">Bybit Spot</option>
              <option value="kucoin">KuCoin Spot</option>
            </select>
          </label>
          <StatusLine tone={query.error || marketDataStale || streamStatus === "degraded" ? "warning" : data && !marketDataStale ? "good" : "muted"}>
            {query.error || marketDataStale || streamStatus === "degraded" ? <AlertTriangle size={13} /> : data ? <CheckCircle2 size={13} /> : <Clock3 size={13} />}
            {statusText}
          </StatusLine>
          <button
            className="live-market-refresh"
            type="button"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            aria-label={`Обновить котировки ${symbol}`}
          >
            <RefreshCw size={14} className={query.isFetching ? "is-spinning" : ""} />
            Обновить
          </button>
        </div>
      </div>

      {query.error && (
        <div className="live-market-error" role="status">
          {errorMessage(query.error)}
          {data && updatedAt ? ` Последний успешный ответ: ${updatedAt}.` : ""}
        </div>
      )}

      {!data && query.isLoading && (
        <div className="live-market-empty" role="status">Загрузка публичных свечей {symbol.replace("USDT", " / USDT")}…</div>
      )}

      {!data && query.error && (
        <div className="live-market-empty" role="status">Котировки пока не получены. Демо-график выше не зависит от этого источника.</div>
      )}

      {data && latest && (
        <>
          <div className="live-market-content">
            <div className="live-market-primary">
              <span className="live-market-label">Последняя цена закрытия / последняя цена свечи</span>
              <strong>{formatDecimal(latest.close)} <small>USDT</small></strong>
              <span className="live-market-timestamp">Ответ сервера: {updatedAt} · интервал {INTERVALS.find((item) => item.value === interval)?.label}</span>
              {supportsStream && (
                <span className="live-market-timestamp" role="status">
                  {lastStreamUpdateText ? `Последнее обновление потока: ${lastStreamUpdateText}` : "Ожидание первой свечи из потока"}
                  {marketDataStale ? " · потоковые данные устарели; запрошено REST-восстановление" : ""}
                </span>
              )}
            </div>
            {chart && (
              <div className={`live-market-candles ${chart.rising ? "is-rising" : "is-falling"}`} aria-label={`OHLC свечной график ${symbol} ${interval}, последние ${chart.candles.length} свечей`}>
                <svg viewBox="0 0 1000 300" preserveAspectRatio="none" role="img">
                  <title>{symbol} · {INTERVALS.find((item) => item.value === interval)?.label} · OHLC</title>
                  {[30, 95, 160, 225].map((level) => (
                    <line key={level} x1="0" x2="1000" y1={level} y2={level} className="live-market-candle-grid" />
                  ))}
                  {chart.candles.map((candle, index) => (
                    <g key={index} className={candle.rising ? "is-up" : "is-down"}>
                      <line x1={candle.x} x2={candle.x} y1={candle.highY} y2={candle.lowY} className="live-market-candle-wick" />
                      <rect
                        x={candle.x - candle.bodyWidth / 2}
                        y={candle.bodyY}
                        width={candle.bodyWidth}
                        height={candle.bodyHeight}
                        rx="1"
                        className="live-market-candle-body"
                      />
                    </g>
                  ))}
                </svg>
                <div className="live-market-candles-caption">
                  <span>{formatDecimal(chart.startPrice)}</span>
                  <span>{formatDecimal(chart.endPrice)}</span>
                </div>
              </div>
            )}
          </div>
          <div className="live-market-metrics">
            <div><span>ОТКРЫТИЕ</span><strong>{formatDecimal(latest.open)}</strong></div>
            <div><span>МАКСИМУМ</span><strong>{formatDecimal(latest.high)}</strong></div>
            <div><span>МИНИМУМ</span><strong>{formatDecimal(latest.low)}</strong></div>
            <div><span>ОБЪЁМ BTC</span><strong>{formatDecimal(latest.volume)}</strong></div>
          </div>
          <div className="live-market-indicator-heading">
            <strong>Технические индикаторы</strong>
            <span>{qualityLabel}</span>
          </div>
          <div className="live-market-indicators">
            <div><span>EMA 20</span><strong>{formatIndicator(latestIndicator?.ema20, 4)}</strong></div>
            <div><span>EMA 50</span><strong>{formatIndicator(latestIndicator?.ema50, 4)}</strong></div>
            <div><span>RSI 14</span><strong>{formatIndicator(latestIndicator?.rsi14, 2)}</strong></div>
            <div><span>MACD HIST</span><strong>{formatIndicator(latestIndicator?.macdHistogram, 5)}</strong></div>
            <div><span>ATR 14</span><strong>{formatIndicator(latestIndicator?.atr14, 4)}</strong></div>
            <div><span>VWAP WINDOW</span><strong>{formatIndicator(latestIndicator?.vwap, 4)}</strong></div>
          </div>
          {data.quality.warnings.length > 0 && (
            <ul className="live-market-quality-warnings">
              {data.quality.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )}
          <div className="live-market-footer">
            <span>{data.quality.closedCandleCount} закрытых свечей · {data.quality.gapCount} пропусков · {data.quality.continuousSegments} сегм.</span>
            <span>{latestCandleClosed ? "Последняя свеча закрыта" : "Последняя свеча ещё формируется"}</span>
            <span>{supportsStream && streamStatus === "live" ? "WebSocket read-only · потоковые свечи" : supportsStream ? "WebSocket: " + streamStatus + " · REST резерв каждые 30 секунд" : "REST read-only · обновление каждые 30 секунд"}</span>
          </div>
        </>
      )}
    </section>
  );
}
