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
 * - BEGIN / COMMIT / ROLLBACK are Android's transaction of this thread, which SQLiteRawStatement asks for.
 *   Statements SQLite refuses or ignores inside a transaction (VACUUM, DETACH, and pragmas such as
 *   foreign_keys or journal_mode) run without one when none is open.
 * - Android's session does not see SQLite end a transaction itself, nor refuse to: see [commit] and [ended].
 * - A ";" in front of a statement hides it from the session, which takes some texts for a BEGIN, COMMIT or
 *   ROLLBACK (DatabaseUtils.getSqlStatementType).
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
        try {
            if (db.inTransaction()) db.endTransaction()
        } catch (e: SQLiteException) {
            // Closing rolls back what is still open, and nobody waits for this answer.
        }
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
        val text = SqlStatements.fromFirstWord(sql)
        val kind = SqlStatements.kind(text)
        if (kind == SqlStatements.Kind.BEGIN || kind == SqlStatements.Kind.COMMIT || kind == SqlStatements.Kind.ROLLBACK) {
            if (values.isNotEmpty()) throw wrongCount(0, values.size)
            when (kind) {
                SqlStatements.Kind.BEGIN -> begin()
                SqlStatements.Kind.COMMIT -> commit()
                else -> db.endTransaction()
            }
            return Outcome(emptyList(), emptyList(), 0, lastInsertId())
        }
        if (kind == SqlStatements.Kind.OUTSIDE && !db.inTransaction()) {
            val result = SqlCursorEngine.run(db, text, values, collect)
            return Outcome(result.columns, result.rows, 0, lastInsertId())
        }
        val type = DatabaseUtils.getSqlStatementType(text)
        val isMistaken = type == DatabaseUtils.STATEMENT_BEGIN || type == DatabaseUtils.STATEMENT_COMMIT || type == DatabaseUtils.STATEMENT_ABORT
        return transaction {
            val before = totalChanges()
            val result = engine.run(db, if (isMistaken) ";$text" else text, values, collect)
            Outcome(result.columns, result.rows, totalChanges() - before, lastInsertId())
        }
    }

    /** Android would count a second BEGIN and send nothing, and the next COMMIT would leave the first one open. */
    private fun begin() {
        if (db.inTransaction()) throw SqlFailure(AkanNativeErrorCode.INVALID_ARGS, "cannot start a transaction within a transaction")
        db.beginTransaction()
    }

    /**
     * SQLite keeps a transaction open whose COMMIT it refuses (a deferred foreign key), and the session forgets it: then
     * every later BEGIN fails. So SQLite commits first, unseen, and the session ends an empty transaction.
     */
    private fun commit() {
        if (db.inTransaction()) {
            try {
                db.execSQL(";COMMIT")
            } catch (e: SQLiteException) {
                if (ended()) db.endTransaction()
                throw e
            }
            db.execSQL(";BEGIN")
        }
        db.setTransactionSuccessful()
        db.endTransaction()
    }

    /**
     * Whether SQLite has ended the transaction by itself (INSERT OR ROLLBACK, RAISE(ROLLBACK), a full disk). It then has
     * an empty one instead, which the session can end.
     */
    private fun ended(): Boolean = try {
        db.execSQL(";BEGIN")
        true
    } catch (e: SQLiteException) {
        false
    }

    /** After a COMMIT that SQLite refused and the session forgot (see [commit]), or the empty one of [ended]. */
    private fun rollbackForgotten() = try {
        db.execSQL(";ROLLBACK")
    } catch (e: SQLiteException) {
        // SQLite had ended it by itself.
    }

    /** Runs `block` in the app's open transaction, or in one of its own. */
    private inline fun <T> transaction(block: () -> T): T {
        val isOwn = !db.inTransaction()
        if (isOwn) db.beginTransactionNonExclusive()
        try {
            val result = block()
            if (isOwn) {
                db.setTransactionSuccessful()
                db.endTransaction()
            }
            return result
        } catch (e: Throwable) {
            val isEnded = e is SQLiteException && ended()
            if (db.inTransaction() && (isOwn || isEnded)) db.endTransaction()
            else if (isOwn) rollbackForgotten()
            throw e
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
