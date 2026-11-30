package com.skilltrader.demo.data

import android.content.Context
import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.skilltrader.demo.data.local.SkillTradeDatabase
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SkillTradePersistenceInstrumentedTest {
    private val context: Context
        get() = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun jsonCatalogSeedsRoomAndPaperPositionSettlesLocally() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            val marketRepository = MarketRepository(context, database.marketDao())
            marketRepository.seedDemoCatalogIfEmpty()

            assertEquals(3, database.marketDao().countInstruments())
            val bitcoin = database.marketDao().findInstrument("BTCUSDT")
            assertNotNull(bitcoin)
            assertEquals("SYNTHETIC_DEMO", bitcoin?.dataMode)
            assertEquals("67250", bitcoin?.lastPrice)

            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            assertEquals("10000.00", database.paperDao().findAccount()?.cashBalance)

            paperRepository.openDemoPosition("BTCUSDT", "0.001")
            val opened = database.paperDao().observeOpenPositions().first().single()
            assertEquals("PAPER_OPEN", paperRepository.recentEvents.first().first().eventType)
            assertEquals("0.001", opened.quantity)
            assertEquals("9932.65", database.paperDao().findAccount()?.cashBalance)

            paperRepository.closeDemoPosition(opened.id)
            assertTrue(database.paperDao().observeOpenPositions().first().isEmpty())

            val closed = database.paperDao().findPosition(opened.id)
            assertEquals("CLOSED", closed?.status)
            assertEquals("-0.20", closed?.realizedPnl)
            assertEquals("9999.80", database.paperDao().findAccount()?.cashBalance)
            val history = paperRepository.recentEvents.first()
            assertEquals(2, history.size)
            assertEquals(listOf("PAPER_CLOSE", "PAPER_OPEN"), history.map { it.eventType })
        } finally {
            database.close()
        }
    }

    @Test
    fun partialCloseKeepsRemainderAndAccumulatesRealizedPnl() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            MarketRepository(context, database.marketDao()).seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            paperRepository.openDemoPosition("BTCUSDT", "0.001")
            val position = database.paperDao().findOpenPositions().single()

            paperRepository.closeDemoPositionPartially(position.id, "0.0005")

            val partiallyClosed = database.paperDao().findPosition(position.id)
            assertEquals("OPEN", partiallyClosed?.status)
            assertEquals("0.0005", partiallyClosed?.quantity)
            assertEquals("-0.11", partiallyClosed?.realizedPnl)
            assertEquals("33.67", partiallyClosed?.entryCostRemaining)
            assertEquals("9966.22", database.paperDao().findAccount()?.cashBalance)
            assertEquals("PAPER_PARTIAL_CLOSE", paperRepository.recentEvents.first().first().eventType)

            paperRepository.closeDemoPosition(position.id)
            val fullyClosed = database.paperDao().findPosition(position.id)
            assertEquals("CLOSED", fullyClosed?.status)
            assertEquals("-0.21", fullyClosed?.realizedPnl)
            assertEquals("0.00", fullyClosed?.entryCostRemaining)
            assertEquals("9999.79", database.paperDao().findAccount()?.cashBalance)
        } finally {
            database.close()
        }
    }

    @Test
    fun partialCloseRejectsQuantityAboveOpenAmountWithoutMutation() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            MarketRepository(context, database.marketDao()).seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            paperRepository.openDemoPosition("BTCUSDT", "0.001")
            val position = database.paperDao().findOpenPositions().single()

            var rejected = false
            try {
                paperRepository.closeDemoPositionPartially(position.id, "0.0011")
            } catch (_: IllegalArgumentException) {
                rejected = true
            }

            assertTrue("Cannot partially close more than the open quantity.", rejected)
            assertEquals("0.001", database.paperDao().findPosition(position.id)?.quantity)
            assertEquals("9932.65", database.paperDao().findAccount()?.cashBalance)
        } finally {
            database.close()
        }
    }

    @Test
    fun stopLossClosesPositionWhenMarketPriceCrossesLevel() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            val marketRepository = MarketRepository(context, database.marketDao())
            marketRepository.seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            paperRepository.openDemoPosition("BTCUSDT", "0.001")
            val position = database.paperDao().findOpenPositions().single()
            paperRepository.setProtection(position.id, "67000", "68000")
            assertEquals("67000", database.paperDao().findPosition(position.id)?.stopLossPrice)
            val current = database.marketDao().findInstrument("BTCUSDT")!!
            database.marketDao().replaceAll(listOf(current.copy(lastPrice = "66900")))
            assertEquals(1, paperRepository.evaluateProtectionTriggers())
            assertEquals("CLOSED", database.paperDao().findPosition(position.id)?.status)
            assertTrue(database.paperDao().findOpenPositions().isEmpty())
            assertTrue(paperRepository.recentEvents.first().any { it.summary.contains("STOP_LOSS") })
        } finally {
            database.close()
        }
    }

    @Test
    fun takeProfitClosesPositionWhenMarketPriceCrossesLevel() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            val marketRepository = MarketRepository(context, database.marketDao())
            marketRepository.seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            paperRepository.openDemoPosition("BTCUSDT", "0.001")
            val position = database.paperDao().findOpenPositions().single()
            paperRepository.setProtection(position.id, null, "68000")
            val current = database.marketDao().findInstrument("BTCUSDT")!!
            database.marketDao().replaceAll(listOf(current.copy(lastPrice = "68100")))
            assertEquals(1, paperRepository.evaluateProtectionTriggers())
            assertEquals("CLOSED", database.paperDao().findPosition(position.id)?.status)
            assertTrue(paperRepository.recentEvents.first().any { it.summary.contains("TAKE_PROFIT") })
        } finally {
            database.close()
        }
    }

    @Test
    fun invalidLongProtectionLevelsAreRejected() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            MarketRepository(context, database.marketDao()).seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            paperRepository.openDemoPosition("BTCUSDT", "0.001")
            val position = database.paperDao().findOpenPositions().single()
            var rejected = false
            try {
                paperRepository.setProtection(position.id, "68000", "67000")
            } catch (_: IllegalArgumentException) {
                rejected = true
            }
            assertTrue("Long SL must be below entry and TP above entry.", rejected)
            assertEquals(null, database.paperDao().findPosition(position.id)?.stopLossPrice)
            assertEquals(null, database.paperDao().findPosition(position.id)?.takeProfitPrice)
        } finally {
            database.close()
        }
    }

    @Test
    fun dailyLossLimitBlocksNewPaperPositions() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            MarketRepository(context, database.marketDao()).seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            paperRepository.openDemoPosition("BTCUSDT", "0.0148")

            val bitcoin = database.marketDao().findInstrument("BTCUSDT")!!
            database.marketDao().replaceAll(listOf(bitcoin.copy(lastPrice = "45000")))
            val riskAccount = paperRepository.evaluateRiskLimits()

            assertTrue(riskAccount.tradingHalted)
            assertEquals("DAILY_LOSS", riskAccount.haltReason)
            var rejected = false
            try {
                paperRepository.openDemoPosition("BTCUSDT", "0.0001")
            } catch (_: IllegalArgumentException) {
                rejected = true
            }
            assertTrue("Daily loss threshold must block additional PAPER entries.", rejected)
            assertEquals(1, database.paperDao().findOpenPositions().size)
        } finally {
            database.close()
        }
    }

    @Test
    fun dailyLossHaltResetsAtNextUtcDay() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            MarketRepository(context, database.marketDao()).seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            paperRepository.openDemoPosition("BTCUSDT", "0.0148")

            val bitcoin = database.marketDao().findInstrument("BTCUSDT")!!
            database.marketDao().replaceAll(listOf(bitcoin.copy(lastPrice = "45000")))
            assertEquals("DAILY_LOSS", paperRepository.evaluateRiskLimits().haltReason)

            val haltedAccount = database.paperDao().findAccount()!!
            database.paperDao().updateAccount(haltedAccount.copy(riskDayKey = "2000-01-01"))
            val nextDayAccount = paperRepository.evaluateRiskLimits()

            assertTrue(!nextDayAccount.tradingHalted)
            assertEquals(null, nextDayAccount.haltReason)
            assertTrue(nextDayAccount.dailyStartEquity != null)
            assertTrue(nextDayAccount.riskDayKey != "2000-01-01")
        } finally {
            database.close()
        }
    }

    @Test
    fun portfolioDrawdownLimitPersistsAsTradingHalt() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            MarketRepository(context, database.marketDao()).seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()
            paperRepository.openDemoPosition("BTCUSDT", "0.0148")
            paperRepository.openDemoPosition("ETHUSDT", "0.283")
            paperRepository.openDemoPosition("SOLUSDT", "6.70")

            val account = database.paperDao().findAccount()!!
            database.paperDao().updateAccount(account.copy(dailyStartEquity = "0.00", peakEquity = "1000000.00"))
            val instruments = listOf("BTCUSDT", "ETHUSDT", "SOLUSDT").map { symbol ->
                database.marketDao().findInstrument(symbol)!!.copy(lastPrice = "1")
            }
            database.marketDao().replaceAll(instruments)

            val riskAccount = paperRepository.evaluateRiskLimits()
            assertTrue(riskAccount.tradingHalted)
            assertEquals("MAX_DRAWDOWN", riskAccount.haltReason)

            var rejected = false
            try {
                paperRepository.openDemoPosition("BTCUSDT", "0.0001")
            } catch (_: IllegalArgumentException) {
                rejected = true
            }
            assertTrue("Portfolio drawdown must permanently halt new PAPER entries.", rejected)
            assertEquals("MAX_DRAWDOWN", database.paperDao().findAccount()?.haltReason)
        } finally {
            database.close()
        }
    }

    @Test
    fun oversizedPaperPositionIsRejectedWithoutChangingAccount() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            MarketRepository(context, database.marketDao()).seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()

            var rejected = false
            try {
                paperRepository.openDemoPosition("BTCUSDT", "0.02")
            } catch (_: IllegalArgumentException) {
                rejected = true
            }

            assertTrue("Position above 10% of starting balance must be rejected.", rejected)
            assertTrue(database.paperDao().observeOpenPositions().first().isEmpty())
            assertEquals("10000.00", database.paperDao().findAccount()?.cashBalance)
        } finally {
            database.close()
        }
    }

    @Test
    fun totalOpenExposureCannotExceedThirtyPercentOfInitialBalance() = runBlocking {
        val database = newInMemoryDatabase()
        try {
            MarketRepository(context, database.marketDao()).seedDemoCatalogIfEmpty()
            val paperRepository = PaperRepository(database)
            paperRepository.initializeAccount()

            paperRepository.openDemoPosition("BTCUSDT", "0.0148")
            paperRepository.openDemoPosition("ETHUSDT", "0.2835")
            paperRepository.openDemoPosition("SOLUSDT", "6.71")

            var rejected = false
            try {
                paperRepository.openDemoPosition("BTCUSDT", "0.0001")
            } catch (_: IllegalArgumentException) {
                rejected = true
            }

            assertTrue("Aggregate open exposure above 30% must be rejected.", rejected)
            assertEquals(3, database.paperDao().findOpenPositions().size)
            assertEquals("7005.86", database.paperDao().findAccount()?.cashBalance)
        } finally {
            database.close()
        }
    }

    private fun newInMemoryDatabase(): SkillTradeDatabase =
        Room.inMemoryDatabaseBuilder(context, SkillTradeDatabase::class.java).build()
}
