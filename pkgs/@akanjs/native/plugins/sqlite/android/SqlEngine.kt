package com.akanjs.plugins.sqlite

import android.database.sqlite.SQLiteDatabase
import com.akanjs.runtime.AkanNativeErrorCode
import org.json.JSONObject
import java.util.Base64

/** A refusal and the code the page reads. */
internal class SqlFailure(val code: String, message: String) : Exception(message)

/** What a statement returned: its column names and, where asked for, its rows. */
internal class SqlRows(val columns: List<String>, val rows: List<Map<String, Any>>)

/**
 * One way to run a compiled statement. The values are null, Long, Double, String or ByteArray. Both ways
 * give the same answers to test/vectors/statements.json (scripts/sqlite-vectors.ts runs them on a device).
 */
internal interface SqlEngine {
    /** Before the first statement of a connection. */
    fun opened(db: SQLiteDatabase) = Unit

    /** Runs [sql] once and to its end. Without [collect] it returns no rows. */
    fun run(db: SQLiteDatabase, sql: String, values: List<Any?>, collect: Boolean): SqlRows
}

internal fun wrongCount(expected: Int, given: Int) = SqlFailure(AkanNativeErrorCode.INVALID_ARGS, "sql expects $expected values, got $given")

/** Column values as the bridge carries them. */
internal fun blobValue(bytes: ByteArray?): Any = JSONObject().put("base64", Base64.getEncoder().encodeToString(bytes ?: ByteArray(0)))

/** JSON has no Infinity (and JSONObject refuses it). */
internal fun realValue(real: Double): Any = if (real.isFinite()) real else JSONObject.NULL
