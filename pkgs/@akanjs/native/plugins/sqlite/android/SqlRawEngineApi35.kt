package com.akanjs.plugins.sqlite

import android.database.sqlite.SQLiteCursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteRawStatement
import org.json.JSONObject

/**
 * Android 15 and later: SQLiteRawStatement, which steps a statement row by row, so a result has no limit
 * but memory. Raw statements need a transaction (SQLiteRawStatement.java:169 in the android-36.1 sources).
 */
internal object SqlRawEngineApi35 : SqlEngine {
    override fun run(db: SQLiteDatabase, sql: String, values: List<Any?>, collect: Boolean): SqlRows =
        db.createRawStatement(sql).use { statement ->
            val expected = statement.parameterCount
            if (expected != values.size) throw wrongCount(expected, values.size)
            values.forEachIndexed { i, value -> bind(statement, i + 1, value) }
            val rows = ArrayList<Map<String, Any>>()
            // Column names after the first step: a statement from Android's cache that SQLite
            // recompiles for a changed schema reports its new columns only then.
            var columns: List<String>? = null
            while (statement.step()) {
                val names = columns ?: names(statement).also { columns = it }
                if (collect) rows.add(row(statement, names))
            }
            SqlRows(columns ?: namesWithoutRow(db, sql, statement), rows)
        }

    private fun names(statement: SQLiteRawStatement) = List(statement.resultColumnCount) { statement.getColumnName(it) }

    /**
     * Android 15's getColumnName needs a row (SQLiteRawStatement.cpp throwIfInvalidColumn; 16 does not). A cursor has
     * the names once compiled and runs nothing before it is asked for rows; with [statement] still open it is compiled
     * anew, so an older one from Android's cache is not used.
     */
    private fun namesWithoutRow(db: SQLiteDatabase, sql: String, statement: SQLiteRawStatement): List<String> =
        if (statement.resultColumnCount == 0) emptyList()
        else db.rawQueryWithFactory({ _, driver, table, query -> SQLiteCursor(driver, table, query) }, sql, null, "").use { it.columnNames.toList() }

    private fun bind(statement: SQLiteRawStatement, index: Int, value: Any?) {
        when (value) {
            null -> statement.bindNull(index)
            is Long -> statement.bindLong(index, value)
            is Double -> statement.bindDouble(index, value)
            is String -> statement.bindText(index, value)
            is ByteArray -> statement.bindBlob(index, value) // the two-argument form has no length > 0 check
        }
    }

    /** A later column with the same name replaces an earlier one. */
    private fun row(statement: SQLiteRawStatement, names: List<String>): Map<String, Any> {
        val row = LinkedHashMap<String, Any>(names.size)
        names.forEachIndexed { i, name ->
            row[name] = when (statement.getColumnType(i)) {
                SQLiteRawStatement.SQLITE_DATA_TYPE_INTEGER -> statement.getColumnLong(i)
                SQLiteRawStatement.SQLITE_DATA_TYPE_FLOAT -> realValue(statement.getColumnDouble(i))
                SQLiteRawStatement.SQLITE_DATA_TYPE_TEXT -> statement.getColumnText(i)
                SQLiteRawStatement.SQLITE_DATA_TYPE_BLOB -> blobValue(statement.getColumnBlob(i))
                else -> JSONObject.NULL
            }
        }
        return row
    }
}
