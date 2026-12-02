package com.skilltrader.demo.ui

import android.app.Activity
import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.skilltrader.demo.R
import com.skilltrader.demo.ads.AdsManager
import com.skilltrader.demo.ads.BannerAd
import com.skilltrader.demo.ads.ConsentSnapshot
import com.skilltrader.demo.data.MarketRepository
import com.skilltrader.demo.data.PaperRepository
import com.skilltrader.demo.data.local.MarketInstrumentEntity
import com.skilltrader.demo.data.local.PaperPositionEntity
import com.skilltrader.demo.data.local.PaperEventEntity
import com.skilltrader.demo.data.local.SkillTradeDatabase
import com.skilltrader.demo.ui.AgentGlobeScreen
import kotlinx.coroutines.launch
import java.math.BigDecimal
import java.math.RoundingMode
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private enum class AppTab(val shortLabel: String) {
    OVERVIEW("Обзор"),
    MARKETS("Рынки"),
    AGENTS("AI-команда"),
    PAPER("PAPER"),
    PRIVACY("Данные")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SkillTradeApp(
    database: SkillTradeDatabase,
    adsManager: AdsManager,
    adsReady: Boolean,
    consent: ConsentSnapshot,
    onShowPrivacyOptions: () -> Unit
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val marketRepository = remember(database, context) {
        MarketRepository(context.applicationContext, database.marketDao())
    }
    val paperRepository = remember(database) { PaperRepository(database) }
    val markets by marketRepository.observeInstruments().collectAsState(initial = emptyList())
    val account by paperRepository.account.collectAsState(initial = null)
    val positions by paperRepository.openPositions.collectAsState(initial = emptyList())
    val recentEvents by paperRepository.recentEvents.collectAsState(initial = emptyList())
    val scope = rememberCoroutineScope()
    var selectedTab by rememberSaveable { mutableStateOf(AppTab.OVERVIEW) }
    var message by remember { mutableStateOf<String?>(null) }
    val preferences = remember(context) {
        context.getSharedPreferences("skilltrade_demo_rewards", Context.MODE_PRIVATE)
    }
    var rewardExpiresAt by remember {
        mutableLongStateOf(preferences.getLong("demo_insights_expires_at", 0L))
    }
    val bonusActive = rewardExpiresAt > System.currentTimeMillis()

    LaunchedEffect(database) {
        runCatching {
            marketRepository.seedDemoCatalogIfEmpty()
            paperRepository.initializeAccount()
        }.onFailure { error ->
            message = error.message ?: "Не удалось инициализировать локальные DEMO-данные."
        }
    }

    LaunchedEffect(markets) {
        if (markets.isNotEmpty()) {
            runCatching { paperRepository.evaluateRiskLimits() }
                .onFailure { error -> message = error.message ?: "Не удалось обновить лимиты Risk Engine." }
            runCatching { paperRepository.evaluateProtectionTriggers() }
                .onFailure { error -> message = error.message ?: "Не удалось проверить уровни PAPER-защиты." }
        }
    }

    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Color(0xFF39D6C5),
            secondary = Color(0xFF8A9BFF),
            background = Color(0xFF07111F),
            surface = Color(0xFF111E2E),
            onPrimary = Color(0xFF06131D),
            onBackground = Color(0xFFEAF2FA),
            onSurface = Color(0xFFEAF2FA)
        )
    ) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = {
                        Column {
                            Text("SkillTrade", fontWeight = FontWeight.Bold)
                            Text(
                                context.getString(R.string.demo_mode_label),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary
                            )
                            Text(
                                "v${com.skilltrader.demo.BuildConfig.VERSION_NAME} · build ${com.skilltrader.demo.BuildConfig.VERSION_CODE}",
                                style = MaterialTheme.typography.labelSmall,
                                color = Color(0xFF91A4B8)
                            )
                        }
                    }
                )
            },
            bottomBar = {
                Column {
                    if (adsReady && consent.canRequestAds && selectedTab != AppTab.PRIVACY) {
                        BannerAd(Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
                    }
                    NavigationBar {
                        AppTab.entries.forEach { tab ->
                            NavigationBarItem(
                                selected = selectedTab == tab,
                                onClick = {
                                    if (selectedTab != tab &&
                                        selectedTab != AppTab.PAPER &&
                                        tab != AppTab.PAPER &&
                                        selectedTab != AppTab.PRIVACY &&
                                        tab != AppTab.PRIVACY &&
                                        activity != null && adsReady && consent.canRequestAds
                                    ) {
                                        adsManager.showInterstitial(activity)
                                    }
                                    selectedTab = tab
                                },
                                icon = {},
                                label = { Text(tab.shortLabel) }
                            )
                        }
                    }
                }
            }
        ) { innerPadding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                when (selectedTab) {
                    AppTab.OVERVIEW -> OverviewScreen(
                        markets = markets,
                        cashBalance = account?.cashBalance ?: "10000.00",
                        bonusActive = bonusActive,
                        rewardedEnabled = adsReady && consent.canRequestAds,
                        onOpenPaper = {
                            scope.launch {
                                runCatching {
                                    paperRepository.openDemoPosition("BTCUSDT", "0.001")
                                }.onSuccess {
                                    message = "DEMO-позиция BTCUSDT открыта в локальном PAPER-счёте."
                                    selectedTab = AppTab.PAPER
                                }.onFailure { error ->
                                    message = error.message ?: "Не удалось открыть PAPER-позицию."
                                }
                            }
                        },
                        onShowRewarded = {
                            val shown = activity != null && adsReady && consent.canRequestAds &&
                                adsManager.showRewarded(activity) { _, _ ->
                                    val expiresAt = System.currentTimeMillis() + BONUS_DURATION_MS
                                    preferences.edit().putLong("demo_insights_expires_at", expiresAt).apply()
                                    rewardExpiresAt = expiresAt
                                    message = "Дополнительная DEMO-сводка открыта на 24 часа."
                                }
                            if (!shown) {
                                message = "Реклама недоступна без согласия или пока объявление не загружено."
                            }
                        }
                    )
                    AppTab.MARKETS -> MarketsScreen(markets)
                    AppTab.AGENTS -> AgentGlobeScreen()
                    AppTab.PAPER -> PaperScreen(
                        cashBalance = account?.cashBalance ?: "—",
                        dailyStartEquity = account?.dailyStartEquity ?: account?.initialBalance ?: "10000.00",
                        peakEquity = account?.peakEquity ?: account?.initialBalance ?: "10000.00",
                        tradingHalted = account?.tradingHalted ?: false,
                        haltReason = account?.haltReason,
                        positions = positions,
                        recentEvents = recentEvents,
                        currentPrices = markets.associate { it.symbol to it.lastPrice },
                        onOpenPosition = {
                            scope.launch {
                                runCatching {
                                    paperRepository.openDemoPosition("BTCUSDT", "0.001")
                                }.onSuccess {
                                    message = "DEMO-позиция открыта. Средства учтены в PAPER-счёте."
                                }.onFailure { error ->
                                    message = error.message ?: "Не удалось открыть PAPER-позицию."
                                }
                            }
                        },
                        onClosePosition = { positionId ->
                            scope.launch {
                                runCatching { paperRepository.closeDemoPosition(positionId) }
                                    .onSuccess { message = "PAPER-позиция закрыта по локальной DEMO-цене." }
                                    .onFailure { error -> message = error.message ?: "Не удалось закрыть PAPER-позицию." }
                            }
                        },
                        onSetProtection = { positionId, stopLoss, takeProfit ->
                            scope.launch {
                                runCatching { paperRepository.setProtection(positionId, stopLoss, takeProfit) }
                                    .onSuccess { message = "Уровни Stop-Loss / Take-Profit сохранены." }
                                    .onFailure { error -> message = error.message ?: "Не удалось сохранить уровни защиты." }
                            }
                        },
                        onPartialClose = { positionId, quantity ->
                            scope.launch {
                                runCatching { paperRepository.closeDemoPositionPartially(positionId, quantity) }
                                    .onSuccess { message = "Частичное закрытие PAPER-позиции выполнено." }
                                    .onFailure { error -> message = error.message ?: "Не удалось частично закрыть PAPER-позицию." }
                            }
                        }
                    )
                    AppTab.PRIVACY -> PrivacyScreen(
                        consent = consent,
                        onShowPrivacyOptions = onShowPrivacyOptions
                    )
                }

                if (bonusActive && selectedTab == AppTab.OVERVIEW) {
                    BonusInsightsCard(markets)
                }

                message?.let { status ->
                    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF17283A))) {
                        Column(Modifier.padding(14.dp)) {
                            Text(status, style = MaterialTheme.typography.bodyMedium)
                            Button(onClick = { message = null }, modifier = Modifier.padding(top = 8.dp)) {
                                Text("Закрыть")
                            }
                        }
                    }
                }

                Text(
                    text = context.getString(R.string.demo_data_disclaimer),
                    style = MaterialTheme.typography.labelSmall,
                    color = Color(0xFF91A4B8),
                    modifier = Modifier.padding(bottom = 16.dp)
                )
            }
        }
    }
}

