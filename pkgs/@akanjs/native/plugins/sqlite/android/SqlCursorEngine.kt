package com.akanjs.plugins.sqlite

import android.database.Cursor
import android.database.CursorWindow
import android.database.sqlite.SQLiteBlobTooBigException
import android.database.sqlite.SQLiteCursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteProgram
import com.akanjs.runtime.AkanNativeErrorCode
import org.json.JSONObject

/**
 * Android 10 to 14: a SQLiteCursor over a CursorWindow. Paths below are in the android-10.0.0_r47 and
 * android-14.0.0_r1 sources; both behave alike.
 * - A cursor whose rows do not fit its window runs its statement again from the start for the next ones
 *   (SQLiteCursor.fillWindow), and an INSERT … RETURNING would insert twice. So the statement runs once, by
 *   asking for the row count, into a window of [WINDOW_BYTES] that is read directly, and never through the
 *   cursor. The window is shared memory whose pages exist only once written (CursorWindow.cpp), so a small
 *   result costs what it holds.
 * - The first fill steps through every row whether or not it fits (nativeExecuteForCursorWindow with
 *   countAllRows), so the statement has always run to its end.
 * - It needs no transaction, and takes a pragma's result row, which SQLiteStatement.execute() refuses before
 *   Android 15: what SQLite does not run inside a transaction goes this way on every version.
 */
internal object SqlCursorEngine : SqlEngine {
    private const val WINDOW_MB = 64
    private const val WINDOW_BYTES = (WINDOW_MB shl 20).toLong()
    private const val TOO_MUCH =
        "the rows are more than $WINDOW_MB MB, the most Android 10 to 14 return from one query; read them in parts (LIMIT, substr())"

    /**
     * A SELECT compiled before its table changed keeps its old column names in Android's statement cache, and
     * a cursor reads them before the first step. With room for one, the statements that count the changes push
     * it out. LruCache takes no size of 0.
     */
    override fun opened(db: SQLiteDatabase) = db.setMaxSqlCacheSize(1)

    override fun run(db: SQLiteDatabase, sql: String, values: List<Any?>, collect: Boolean): SqlRows =
        db.rawQueryWithFactory({ _, driver, table, query ->
            bind(query, values)
            SQLiteCursor(driver, table, query)
        }, sql, null, "").use { cursor ->
            val window = CursorWindow(null, WINDOW_BYTES)
            (cursor as SQLiteCursor).window = window // the cursor closes it
            val count = try {
                cursor.count
            } catch (e: SQLiteBlobTooBigException) {
                // SQLite's own limit has the same class; this message is CursorWindow's, for a first row that does not fit.
                if (e.message?.startsWith("Row too big") != true) throw e
                if (collect) throw SqlFailure(AkanNativeErrorCode.INVALID_ARGS, TOO_MUCH) else 0
            }
            val names = cursor.columnNames.toList()
            if (collect && window.numRows < count) throw SqlFailure(AkanNativeErrorCode.INVALID_ARGS, TOO_MUCH)
            SqlRows(names, List(if (collect) count else 0) { row(window, it, names) })
        }

    /**
     * SQLiteProgram hides its parameter count; bind() beyond it throws IllegalArgumentException
     * (SQLiteProgram.java bind), so the count is found by probing.
     */
    private fun bind(statement: SQLiteProgram, values: List<Any?>) {
        var expected = 0
        while (true) {
            try {
                statement.bindNull(expected + 1)
                expected++
            } catch (e: IllegalArgumentException) {
                break
            }
        }
        if (expected != values.size) throw wrongCount(expected, values.size)
        statement.clearBindings()
        values.forEachIndexed { i, value ->
            when (value) {
                null -> statement.bindNull(i + 1)
                is Long -> statement.bindLong(i + 1, value)
                is Double -> statement.bindDouble(i + 1, value)
                is String -> statement.bindString(i + 1, value)
                is ByteArray -> statement.bindBlob(i + 1, value)
            }
        }
    }

    /** A later column with the same name replaces an earlier one. */
    private fun row(window: CursorWindow, at: Int, names: List<String>): Map<String, Any> {
        val row = LinkedHashMap<String, Any>(names.size)
        names.forEachIndexed { i, name ->
            row[name] = when (window.getType(at, i)) {
                Cursor.FIELD_TYPE_INTEGER -> window.getLong(at, i)
                Cursor.FIELD_TYPE_FLOAT -> realValue(window.getDouble(at, i))
                Cursor.FIELD_TYPE_STRING -> window.getString(at, i)
                Cursor.FIELD_TYPE_BLOB -> blobValue(window.getBlob(at, i))
                else -> JSONObject.NULL
            }
        }
        return row
    }
}
