package com.akanjs.plugins.sqlite

import android.database.DatabaseUtils
import android.database.sqlite.SQLiteBindOrColumnIndexOutOfRangeException
import android.database.sqlite.SQLiteBlobTooBigException
import android.database.sqlite.SQLiteConstraintException
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteDatatypeMismatchException
import android.database.sqlite.SQLiteException
import android.os.Build
import com.akanjs.runtime.AkanNativeBase64
import com.akanjs.runtime.AkanNativeErrorCode
import org.json.JSONObject
import java.io.File

/**
 * One database file and its single connection, with the framework's android.database.sqlite (no AndroidX).
 * Paths below are in the android-36.1 SDK sources, android/database/sqlite/. Every call comes from the
 * plugin's worker thread.
 * - journal_mode DELETE, set explicitly: any WAL (also Android's default "compatibility WAL",
 *   SQLiteDatabaseConfiguration.java:309-317) makes a pool of several connections
 *   (SQLiteConnectionPool.java:1077-1088), and connection state (last_insert_rowid, TEMP tables,
 *   pragmas) would then depend on which connection a statement lands on. An explicit journal mode
 *   turns compatibility WAL off (SQLiteDatabaseConfiguration.java:226-229), so there is one.
 * - A statement outside the app's own BEGIN runs in a transaction of its own (BEGIN IMMEDIATE … COMMIT,
 *   what autocommit does anyway), which SQLiteRawStatement needs.
 * - BEGIN / COMMIT / ROLLBACK go to execSQL, which runs them as Android's transaction of this
 *   thread (SQLiteSession.executeSpecial). Statements SQLite refuses inside a transaction
 *   (VACUUM, DETACH, and pragmas such as foreign_keys or journal_mode) run without one when none is open.
 * - changes and lastInsertId come from `SELECT total_changes()` / `last_insert_rowid()` on the same
 *   connection: SQLiteDatabase.getLastInsertRowId() goes through a native int
 *   (SQLiteConnection.java:182), which would cut rowids above 2^31.
 * - One statement per call: Android compiles the first and drops the rest (SqlStatements.kt).
 */
internal class SqlConnection(file: File, private val engine: SqlEngine = engineOfThisAndroid()) {
    class Outcome(val columns: List<String>, val rows: List<Map<String, Any>>, val changes: Long, val lastInsertId: Long)

    private val db: SQLiteDatabase = SQLiteDatabase.openDatabase(
        file,
        SQLiteDatabase.OpenParams.Builder().addOpenFlags(SQLiteDatabase.CREATE_IF_NECESSARY).setJournalMode("DELETE").build(),
    ).also {
        it.setForeignKeyConstraintsEnabled(true)
        engine.opened(it)
    }

    /** An open BEGIN of this thread would keep the connection: roll it back first. */
    fun close() {
        while (db.inTransaction()) db.endTransaction()
        db.close()
    }

    fun run(sql: String, params: List<Any>, collect: Boolean): Outcome {
        val values = values(params)
        when (SqlStatements.count(sql)) {
            0 -> throw SqlFailure(AkanNativeErrorCode.INVALID_ARGS, "sql holds no statement")
            1 -> Unit
            else -> throw SqlFailure(AkanNativeErrorCode.INVALID_ARGS, "sql must be one statement; run them one call at a time")
        }
        SqlStatements.refused(sql)?.let { throw SqlFailure(AkanNativeErrorCode.NOT_ALLOWED, it) }
        val type = DatabaseUtils.getSqlStatementType(sql)
        if (type == DatabaseUtils.STATEMENT_BEGIN || type == DatabaseUtils.STATEMENT_COMMIT || type == DatabaseUtils.STATEMENT_ABORT) {
            if (values.isNotEmpty()) throw wrongCount(0, values.size)
            db.execSQL(sql)
            return Outcome(emptyList(), emptyList(), 0, lastInsertId())
        }
        val refusedInTransaction = type == DatabaseUtils.STATEMENT_UNPREPARED ||
            sql.trimStart().startsWith("VACUUM", ignoreCase = true) || (type == DatabaseUtils.STATEMENT_PRAGMA && !collect)
        if (refusedInTransaction && !db.inTransaction()) {
            SqlCursorEngine.run(db, sql, values, collect = false)
            return Outcome(emptyList(), emptyList(), 0, lastInsertId())
        }
        return transaction {
            val before = totalChanges()
            val result = engine.run(db, sql, values, collect)
            Outcome(result.columns, result.rows, totalChanges() - before, lastInsertId())
        }
    }

    /** Runs `block` in the app's open transaction, or in one of its own. */
    private inline fun <T> transaction(block: () -> T): T {
        if (db.inTransaction()) return block()
        db.beginTransactionNonExclusive()
        try {
            val result = block()
            db.setTransactionSuccessful()
            return result
        } finally {
            db.endTransaction()
        }
    }

    private fun totalChanges() = DatabaseUtils.longForQuery(db, "SELECT total_changes()", null)

    private fun lastInsertId() = DatabaseUtils.longForQuery(db, "SELECT last_insert_rowid()", null)

    /** params → null, Long (safe integers and booleans), Double, String or ByteArray ({ base64 }). */
    private fun values(params: List<Any>): List<Any?> = params.mapIndexed { i, value ->
        when (value) {
            JSONObject.NULL -> null
            is String -> value
            is Boolean -> if (value) 1L else 0L
            is Number -> {
                val d = value.toDouble()
                when {
                    !d.isFinite() -> invalidParam(i)
                    // bun:sqlite's rule on desktop, made explicit: safe integers are INTEGER, the rest REAL
                    d == Math.floor(d) && Math.abs(d) <= MAX_SAFE -> d.toLong()
                    else -> d
                }
            }
            is JSONObject -> {
                val text = value.opt("base64")
                if (value.length() != 1 || text !is String) invalidParam(i)
                AkanNativeBase64.decode(text) ?: invalidParam(i)
            }
            else -> invalidParam(i)
        }
    }

    private fun invalidParam(i: Int): Nothing =
        throw SqlFailure(AkanNativeErrorCode.INVALID_ARGS, "params[$i] must be a string, number, boolean, null or { base64 }")

    companion object {
        private const val MAX_SAFE = 9007199254740991.0

        fun engineOfThisAndroid(): SqlEngine = if (Build.VERSION.SDK_INT >= 35) SqlRawEngineApi35 else SqlCursorEngine

        /**
         * The refusal the page gets. SQL errors the caller can fix are INVALID_ARGS (src/common.ts
         * sqliteCode): the plain SQLiteException is SQLITE_ERROR (syntax, no such table); the rest are
         * I/O, locking, full disk. IllegalStateException is e.g. a COMMIT without BEGIN.
         */
        fun failureOf(e: Throwable): SqlFailure = when (e) {
            is SqlFailure -> e
            is SQLiteConstraintException, is SQLiteDatatypeMismatchException, is SQLiteBindOrColumnIndexOutOfRangeException,
            is SQLiteBlobTooBigException, is IllegalStateException, is IllegalArgumentException ->
                SqlFailure(AkanNativeErrorCode.INVALID_ARGS, e.message ?: e.toString())
            is SQLiteException -> {
                val code = if (e.javaClass == SQLiteException::class.java) AkanNativeErrorCode.INVALID_ARGS else AkanNativeErrorCode.INTERNAL
                SqlFailure(code, e.message ?: e.toString())
            }
            else -> SqlFailure(AkanNativeErrorCode.INTERNAL, e.toString())
        }
    }
}
