package com.akanjs.plugins.sqlite

import android.database.DatabaseUtils
import android.database.sqlite.SQLiteDatabase
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Base64
import kotlin.system.exitProcess

/**
 * test/vectors/statements.json on a device, over the engines its Android has: both from Android 15 on, the
 * cursor before. Started without an app (app_process) by scripts/sqlite-vectors.ts, which reads the summary.
 */
fun main(args: Array<String>) {
    val folder = File(args[0])
    val cases = JSONObject(File(folder, "statements.json").readText()).getJSONArray("cases").items<JSONObject>()
    val sqlite = SQLiteDatabase.create(null).use { DatabaseUtils.stringForQuery(it, "SELECT sqlite_version()", null) }
    val engines = if (Build.VERSION.SDK_INT >= 35) listOf("raw" to SqlRawEngineApi35, "cursor" to SqlCursorEngine) else listOf("cursor" to SqlCursorEngine)
    var failed = 0
    for ((name, engine) in engines) {
        var passed = 0
        val skipped = ArrayList<String>()
        for (case in cases) {
            val title = case.getString("name")
            if (case.optString("engine", name) != name) continue
            if (!atLeast(sqlite, case.optString("sqlite", "3"))) {
                skipped.add(title)
                continue
            }
            val file = File(folder, "vectors.db")
            SQLiteDatabase.deleteDatabase(file)
            val connection = SqlConnection(file, engine)
            val problem = try {
                case.getJSONArray("steps").items<JSONObject>().firstNotNullOfOrNull { problem(connection, it) }
            } finally {
                connection.close()
            }
            if (problem == null) passed++ else {
                failed++
                println("FAIL $name: $title: $problem")
            }
        }
        println("sqlite vectors, $name engine, API ${Build.VERSION.SDK_INT}, SQLite $sqlite: $passed passed" + if (skipped.isEmpty()) "" else ", needs a newer SQLite: ${skipped.joinToString()}")
    }
    exitProcess(if (failed == 0) 0 else 1)
}

private fun atLeast(version: String, wanted: String): Boolean {
    val have = version.split(".").map { it.toInt() }
    wanted.split(".").map { it.toInt() }.forEachIndexed { i, part -> if (have[i] != part) return have[i] > part }
    return true
}

private fun problem(connection: SqlConnection, step: JSONObject): String? {
    val collect = step.has("query")
    val sql = step.getString(if (collect) "query" else "execute")
    val outcome = try {
        connection.run(sql, step.optJSONArray("params")?.items() ?: emptyList(), collect)
    } catch (e: Throwable) {
        val failure = SqlConnection.failureOf(e)
        val asSaid = failure.code == step.optString("fails") && failure.message.orEmpty().contains(step.optString("says"))
        return if (asSaid) null else "$sql: ${failure.code}: ${failure.message}"
    }
    if (step.has("fails")) return "$sql: ran, but should fail"
    val rows = JSONArray(outcome.rows.map { JSONObject(it) })
    step.optJSONObject("gives")?.let { wanted ->
        val given = if (collect) JSONObject().put("columns", JSONArray(outcome.columns)).put("rows", rows)
        else JSONObject().put("changes", outcome.changes).apply { if (wanted.has("lastInsertId")) put("lastInsertId", outcome.lastInsertId) }
        if (!same(given, wanted)) return "$sql: gives $given, not $wanted"
    }
    if (step.has("count")) {
        val last = rows.optJSONObject(rows.length() - 1)
        if (rows.length() != step.getInt("count") || !same(last, step.getJSONObject("last"))) return "$sql: ${rows.length()} rows, the last $last"
    }
    step.optJSONObject("bytes")?.let { wanted ->
        for (column in wanted.keys()) {
            val length = Base64.getDecoder().decode(rows.getJSONObject(0).getJSONObject(column).getString("base64")).size
            if (length != wanted.getInt(column)) return "$sql: $column is $length bytes"
        }
    }
    return null
}

@Suppress("UNCHECKED_CAST")
private fun <T : Any> JSONArray.items(): List<T> = List(length()) { get(it) as T }

private fun same(a: Any?, b: Any?): Boolean = when {
    a is JSONObject && b is JSONObject -> a.keys().asSequence().toSet() == b.keys().asSequence().toSet() && a.keys().asSequence().all { same(a.get(it), b.get(it)) }
    a is JSONArray && b is JSONArray -> a.length() == b.length() && (0 until a.length()).all { same(a.get(it), b.get(it)) }
    a is Number && b is Number -> if (a is Double || b is Double) a.toDouble() == b.toDouble() else a.toLong() == b.toLong()
    else -> a == b
}
