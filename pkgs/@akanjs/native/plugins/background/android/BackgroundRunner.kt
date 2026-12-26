package com.akanjs.plugins.background

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.app.job.JobWorkItem
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.akanjs.plugins.account.AccountKeeper
import com.akanjs.plugins.account.AccountOwner
import com.akanjs.runtime.AkanNativeApp
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundOutcome
import com.akanjs.runtime.AkanNativeBackgroundPage
import com.akanjs.runtime.AkanNativeBackgroundWork
import java.io.File
import java.io.InputStream
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * Hands the background page one piece of work after the other. The page is made for the first and gone after the last, so
 * an app at rest has no second page. Main thread, [post] and [handles] aside.
 */
object BackgroundRunner : AkanNativeBackgroundPage, AccountKeeper {
    private const val TAG = "AkanNative"
    private const val KEPT = 20
    private const val JOB = 0x7A130000
    private const val KEPT_OF = "kept."
    private val main = Handler(Looper.getMainLooper())
    private lateinit var app: Context

    private class Item(val work: AkanNativeBackgroundWork, val done: (AkanNativeBackgroundOutcome) -> Unit) {
        val id: String = UUID.randomUUID().toString()
    }

    private val waiting = ArrayDeque<Item>()
    private var running: Item? = null
    private var page: BackgroundPage? = null
    private var deadline = 0L
    /** The page is loading, on the time of the first item. */
    private var loading = false
    private val timeOver = Runnable { broken("its time was over") }

    fun launched(context: Context) {
        app = context
        AkanNativeBackground.page = this
        AccountOwner.keeps(this, last = true)
    }

    private fun open(bundle: File?, path: String): InputStream = if (bundle == null) app.assets.open("app/$path") else File(bundle, path).inputStream()

    private fun listed(): JSONObject = runCatching {
        JSONObject(open(AkanNativeApp.confirmedRoot(), "_akan/background.json").bufferedReader().use { it.readText() })
    }.getOrDefault(JSONObject())

    override fun handles(kind: String): Boolean {
        val handlers = listed().optJSONArray("handlers") ?: return false
        return (0 until handlers.length()).any { handlers.optString(it) == kind }
    }

    override fun schedule(): JSONObject = listed().optJSONObject("schedule") ?: JSONObject()

    override fun run(work: AkanNativeBackgroundWork, done: (AkanNativeBackgroundOutcome) -> Unit) {
        waiting.addLast(Item(work, done))
        if (page == null) load(work)
    }

    private fun load(work: AkanNativeBackgroundWork) {
        loading = true
        allow(work.limitMs)
        try {
            page = BackgroundPage(app, AkanNativeApp.confirmedRoot()) { broken("its page ended") }
        } catch (e: Exception) { // a WebView that is just being updated
            Log.e(TAG, "background: no page", e)
            main.post { broken("there is no web view") }
        }
    }

    private fun allow(limitMs: Long) {
        main.removeCallbacks(timeOver)
        deadline = SystemClock.elapsedRealtime() + limitMs
        main.postDelayed(timeOver, limitMs)
    }

    // ------------------------------------------------------------ the page

    fun next(): BackgroundTask? {
        if (running != null) {
            broken("its page started over")
            return null
        }
        val item = waiting.removeFirstOrNull()
        if (item == null) {
            leave()
            return null
        }
        running = item
        if (loading) loading = false else allow(item.work.limitMs)
        val data = item.work.data
        return BackgroundTask(
            id = item.id,
            kind = item.work.kind,
            name = item.work.name,
            data = data.keys().asSequence().associateWith { data.get(it) },
            limit = maxOf(0, deadline - SystemClock.elapsedRealtime()).toDouble(),
        )
    }

    fun finish(id: String, outcome: AkanNativeBackgroundOutcome) {
        val item = running?.takeIf { it.id == id } ?: return
        running = null
        main.removeCallbacks(timeOver)
        Log.i(TAG, "background: ${item.work.kind} ${outcome.json}")
        item.done(outcome)
    }

    // ------------------------------------------------------------ ends

