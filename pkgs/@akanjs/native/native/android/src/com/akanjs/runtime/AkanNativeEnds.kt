package com.akanjs.runtime

import android.app.ActivityManager
import android.app.ActivityManager.RunningAppProcessInfo
import android.app.Application
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.AtomicFile
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/**
 * Runs of this app that ended badly, kept until a page has sent them (\$host.ends, packages/core/src/ends.ts).
 *
 * noBackupFilesDir/akan-native-ends.json: { seen, caught: [time], ran: { version, build, bundle }, ends: [{ kind, name, stack, version, build, bundle, at, count, sentAt }] }.
 * A Kotlin or Java exception writes its own frames as the process ends; for everything else the system is asked at the
 * next start why the process ended (API 30, developer.android.com/reference/android/app/ApplicationExitInfo). What a
 * person or an update did is not kept: a swipe out of the recents, a force stop, an installation.
 */
object AkanNativeEnds {
    private const val TAG = "akan-native"
    /** How far apart our own record of an exception and the system's may be and still be the same end. */
    private const val SAME_END_MS = 10_000L
    private const val CAUGHT_KEPT = 16 // as many ends as the system keeps of an app
    private const val TRACE_LIMIT = 4 shl 20
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "akan-native-ends").apply { isDaemon = true } }
    private var file: AtomicFile? = null
    private lateinit var context: Context
    private val installed by lazy { context.packageManager.getPackageInfo(context.packageName, 0) }
    @Volatile private var bundle: String? = null
    /** Every page asks, a recreated activity's too, and one of them is told. The worker's own. */
    private val told = HashSet<Long>()

    /**
     * What was running, so that an end names the version it happened in after an update as well. The system has a place for
     * this beside the process (setProcessStateSummary), but one for all: the WebView writes its own over ours.
     */
    private data class Ran(val version: String, val build: String, val bundle: String?)

    /** [caught]: when our own handler noted an exception, which the system tells of again at the next start that gets to ask. */
    private class State(var seen: Long, var caught: List<Long>, var ran: Ran?, var ends: List<AkanNativeEnd>)

    /** From the application's onCreate, in the app's own process alone: a plugin's second process would tell of itself. */
    fun start(context: Context) {
        if (Application.getProcessName() != context.packageName) return
        this.context = context
        file = AtomicFile(File(context.noBackupFilesDir, "akan-native-ends.json"))
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                note(AkanNativeEndKind.CRASH, error.javaClass.name, AkanNativeEndTraces.exception(error)) { caught = (caught + it).takeLast(CAUGHT_KEPT) }
            } catch (_: Throwable) {
                // Out of memory, say: the system's own handler still has to end the process.
            }
            before?.uncaughtException(thread, error)
        }
        if (Build.VERSION.SDK_INT >= 30) worker.execute { quietly { Api30.collect(context) } }
    }

    /** The web bundle this process serves now, null for the APK's own: a crash names the bundle it happened in. */
    fun running(bundle: String?) {
        if (file == null) return
        this.bundle = bundle
        if (Build.VERSION.SDK_INT >= 30) worker.execute {
            quietly {
                synchronized(this) {
                    val state = load()
                    val ran = ran(bundle)
                    if (state.ran != ran) save(state.apply { this.ran = ran })
                }
            }
        }
    }

    /** The page's own process ended while the app was in front. */
    fun pageEnded(crashed: Boolean) = worker.execute { quietly { note(AkanNativeEndKind.PAGE, "PageProcessEnded", if (crashed) "(crashed)" else "(killed)") } }

    /** What the page is to send now; [answer] runs on the main thread. */
    fun read(answer: (JSONArray) -> Unit) = worker.execute {
        val ends = JSONArray()
        quietly {
            for (end in AkanNativeEndRules.toSend(synchronized(this) { load().ends }, System.currentTimeMillis())) if (told.add(end.at)) ends.put(json(end))
        }
        main.post { answer(ends) }
    }

    fun sent(at: List<Long>) = worker.execute {
        quietly { synchronized(this) { save(load().apply { ends = AkanNativeEndRules.sent(ends, at, System.currentTimeMillis()) }) } }
    }

    private fun note(kind: AkanNativeEndKind, name: String, stack: String, also: State.(Long) -> Unit = {}) = synchronized(this) {
        val now = System.currentTimeMillis()
        save(load().apply {
            ends = AkanNativeEndRules.note(ends, ran(bundle).let { AkanNativeEnd(kind, name, stack, it.version, it.build, it.bundle, now) })
            also(now)
        })
    }

    private fun ran(bundle: String?) = Ran(installed.versionName.orEmpty(), installed.longVersionCode.toString(), bundle)

    private inline fun quietly(block: () -> Unit) {
        try {
            block()
        } catch (e: Exception) {
            Log.w(TAG, "ends of runs: $e")
        }
    }

    private fun load(): State {
        val o = try {
            JSONObject(String(file!!.readFully(), Charsets.UTF_8))
        } catch (_: Exception) {
            JSONObject()
        }
        val ends = o.optJSONArray("ends") ?: JSONArray()
        val caught = o.optJSONArray("caught") ?: JSONArray()
        val ran = o.optJSONObject("ran")?.let { Ran(it.optString("version"), it.optString("build"), if (it.isNull("bundle")) null else it.optString("bundle")) }
        return State(o.optLong("seen"), (0 until caught.length()).map(caught::optLong), ran, (0 until ends.length()).mapNotNull { ends.optJSONObject(it)?.let(::end) })
    }

    private fun save(state: State) {
        val file = file ?: return
        val ran = state.ran?.let { JSONObject().put("version", it.version).put("build", it.build).put("bundle", it.bundle ?: JSONObject.NULL) }
        val text = JSONObject().put("seen", state.seen).put("caught", JSONArray(state.caught)).put("ran", ran)
            .put("ends", JSONArray(state.ends.map(::json))).toString()
        val out = file.startWrite()
        try {
            out.write(text.toByteArray())
            file.finishWrite(out)
        } catch (e: Exception) {
            file.failWrite(out)
            throw e
        }
    }

    private fun json(end: AkanNativeEnd): JSONObject = JSONObject().put("kind", end.kind.wire).put("name", end.name).put("stack", end.stack)
        .put("version", end.version).put("build", end.build).put("bundle", end.bundle ?: JSONObject.NULL)
        .put("at", end.at).put("count", end.count).put("sentAt", end.sentAt ?: JSONObject.NULL)

    private fun end(o: JSONObject): AkanNativeEnd? = AkanNativeEnd(
        AkanNativeEndKind.of(o.optString("kind")) ?: return null, o.optString("name"), o.optString("stack"), o.optString("version"), o.optString("build"),
        if (o.isNull("bundle")) null else o.optString("bundle"), o.optLong("at"), o.optInt("count"), if (o.isNull("sentAt")) null else o.optLong("sentAt"),
    )

    private object Api30 {
        /** The ends the system recorded since the last look. One of an earlier version that kept no record is left out. */
        fun collect(context: Context) = synchronized(AkanNativeEnds) {
            val state = load()
            val exits = context.getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(context.packageName, 0, 0)
                .filter { it.timestamp > state.seen && it.processName == context.packageName }.sortedBy { it.timestamp }
            if (exits.isEmpty()) return@synchronized
            for (exit in exits) {
                val ran = ranAt(exit.timestamp, state.ran) ?: continue
                val kind = kind(exit) ?: continue
                if (exit.reason == ApplicationExitInfo.REASON_CRASH && state.caught.any { Math.abs(it - exit.timestamp) < SAME_END_MS }) continue
                val (name, stack) = told(exit)
                state.ends = AkanNativeEndRules.note(state.ends, AkanNativeEnd(kind, name, stack, ran.version, ran.build, ran.bundle, exit.timestamp))
            }
            state.seen = exits.last().timestamp
            state.caught = emptyList()
            save(state)
        }

        /** [last] is of the version before, or missing, when this one ended before it could note itself. */
        private fun ranAt(time: Long, last: Ran?): Ran? {
            if (time < installed.lastUpdateTime) return last
            return last?.takeIf { it == ran(it.bundle) } ?: ran(null)
        }

        private fun kind(exit: ApplicationExitInfo): AkanNativeEndKind? = when (exit.reason) {
            ApplicationExitInfo.REASON_CRASH, ApplicationExitInfo.REASON_CRASH_NATIVE -> AkanNativeEndKind.CRASH
            ApplicationExitInfo.REASON_ANR -> AkanNativeEndKind.HANG
            ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> AkanNativeEndKind.START
            // The system frees an app's memory in the background all day: only an app taken away in front of its user is told of.
            ApplicationExitInfo.REASON_LOW_MEMORY -> AkanNativeEndKind.MEMORY.takeIf {
                exit.importance == RunningAppProcessInfo.IMPORTANCE_FOREGROUND || exit.importance == RunningAppProcessInfo.IMPORTANCE_VISIBLE
            }
            else -> null
        }

        private fun told(exit: ApplicationExitInfo): Pair<String, String> = when (exit.reason) {
            ApplicationExitInfo.REASON_CRASH -> "UncaughtException" to ""
            // API 31 hands the tombstone over; another app's later crash may have taken its place.
            ApplicationExitInfo.REASON_CRASH_NATIVE -> trace(exit)?.let(AkanNativeEndTraces::tombstone) ?: ("NativeCrash" to "")
            ApplicationExitInfo.REASON_ANR -> "NotResponding" to (trace(exit)?.let { AkanNativeEndTraces.anr(String(it, Charsets.UTF_8)) }.orEmpty())
            ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "InitializationFailure" to ""
            else -> "LowMemory" to ""
        }

        private fun trace(exit: ApplicationExitInfo): ByteArray? = try {
            exit.traceInputStream?.use(::read)
        } catch (e: Exception) {
            Log.w(TAG, "the trace of an earlier end cannot be read: $e")
            null
        }

        private fun read(stream: InputStream): ByteArray {
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (out.size() < TRACE_LIMIT) {
                val size = stream.read(buffer)
                if (size < 0) break
                out.write(buffer, 0, size)
            }
            return out.toByteArray()
        }
    }
}
