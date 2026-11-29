package com.skilltrader.demo.data

import androidx.room.withTransaction
import com.skilltrader.demo.data.local.PaperAccountEntity
import com.skilltrader.demo.data.local.PaperDao
import com.skilltrader.demo.data.local.PaperEventEntity
import com.skilltrader.demo.data.local.PaperPositionEntity
import com.skilltrader.demo.data.local.SkillTradeDatabase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.LocalDate
import java.time.ZoneOffset

class PaperRepository(
    private val database: SkillTradeDatabase
) {
    private val paperDao: PaperDao = database.paperDao()
    val account: Flow<PaperAccountEntity?> = paperDao.observeAccount()
    val openPositions: Flow<List<PaperPositionEntity>> = paperDao.observeOpenPositions()
    val recentEvents: Flow<List<PaperEventEntity>> = paperDao.observeRecentEvents()

    suspend fun initializeAccount() = withContext(Dispatchers.IO) {
        paperDao.createAccount(
            PaperAccountEntity(
                id = 1,
                initialBalance = STARTING_BALANCE.toPlainString(),
                cashBalance = STARTING_BALANCE.toPlainString(),
                riskDayKey = currentRiskDayKey(),
                dailyStartEquity = STARTING_BALANCE.toPlainString(),
                peakEquity = STARTING_BALANCE.toPlainString()
            )
        )
    }

    suspend fun openDemoPosition(symbol: String, quantityText: String) = withContext(Dispatchers.IO) {
        require(symbol.matches(Regex("[A-Z0-9]{3,20}"))) { "Некорректный символ инструмента." }
        val quantity = parsePositiveDecimal(quantityText, "Количество")
        require(quantity.scale() <= 8) { "Количество не должно содержать больше 8 знаков после запятой." }

        val instrument = database.marketDao().findInstrument(symbol)
            ?: throw IllegalArgumentException("Инструмент $symbol отсутствует в локальном DEMO-каталоге.")
        val marketPrice = parsePositiveDecimal(instrument.lastPrice, "Демо-цена")
        val executionPrice = marketPrice.multiply(BUY_EXECUTION_FACTOR)
        val notional = executionPrice.multiply(quantity).setScale(2, RoundingMode.HALF_UP)

        database.withTransaction {
            val currentAccount = refreshRiskStateWithinTransaction()
            require(!currentAccount.tradingHalted) {
                when (currentAccount.haltReason) {
                    "DAILY_LOSS" -> "Открытие заблокировано: достигнут дневной лимит убытка 3%."
                    "MAX_DRAWDOWN" -> "Открытие заблокировано: достигнут лимит просадки портфеля 10%."
                    else -> "Открытие PAPER-позиций временно заблокировано Risk Engine."
                }
            }
            val initialBalance = BigDecimal(currentAccount.initialBalance)
            val cashBalance = BigDecimal(currentAccount.cashBalance)
            val maxPosition = initialBalance.multiply(MAX_POSITION_FRACTION)
            val openPositions = paperDao.findOpenPositions()
            val currentExposure = openPositions.fold(BigDecimal.ZERO) { total, position ->
                total.add(
                    BigDecimal(position.entryPrice).multiply(BigDecimal(position.quantity))
                )
            }.setScale(2, RoundingMode.HALF_UP)
            val maxTotalExposure = initialBalance.multiply(MAX_TOTAL_EXPOSURE_FRACTION)

            require(notional > BigDecimal.ZERO) { "Сумма позиции должна быть больше нуля." }
            require(openPositions.size < MAX_OPEN_POSITIONS) {
                "Достигнут лимит $MAX_OPEN_POSITIONS одновременно открытых PAPER-позиций."
            }
            require(currentExposure.add(notional) <= maxTotalExposure) {
                "Суммарная экспозиция превысит лимит 30% виртуального стартового баланса."
            }
            require(notional <= maxPosition) {
                "Размер DEMO-позиции превышает лимит 10% виртуального стартового баланса."
            }
            require(notional <= cashBalance) { "Недостаточно виртуального остатка PAPER-счёта." }

            val now = System.currentTimeMillis()
            paperDao.insertPosition(
                PaperPositionEntity(
                    symbol = symbol,
                    quantity = quantity.stripTrailingZeros().toPlainString(),
                    entryPrice = executionPrice.stripTrailingZeros().toPlainString(),
                    openedAt = now,
                    entryCostRemaining = notional.toPlainString()
                )
            )
            paperDao.updateCashBalance(
                cashBalance.subtract(notional).setScale(2, RoundingMode.HALF_UP).toPlainString()
            )
            paperDao.insertEvent(
                PaperEventEntity(
                    eventType = "PAPER_OPEN",
                    summary = "Открыта локальная DEMO-позиция $symbol на $notional USD.",
                    occurredAt = now
                )
            )
            refreshRiskStateWithinTransaction()
        }
    }

    suspend fun setProtection(positionId: Long, stopLossText: String?, takeProfitText: String?) =
        withContext(Dispatchers.IO) {
            require(positionId > 0) { "Некорректный идентификатор позиции." }
            database.withTransaction {
                val position = paperDao.findPosition(positionId)
                    ?: throw IllegalArgumentException("PAPER-позиция не найдена.")
                require(position.status == "OPEN") { "Защиту можно менять только у открытой позиции." }
                val entryPrice = parsePositiveDecimal(position.entryPrice, "Цена входа")
                val stopLoss = stopLossText?.trim()?.takeIf(String::isNotEmpty)?.let {
                    parsePositiveDecimal(it, "Stop-Loss")
                }
                val takeProfit = takeProfitText?.trim()?.takeIf(String::isNotEmpty)?.let {
                    parsePositiveDecimal(it, "Take-Profit")
                }
                require(stopLoss == null || stopLoss < entryPrice) {
                    "Для LONG-позиции Stop-Loss должен быть ниже цены входа."
                }
                require(takeProfit == null || takeProfit > entryPrice) {
                    "Для LONG-позиции Take-Profit должен быть выше цены входа."
                }
                paperDao.updatePosition(position.copy(
                    stopLossPrice = stopLoss?.stripTrailingZeros()?.toPlainString(),
                    takeProfitPrice = takeProfit?.stripTrailingZeros()?.toPlainString()
                ))
                paperDao.insertEvent(PaperEventEntity(
                    eventType = "PAPER_PROTECTION_UPDATED",
                    summary = "Уровни защиты обновлены для " + position.symbol,
                    occurredAt = System.currentTimeMillis()
                ))
            }
            evaluateProtectionTriggers()
        }

    suspend fun evaluateRiskLimits(): PaperAccountEntity = withContext(Dispatchers.IO) {
        database.withTransaction { refreshRiskStateWithinTransaction() }
    }

    private suspend fun refreshRiskStateWithinTransaction(): PaperAccountEntity {
        val account = paperDao.findAccount()
            ?: throw IllegalStateException("PAPER-счёт не найден.")
        val positions = paperDao.findOpenPositions()
        var equity = BigDecimal(account.cashBalance)
        positions.forEach { position ->
            val instrument = database.marketDao().findInstrument(position.symbol) ?: return@forEach
            val price = runCatching { parsePositiveDecimal(instrument.lastPrice, "Рыночная цена") }
                .getOrNull() ?: return@forEach
            equity = equity.add(price.multiply(parsePositiveDecimal(position.quantity, "Количество позиции")))
        }
        equity = equity.setScale(2, RoundingMode.HALF_UP)
        val today = currentRiskDayKey()
        val previousDay = account.riskDayKey
        val dayStart = if (previousDay == null || previousDay != today) {
            equity
        } else {
            account.dailyStartEquity?.let(::BigDecimal) ?: equity
        }
        var peak = account.peakEquity?.let(::BigDecimal) ?: equity
        if (equity > peak) peak = equity
        var halted = account.tradingHalted
        var reason = account.haltReason
        if (previousDay == null || previousDay != today) {
            if (reason == "DAILY_LOSS") {
                halted = false
                reason = null
            }
        }
        val dailyLossLimit = BigDecimal(account.initialBalance).multiply(MAX_DAILY_LOSS_FRACTION)
        val dailyLoss = dayStart.subtract(equity)
        if (!halted && dailyLoss >= dailyLossLimit) {
            halted = true
            reason = "DAILY_LOSS"
        }
        val drawdownLimit = peak.multiply(MAX_DRAWDOWN_FRACTION)
        val drawdown = peak.subtract(equity)
        if (!halted && drawdown >= drawdownLimit) {
            halted = true
            reason = "MAX_DRAWDOWN"
        }
        val updated = account.copy(
            riskDayKey = today,
            dailyStartEquity = dayStart.toPlainString(),
            peakEquity = peak.setScale(2, RoundingMode.HALF_UP).toPlainString(),
            tradingHalted = halted,
            haltReason = reason
        )
        if (updated != account) paperDao.updateAccount(updated)
        return updated
    }

    private fun currentRiskDayKey(): String =
        LocalDate.now(ZoneOffset.UTC).toString()

    suspend fun evaluateProtectionTriggers(): Int = withContext(Dispatchers.IO) {
        database.withTransaction {
            var closedCount = 0
            paperDao.findOpenPositions().forEach { position ->
                val instrument = database.marketDao().findInstrument(position.symbol) ?: return@forEach
                val marketPrice = runCatching {
                    parsePositiveDecimal(instrument.lastPrice, "Текущая DEMO-цена")
                }.getOrNull() ?: return@forEach
                val stopLossHit = position.stopLossPrice?.let { marketPrice <= BigDecimal(it) } ?: false
                val takeProfitHit = position.takeProfitPrice?.let { marketPrice >= BigDecimal(it) } ?: false
                if (stopLossHit || takeProfitHit) {
                    closePositionWithinTransaction(
                        position,
                        marketPrice,
                        if (stopLossHit) "STOP_LOSS" else "TAKE_PROFIT",
                        parsePositiveDecimal(position.quantity, "Количество позиции")
                    )
                    closedCount++
                }
            }
            closedCount
        }
    }

    suspend fun closeDemoPosition(positionId: Long) = withContext(Dispatchers.IO) {
        require(positionId > 0) { "Некорректный идентификатор позиции." }
        database.withTransaction {
            val position = paperDao.findPosition(positionId)
                ?: throw IllegalArgumentException("PAPER-позиция не найдена.")
            require(position.status == "OPEN") { "Эта PAPER-позиция уже закрыта." }
            val instrument = database.marketDao().findInstrument(position.symbol)
                ?: throw IllegalStateException("Текущая DEMO-цена инструмента недоступна.")
            closePositionWithinTransaction(
                position,
                parsePositiveDecimal(instrument.lastPrice, "Текущая DEMO-цена"),
                "MANUAL",
                parsePositiveDecimal(position.quantity, "Количество позиции")
            )
        }
    }

    suspend fun closeDemoPositionPartially(positionId: Long, quantityText: String) =
        withContext(Dispatchers.IO) {
            require(positionId > 0) { "Некорректный идентификатор позиции." }
            val requestedQuantity = parsePositiveDecimal(quantityText, "Количество частичного закрытия")
            require(requestedQuantity.scale() <= 8) {
                "Количество не должно содержать больше 8 знаков после запятой."
            }
            database.withTransaction {
                val position = paperDao.findPosition(positionId)
                    ?: throw IllegalArgumentException("PAPER-позиция не найдена.")
                require(position.status == "OPEN") { "Эта PAPER-позиция уже закрыта." }
                val openQuantity = parsePositiveDecimal(position.quantity, "Количество позиции")
                require(requestedQuantity <= openQuantity) {
                    "Нельзя закрыть больше количества, чем осталось в позиции."
                }
                val instrument = database.marketDao().findInstrument(position.symbol)
                    ?: throw IllegalStateException("Текущая DEMO-цена инструмента недоступна.")
                closePositionWithinTransaction(
                    position,
                    parsePositiveDecimal(instrument.lastPrice, "Текущая DEMO-цена"),
                    "PARTIAL",
                    requestedQuantity
                )
            }
        }

    private suspend fun closePositionWithinTransaction(
        position: PaperPositionEntity,
        marketPrice: BigDecimal,
        reason: String,
        quantityToClose: BigDecimal
    ) {
        val executionPrice = marketPrice.multiply(SELL_EXECUTION_FACTOR)
        val openQuantity = parsePositiveDecimal(position.quantity, "Количество позиции")
        require(quantityToClose > BigDecimal.ZERO && quantityToClose <= openQuantity) {
            "Количество закрытия должно быть больше нуля и не превышать остаток позиции."
        }
        val remainingQuantity = openQuantity.subtract(quantityToClose).stripTrailingZeros()
        val entryPrice = parsePositiveDecimal(position.entryPrice, "Цена входа с издержками")
        val remainingEntryCost = position.entryCostRemaining?.let(::BigDecimal)
            ?: entryPrice.multiply(openQuantity).setScale(2, RoundingMode.HALF_UP)
        val fullyClosed = remainingQuantity.compareTo(BigDecimal.ZERO) == 0
        val allocatedEntryCost = if (fullyClosed) {
            remainingEntryCost
        } else {
            remainingEntryCost.multiply(quantityToClose)
                .divide(openQuantity, 2, RoundingMode.HALF_UP)
        }
        val nextEntryCost = remainingEntryCost.subtract(allocatedEntryCost).setScale(2, RoundingMode.HALF_UP)
        val proceeds = executionPrice.multiply(quantityToClose).setScale(2, RoundingMode.HALF_UP)
        val fillPnl = proceeds.subtract(allocatedEntryCost).setScale(2, RoundingMode.HALF_UP)
        val accumulatedPnl = (position.realizedPnl?.let(::BigDecimal) ?: BigDecimal.ZERO)
            .add(fillPnl).setScale(2, RoundingMode.HALF_UP)
        val currentAccount = paperDao.findAccount()
            ?: throw IllegalStateException("PAPER-счёт не найден.")
        val updatedCash = BigDecimal(currentAccount.cashBalance).add(proceeds).setScale(2, RoundingMode.HALF_UP)
        val now = System.currentTimeMillis()
        paperDao.updatePosition(position.copy(
            quantity = if (fullyClosed) position.quantity else remainingQuantity.toPlainString(),
            status = if (fullyClosed) "CLOSED" else "OPEN",
            exitPrice = executionPrice.stripTrailingZeros().toPlainString(),
            realizedPnl = accumulatedPnl.toPlainString(),
            entryCostRemaining = nextEntryCost.toPlainString(),
            closedAt = if (fullyClosed) now else null
        ))
        paperDao.updateCashBalance(updatedCash.toPlainString())
        paperDao.insertEvent(PaperEventEntity(
            eventType = if (fullyClosed) "PAPER_CLOSE" else "PAPER_PARTIAL_CLOSE",
            summary = (if (fullyClosed) "Закрыта" else "Частично закрыта") +
                " DEMO-позиция " + position.symbol + " (" + reason + "); закрыто: " +
                quantityToClose.stripTrailingZeros().toPlainString() + "; остаток: " +
                (if (fullyClosed) "0" else remainingQuantity.toPlainString()) +
                "; PnL сделки: " + fillPnl.toPlainString() + " USD; PnL накопленный: " +
                accumulatedPnl.toPlainString() + " USD.",
            occurredAt = now
        ))
        refreshRiskStateWithinTransaction()
    }

    private fun parsePositiveDecimal(value: String, label: String): BigDecimal {
        val parsed = try {
            BigDecimal(value)
        } catch (error: NumberFormatException) {
            throw IllegalArgumentException("$label содержит некорректное число.", error)
        }
        require(parsed > BigDecimal.ZERO) { "$label должно быть больше нуля." }
        return parsed
    }

    companion object {
        private val STARTING_BALANCE = BigDecimal("10000.00")
        private val MAX_POSITION_FRACTION = BigDecimal("0.10")
        private val MAX_TOTAL_EXPOSURE_FRACTION = BigDecimal("0.30")
        private val MAX_DAILY_LOSS_FRACTION = BigDecimal("0.03")
        private val MAX_DRAWDOWN_FRACTION = BigDecimal("0.10")
        // Explicit demo assumptions: 0.10% fee and 0.05% adverse slippage per side.
        private val BUY_EXECUTION_FACTOR = BigDecimal("1.0005").multiply(BigDecimal("1.001"))
        private val SELL_EXECUTION_FACTOR = BigDecimal("0.9995").multiply(BigDecimal("0.999"))
        private const val MAX_OPEN_POSITIONS = 5
    }
}