@Composable
private fun OverviewScreen(
    markets: List<MarketInstrumentEntity>,
    cashBalance: String,
    bonusActive: Boolean,
    rewardedEnabled: Boolean,
    onOpenPaper: () -> Unit,
    onShowRewarded: () -> Unit
) {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF122438))) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Локальная торговая лаборатория", style = MaterialTheme.typography.titleLarge)
            Text(
                "Нативная сборка. Синтетические данные и виртуальные операции хранятся на устройстве.",
                color = Color(0xFFB6C5D4)
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("PAPER cash", color = Color(0xFF9FB2C5))
                Spacer(Modifier.width(10.dp))
                Text("$ ${formatMoney(cashBalance)}", fontWeight = FontWeight.Bold)
            }
            Button(onClick = onOpenPaper, enabled = markets.any { it.symbol == "BTCUSDT" }) {
                Text("Открыть DEMO-позицию BTC · 0.001")
            }
        }
    }

    Text("Демо-рынки", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
    markets.forEach { InstrumentCard(it) }

    if (!bonusActive && rewardedEnabled) {
        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF152236))) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Дополнительная DEMO-сводка", style = MaterialTheme.typography.titleMedium)
                Text(
                    "Необязательное видео открывает локальную статистику демонстрационного каталога на 24 часа.",
                    color = Color(0xFFB6C5D4)
                )
                Button(onClick = onShowRewarded) {
                    Text("Посмотреть видео и открыть сводку")
                }
            }
        }
    }
}

