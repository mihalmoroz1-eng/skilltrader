package com.skilltrader.demo.data

import android.content.Context
import com.skilltrader.demo.data.local.MarketDao
import com.skilltrader.demo.data.local.MarketInstrumentEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.math.BigDecimal

class MarketRepository(
    private val context: Context,
    private val marketDao: MarketDao
) {
    fun observeInstruments(): Flow<List<MarketInstrumentEntity>> =
        marketDao.observeInstruments()

    suspend fun seedDemoCatalogIfEmpty() = withContext(Dispatchers.IO) {
        if (marketDao.countInstruments() > 0) return@withContext

        val jsonText = try {
            context.assets.open("market/demo-instruments.json").bufferedReader().use { it.readText() }
        } catch (error: Exception) {
            throw IllegalStateException(
                "Не удалось открыть локальный каталог market/demo-instruments.json. " +
                    "Проверьте наличие файла в Android assets и пересоберите приложение.",
                error
            )
        }

        val instruments = try {
            parseDemoCatalog(jsonText)
        } catch (error: Exception) {
            throw IllegalStateException(
                "Локальный каталог DEMO повреждён или содержит некорректные данные. " +
                    "Проверьте schemaVersion, символы и числовые значения.",
                error
            )
        }

        marketDao.replaceAll(instruments)
    }

    internal fun parseDemoCatalog(source: String): List<MarketInstrumentEntity> {
        val root = JSONObject(source)
        require(root.optInt("schemaVersion") == 1) { "Unsupported demo catalog schema." }
        require(root.optString("dataMode") == "synthetic-demo") {
            "Only synthetic demo data is permitted in the offline seed catalog."
        }

        val quoteCurrency = root.optString("quoteCurrency")
        require(quoteCurrency.matches(Regex("[A-Z]{3,8}"))) { "Invalid quote currency." }

        val array = root.getJSONArray("instruments")
        require(array.length() in 1..50) { "Instrument count must be between 1 and 50." }

        return buildList {
            for (index in 0 until array.length()) {
                val item = array.getJSONObject(index)
                val symbol = item.getString("symbol")
                val name = item.getString("name").trim()
                val priceText = item.getString("price")
                val changeText = item.getString("changePercent")
                require(symbol.matches(Regex("[A-Z0-9]{3,20}"))) { "Invalid instrument symbol." }
                require(name.isNotBlank() && name.length <= 60) { "Invalid instrument name." }

                val price = BigDecimal(priceText)
                val change = BigDecimal(changeText)
                require(price > BigDecimal.ZERO && price.scale() <= 8) { "Invalid instrument price." }
                require(change >= BigDecimal("-100") && change <= BigDecimal("1000")) {
                    "Invalid instrument daily change."
                }

                add(
                    MarketInstrumentEntity(
                        symbol = symbol,
                        displayName = name,
                        lastPrice = price.stripTrailingZeros().toPlainString(),
                        changePercent = change.stripTrailingZeros().toPlainString(),
                        quoteCurrency = quoteCurrency,
                        dataMode = "SYNTHETIC_DEMO"
                    )
                )
            }
        }.also { parsed ->
            require(parsed.map { it.symbol }.distinct().size == parsed.size) {
                "Duplicate instrument symbols are not allowed."
            }
        }
    }
}
