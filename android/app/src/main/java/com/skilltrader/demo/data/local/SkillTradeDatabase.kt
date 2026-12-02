package com.skilltrader.demo.data.local

import android.content.Context
import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.room.Update
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "market_instruments")
data class MarketInstrumentEntity(
    @PrimaryKey val symbol: String,
    val displayName: String,
    val lastPrice: String,
    val changePercent: String,
    val quoteCurrency: String,
    val dataMode: String
)

@Entity(tableName = "paper_accounts")
data class PaperAccountEntity(
    @PrimaryKey val id: Int = 1,
    val initialBalance: String,
    val cashBalance: String,
    val riskDayKey: String? = null,
    val dailyStartEquity: String? = null,
    val peakEquity: String? = null,
    @ColumnInfo(defaultValue = "0") val tradingHalted: Boolean = false,
    val haltReason: String? = null
)

@Entity(tableName = "paper_positions")
data class PaperPositionEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val symbol: String,
    val quantity: String,
    val entryPrice: String,
    val openedAt: Long,
    val status: String = "OPEN",
    val exitPrice: String? = null,
    val realizedPnl: String? = null,
    val closedAt: Long? = null,
    val stopLossPrice: String? = null,
    val takeProfitPrice: String? = null,
    val entryCostRemaining: String? = null
)

@Entity(tableName = "paper_events")
data class PaperEventEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val eventType: String,
    val summary: String,
    val occurredAt: Long
)

@Dao
interface MarketDao {
    @Query("SELECT * FROM market_instruments ORDER BY symbol")
    fun observeInstruments(): Flow<List<MarketInstrumentEntity>>

    @Query("SELECT * FROM market_instruments WHERE symbol = :symbol LIMIT 1")
    suspend fun findInstrument(symbol: String): MarketInstrumentEntity?

    @Query("SELECT COUNT(*) FROM market_instruments")
    suspend fun countInstruments(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun replaceAll(instruments: List<MarketInstrumentEntity>)
}

@Dao
interface PaperDao {
    @Query("SELECT * FROM paper_accounts WHERE id = 1 LIMIT 1")
    fun observeAccount(): Flow<PaperAccountEntity?>

    @Query("SELECT * FROM paper_accounts WHERE id = 1 LIMIT 1")
    suspend fun findAccount(): PaperAccountEntity?

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun createAccount(account: PaperAccountEntity)

    @Update
    suspend fun updateAccount(account: PaperAccountEntity)

    @Query("UPDATE paper_accounts SET cashBalance = :cashBalance WHERE id = 1")
    suspend fun updateCashBalance(cashBalance: String)

    @Query("SELECT * FROM paper_positions WHERE status = 'OPEN' ORDER BY openedAt DESC")
    fun observeOpenPositions(): Flow<List<PaperPositionEntity>>

    @Query("SELECT * FROM paper_positions WHERE status = 'OPEN'")
    suspend fun findOpenPositions(): List<PaperPositionEntity>

    @Query("SELECT * FROM paper_positions WHERE id = :id LIMIT 1")
    suspend fun findPosition(id: Long): PaperPositionEntity?

    @Insert
    suspend fun insertPosition(position: PaperPositionEntity): Long

    @Update
    suspend fun updatePosition(position: PaperPositionEntity)

    @Insert
    suspend fun insertEvent(event: PaperEventEntity)

    @Query("SELECT * FROM paper_events ORDER BY occurredAt DESC LIMIT 50")
    fun observeRecentEvents(): Flow<List<PaperEventEntity>>
}

@Database(
    entities = [
        MarketInstrumentEntity::class,
        PaperAccountEntity::class,
        PaperPositionEntity::class,
        PaperEventEntity::class
    ],
    version = 4,
    exportSchema = true
)
abstract class SkillTradeDatabase : RoomDatabase() {
    abstract fun marketDao(): MarketDao
    abstract fun paperDao(): PaperDao

    companion object {
        private val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL("ALTER TABLE paper_positions ADD COLUMN stopLossPrice TEXT")
                database.execSQL("ALTER TABLE paper_positions ADD COLUMN takeProfitPrice TEXT")
            }
        }

        private val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL("ALTER TABLE paper_positions ADD COLUMN entryCostRemaining TEXT")
            }
        }

        private val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL("ALTER TABLE paper_accounts ADD COLUMN riskDayKey TEXT")
                database.execSQL("ALTER TABLE paper_accounts ADD COLUMN dailyStartEquity TEXT")
                database.execSQL("ALTER TABLE paper_accounts ADD COLUMN peakEquity TEXT")
                database.execSQL("ALTER TABLE paper_accounts ADD COLUMN tradingHalted INTEGER NOT NULL DEFAULT 0")
                database.execSQL("ALTER TABLE paper_accounts ADD COLUMN haltReason TEXT")
            }
        }

        @Volatile
        private var instance: SkillTradeDatabase? = null

        fun get(context: Context): SkillTradeDatabase =
            instance ?: synchronized(this) {
                instance ?: androidx.room.Room.databaseBuilder(
                    context.applicationContext,
                    SkillTradeDatabase::class.java,
                    "skilltrade-local.db"
                ).addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4).build().also { instance = it }
            }
    }
}