@Composable
private fun MarketsScreen(markets: List<MarketInstrumentEntity>) {
    Text("Демо-рынки", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    Text("Это локальный JSON-набор, а не поток биржи.", color = Color(0xFF9FB2C5))
    markets.forEach { InstrumentCard(it) }
}

@Composable
private fun PaperScreen(
    cashBalance: String,
    dailyStartEquity: String,
    peakEquity: String,
    tradingHalted: Boolean,
    haltReason: String?,
    positions: List<PaperPositionEntity>,
    recentEvents: List<PaperEventEntity>,
    currentPrices: Map<String, String>,
    onOpenPosition: () -> Unit,
    onClosePosition: (Long) -> Unit,
    onSetProtection: (Long, String?, String?) -> Unit,
    onPartialClose: (Long, String) -> Unit
) {
    val cash = runCatching { BigDecimal(cashBalance) }.getOrDefault(BigDecimal.ZERO)
    val marketValue = positions.fold(BigDecimal.ZERO) { total, position ->
        val price = runCatching {
            BigDecimal(currentPrices[position.symbol] ?: position.entryPrice)
        }.getOrDefault(BigDecimal.ZERO)
        total.add(price.multiply(BigDecimal(position.quantity)))
    }
    val floatingPnl = positions.fold(BigDecimal.ZERO) { total, position ->
        val price = runCatching {
            BigDecimal(currentPrices[position.symbol] ?: position.entryPrice)
        }.getOrDefault(BigDecimal.ZERO)
        total.add(price.subtract(BigDecimal(position.entryPrice)).multiply(BigDecimal(position.quantity)))
    }.setScale(2, RoundingMode.HALF_UP)
    val equity = cash.add(marketValue).setScale(2, RoundingMode.HALF_UP)
    val dailyPnl = equity.subtract(BigDecimal(dailyStartEquity)).setScale(2, RoundingMode.HALF_UP)
    val peak = runCatching { BigDecimal(peakEquity) }.getOrDefault(equity)
    val drawdownPercent = if (peak > BigDecimal.ZERO && equity < peak) {
        peak.subtract(equity).multiply(BigDecimal("100"))
            .divide(peak, 2, RoundingMode.HALF_UP)
    } else {
        BigDecimal.ZERO
    }

    Text("Виртуальный портфель", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF122438))) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Доступный виртуальный остаток", color = Color(0xFF9FB2C5))
            Text("$ ${formatMoney(cashBalance)}", style = MaterialTheme.typography.headlineMedium)
            Text("Equity: $ ${formatMoney(equity.toPlainString())}", fontWeight = FontWeight.SemiBold)
            Text("Плавающий PnL: $ ${formatMoney(floatingPnl.toPlainString())}")
            Text("Результат дня: $ ${formatMoney(dailyPnl.toPlainString())}")
            Text("Просадка от пика: ${drawdownPercent.toPlainString()}%")
            Text("Стартовый баланс: 10 000 USD · лимит позиции: 10%", color = Color(0xFF9FB2C5))
            Text(
                when (haltReason) {
                    "DAILY_LOSS" -> "Risk Engine: новые позиции заблокированы до следующего UTC-дня (дневной убыток 3%)."
                    "MAX_DRAWDOWN" -> "Risk Engine: новые позиции заблокированы из-за просадки портфеля 10%."
                    else -> if (tradingHalted) "Risk Engine: торговля остановлена." else "Risk Engine: лимиты соблюдаются."
                },
                color = if (tradingHalted) Color(0xFFFF8585) else Color(0xFF45D6A4)
            )
        }
    }
    Button(onClick = onOpenPosition) {
        Text("Открыть BTCUSDT · 0.001 BTC")
    }
    Text("Открытые позиции", style = MaterialTheme.typography.titleMedium)
    if (positions.isEmpty()) {
        Text("Открытых PAPER-позиций нет.", color = Color(0xFF9FB2C5))
    }
    positions.forEach { position ->
        var stopLoss by rememberSaveable(position.id) { mutableStateOf(position.stopLossPrice.orEmpty()) }
        var takeProfit by rememberSaveable(position.id) { mutableStateOf(position.takeProfitPrice.orEmpty()) }
        var partialQuantity by rememberSaveable(position.id) { mutableStateOf("") }
        val price = currentPrices[position.symbol]
        val unrealized = runCatching {
            val last = BigDecimal(price ?: position.entryPrice)
            val entry = BigDecimal(position.entryPrice)
            val quantity = BigDecimal(position.quantity)
            last.subtract(entry).multiply(quantity).setScale(2, RoundingMode.HALF_UP)
        }.getOrDefault(BigDecimal.ZERO)
        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF142437))) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(position.symbol, fontWeight = FontWeight.Bold)
                Text("Количество: ${position.quantity} · вход: $${position.entryPrice}")
                Text("Демо PnL: $" + unrealized.toPlainString())
                OutlinedTextField(
                    value = stopLoss,
                    onValueChange = { stopLoss = it },
                    label = { Text("Stop-Loss (USD)") },
                    singleLine = true
                )
                OutlinedTextField(
                    value = takeProfit,
                    onValueChange = { takeProfit = it },
                    label = { Text("Take-Profit (USD)") },
                    singleLine = true
                )
                OutlinedTextField(
                    value = partialQuantity,
                    onValueChange = { partialQuantity = it },
                    label = { Text("Количество для частичного закрытия") },
                    singleLine = true
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { onSetProtection(position.id, stopLoss, takeProfit) }) {
                        Text("Сохранить защиту")
                    }
                    Button(
                        onClick = { onPartialClose(position.id, partialQuantity) },
                        enabled = partialQuantity.isNotBlank()
                    ) {
                        Text("Закрыть часть")
                    }
                    Button(onClick = { onClosePosition(position.id) }) {
                        Text("Закрыть всё")
                    }
                }
            }
        }
    }
    Text("История операций", style = MaterialTheme.typography.titleMedium)
    if (recentEvents.isEmpty()) {
        Text("Операций пока нет.", color = Color(0xFF9FB2C5))
    }
    recentEvents.forEach { event ->
        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF142437))) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(event.eventType.replace('_', ' '), fontWeight = FontWeight.SemiBold)
                Text(event.summary, color = Color(0xFFB6C5D4))
                Text(formatEventTime(event.occurredAt), color = Color(0xFF91A4B8), style = MaterialTheme.typography.labelSmall)
            }
        }
    }
    Text(
        "Только локальный PAPER: без биржевых ордеров. Комиссия DEMO 0,10% и проскальзывание 0,05% на сторону. SL/TP проверяются при обновлении рыночных данных.",
        color = Color(0xFF9FB2C5),
        style = MaterialTheme.typography.bodySmall
    )
}

