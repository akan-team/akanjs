package com.akanjs.plugins.sqlite

import android.database.sqlite.SQLiteException
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply
import java.util.concurrent.Executors

/**
 * SQLite with the framework's android.database.sqlite, no AndroidX: SqlRawEngineApi35 on Android 15 and
 * later, SqlCursorEngine on 10 to 14, both behind SqlConnection.
 * - Files: Context.getDatabasePath(name), the app's databases folder.
 * - One worker thread for every call and database: Android keeps a transaction on the thread
 *   that began it (SQLiteDatabase thread sessions, SQLiteSession.java:902-925 in the android-36.1
 *   sources), so BEGIN and COMMIT sent in separate calls must run on the same thread. It also keeps
 *   calls in order.
 * - Connections belong to the page that opened them (architecture review, document scope): when it
 *   ends (AkanNativeDocumentScope.own), an open transaction is rolled back and its connections close, on
 *   the worker after the calls before. The journal stays DELETE (SqlConnection.kt): Android's windows
 *   (activities) of one process do not overlap, so no two connections write at once, which is what
 *   WAL is for on desktop and iOS.
 * Arguments arrive decoded by the generated SqlitePluginSpec (PL-10).
 */
class SqlitePlugin(private val context: AkanNativePluginContext) : SqlitePluginSpec {
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "akan-native-sqlite") }

    /** Page (document id) + name → connection. Worker thread only. */
    private val open = HashMap<String, SqlConnection>()

    /** Pages whose end already closes their connections. Main thread only. */
    private val owned = HashSet<String>()

    private fun key(page: String, name: String) = "$page\u0000$name"

    /** The calling page ("" without a document id); its end closes what it opened. Main thread. */
    private fun page(reply: AkanNativeReply<*>): String {
        val document = reply.call.document ?: return ""
        val page = document.id
        if (owned.add(page)) {
            document.own {
                owned.remove(page)
                worker.execute {
                    val prefix = "$page\u0000"
                    for (k in open.keys.filter { it.startsWith(prefix) }) open.remove(k)?.close()
                }
            }
        }
        return page
    }

    override fun open(args: SqliteOpenArgs, reply: AkanNativeReply<SqliteOpenResult>) {
        val page = page(reply)
        perform(reply) { openOn(page, args) }
    }

    private fun openOn(page: String, args: SqliteOpenArgs): SqliteOpenResult {
        val name = args.name
        if (!validName(name)) throw SqlFailure(AkanNativeErrorCode.INVALID_ARGS, NAME_RULE)
        if (key(page, name) !in open) {
            val file = context.activity.getDatabasePath(name)
            file.parentFile?.mkdirs()
            open[key(page, name)] = try {
                SqlConnection(file)
            } catch (e: SQLiteException) {
                throw SqlFailure(AkanNativeErrorCode.INTERNAL, "cannot open $name: ${e.message}")
            }
        }
        return SqliteOpenResult(db = name)
    }

    override fun execute(args: SqliteStatementArgs, reply: AkanNativeReply<SqliteExecuteResult>) {
        val page = page(reply)
        perform(reply) {
            val outcome = run(page, args, collect = false)
            SqliteExecuteResult(changes = outcome.changes.toDouble(), lastInsertId = outcome.lastInsertId.toDouble())
        }
    }

    override fun query(args: SqliteStatementArgs, reply: AkanNativeReply<SqliteQueryResult>) {
        val page = page(reply)
        perform(reply) {
            val outcome = run(page, args, collect = true)
            SqliteQueryResult(columns = outcome.columns, rows = outcome.rows)
        }
    }

    override fun close(args: SqliteCloseArgs, reply: AkanNativeVoidReply) {
        val page = page(reply)
        perform(reply) { open.remove(key(page, args.db))?.close() }
    }

    override fun destroy() {
        worker.execute {
            for (db in open.values) db.close()
            open.clear()
        }
        worker.shutdown()
    }

    private fun <T> perform(reply: AkanNativeReply<T>, work: () -> T) {
        worker.execute {
            try {
                reply.resolve(work())
            } catch (e: Throwable) { // OutOfMemoryError too: it would end the app
                val failure = SqlConnection.failureOf(e)
                reply.reject(failure.code, failure.message ?: "failed")
            }
        }
    }

    private fun run(page: String, args: SqliteStatementArgs, collect: Boolean): SqlConnection.Outcome {
        val db = open[key(page, args.db)] ?: throw SqlFailure(AkanNativeErrorCode.NOT_FOUND, "database ${args.db} is not open in this page (call open first; a page load opens its own)")
        return db.run(args.sql, args.params ?: emptyList(), collect)
    }

    private companion object {
        val NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
        const val NAME_RULE =
            "name must be a file name: letters, digits, \".\", \"_\" and \"-\", up to 128 characters, starting with a letter or digit, not ending in -journal, -wal or -shm"

        fun validName(name: String): Boolean {
            val lower = name.lowercase()
            return NAME.matches(name) && !lower.endsWith("-journal") && !lower.endsWith("-wal") && !lower.endsWith("-shm")
        }
    }
}