    private fun broken(why: String) {
        val item = running ?: waiting.removeFirstOrNull()
        running = null
        leave()
        if (item != null) {
            Log.w(TAG, "background: ${item.work.kind} failed, $why")
            item.done(AkanNativeBackgroundOutcome.FAILED)
        }
        val next = waiting.firstOrNull() ?: return
        if (page == null) load(next.work)
    }

    override fun giveUp(work: AkanNativeBackgroundWork) {
        if (running?.work === work) return broken("its job was stopped")
        val item = waiting.find { it.work === work } ?: return
        waiting.remove(item)
        item.done(AkanNativeBackgroundOutcome.FAILED)
    }

    /** After this turn of the loop: the page's last question is being answered. */
    private fun leave() {
        main.removeCallbacks(timeOver)
        val old = page ?: return
        page = null
        loading = false
        main.post { old.close() }
    }

    // ------------------------------------------------------------ the account

    override fun left(answer: (Map<String, Int>) -> Unit) =
        answer(store.all.keys.filter { it.startsWith(KEPT_OF) }.associate { key -> key.removePrefix(KEPT_OF).let { it to kept(it).size } })

    /** The page is signed in as them, so it goes too. A schedule is the app's: its next turn comes by itself. */
    override fun forget() {
        app.getSystemService(JobScheduler::class.java)?.run { cancel(JOB); cancel(JOB + 1) }
        store.edit().clear().apply()
        val theirs = listOfNotNull(running) + waiting
        running = null
        waiting.clear()
        leave()
        for (item in theirs) item.done(if (item.work.kind == "schedule") AkanNativeBackgroundOutcome.FAILED else AkanNativeBackgroundOutcome.NONE)
    }

    // ------------------------------------------------------------ jobs

    override fun post(work: AkanNativeBackgroundWork, network: Boolean) {
        val scheduler = app.getSystemService(JobScheduler::class.java) ?: return keep(work)
        val item = JobWorkItem(Intent().putExtra("kind", work.kind).putExtra("name", work.name).putExtra("data", work.data.toString()).putExtra("limit", work.limitMs))
        val builder = {
            JobInfo.Builder(if (network) JOB else JOB + 1, ComponentName(app, BackgroundJobService::class.java))
                .setRequiredNetworkType(if (network) JobInfo.NETWORK_TYPE_ANY else JobInfo.NETWORK_TYPE_NONE)
        }
        // Refused once the app used up what the system gives it for work of this kind: an ordinary job then.
        if (Build.VERSION.SDK_INT >= 31 && runCatching { scheduler.enqueue(Api31.expedited(builder()), item) }.getOrNull() == JobScheduler.RESULT_SUCCESS) return
        if (scheduler.enqueue(builder().setOverrideDeadline(if (network) 24 * 3_600_000L else 0L).build(), item) != JobScheduler.RESULT_SUCCESS) keep(work)
    }

    fun workOf(intent: Intent): AkanNativeBackgroundWork? {
        val data = runCatching { JSONObject(intent.getStringExtra("data") ?: "{}") }.getOrNull() ?: return null
        return AkanNativeBackgroundWork(intent.getStringExtra("kind") ?: return null, data, intent.getStringExtra("name"), intent.getLongExtra("limit", 25_000))
    }

    private object Api31 {
        fun expedited(builder: JobInfo.Builder): JobInfo = builder.setExpedited(true).build()
    }

    // ------------------------------------------------------------ kept events

    private val store get() = app.getSharedPreferences("akan-native.background", Context.MODE_PRIVATE)

    @Synchronized
    fun keep(work: AkanNativeBackgroundWork) {
        val kept = (kept(work.kind) + work.data).takeLast(KEPT)
        store.edit().putString("$KEPT_OF${work.kind}", JSONArray(kept).toString()).apply()
    }

    @Synchronized
    override fun takeKept(kind: String): List<JSONObject> = kept(kind).also { if (it.isNotEmpty()) store.edit().remove("$KEPT_OF$kind").apply() }

    private fun kept(kind: String): List<JSONObject> {
        val list = runCatching { JSONArray(store.getString("$KEPT_OF$kind", null) ?: "[]") }.getOrDefault(JSONArray())
        return (0 until list.length()).mapNotNull(list::optJSONObject)
    }
}