@Composable
private fun PrivacyScreen(consent: ConsentSnapshot, onShowPrivacyOptions: () -> Unit) {
    Text("Конфиденциальность", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF122438))) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Настройки рекламного согласия", style = MaterialTheme.typography.titleMedium)
            Text(
                if (consent.canRequestAds) {
                    "UMP разрешает запрос рекламы согласно текущему статусу согласия."
                } else {
                    "Реклама не запрашивается, пока UMP не подтвердит допустимость запросов."
                }
            )
            if (consent.privacyOptionsRequired) {
                Button(onClick = onShowPrivacyOptions) {
                    Text("Настроить конфиденциальность")
                }
            }
            consent.message?.let { Text(it, color = Color(0xFFFFC078)) }
        }
    }
    Text("Локальные DEMO/PAPER-данные", style = MaterialTheme.typography.titleMedium)
    Text(
        "Демонстрационные инструменты, виртуальный остаток и PAPER-позиции сохраняются в локальной базе Room на устройстве. В этом нативном этапе нет подключения к аккаунтам бирж, приватным API или реальным ордерам."
    )
    Text("Реклама", style = MaterialTheme.typography.titleMedium)
    Text(
        "Google Mobile Ads и UMP могут обрабатывать технические идентификаторы устройства, данные запросов и взаимодействия с рекламой в соответствии с настройками согласия и политиками Google."
    )
}

@Composable
private fun BonusInsightsCard(markets: List<MarketInstrumentEntity>) {
    val prices = markets.mapNotNull { runCatching { BigDecimal(it.lastPrice) }.getOrNull() }
    if (prices.isEmpty()) return
    val average = prices.reduce(BigDecimal::add)
        .divide(BigDecimal(prices.size), 2, RoundingMode.HALF_UP)
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF183044))) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Открытая DEMO-сводка", style = MaterialTheme.typography.titleMedium)
            Text("Инструментов в локальном наборе: ${markets.size}")
            Text("Среднее синтетическое значение: $${average.toPlainString()}")
            Text("Статистика описывает только демонстрационный JSON, не является рыночным сигналом.")
        }
    }
}

@Composable
private fun InstrumentCard(instrument: MarketInstrumentEntity) {
    val change = runCatching { BigDecimal(instrument.changePercent) }.getOrDefault(BigDecimal.ZERO)
    val changeColor = if (change >= BigDecimal.ZERO) Color(0xFF45D6A4) else Color(0xFFFF8585)
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFF111E2E))
    ) {
        Row(
            modifier = Modifier.padding(14.dp).fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column {
                Text(instrument.symbol, fontWeight = FontWeight.Bold)
                Text(instrument.displayName, color = Color(0xFF9FB2C5))
            }
            Column(horizontalAlignment = Alignment.End) {
                Text("$ ${formatMoney(instrument.lastPrice)}", fontWeight = FontWeight.SemiBold)
                Text(
                    "${if (change >= BigDecimal.ZERO) "+" else ""}${change.stripTrailingZeros().toPlainString()}%",
                    color = changeColor
                )
            }
        }
    }
}

private fun formatEventTime(timestamp: Long): String =
    SimpleDateFormat("dd.MM.yyyy HH:mm:ss", Locale.getDefault()).format(Date(timestamp))

private fun formatMoney(value: String): String {
    val amount = runCatching { BigDecimal(value) }.getOrDefault(BigDecimal.ZERO)
    return NumberFormat.getNumberInstance(Locale.US).apply {
        minimumFractionDigits = 2
        maximumFractionDigits = 2
    }.format(amount)
}

private const val BONUS_DURATION_MS = 24L * 60L * 60L * 1000L
