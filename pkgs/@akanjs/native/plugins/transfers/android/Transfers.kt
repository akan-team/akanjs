package com.akanjs.plugins.transfers

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.util.Log
import com.akanjs.plugins.account.AccountKeeper
import com.akanjs.plugins.account.AccountOwner
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundOutcome
import com.akanjs.runtime.AkanNativeBackgroundWork
import com.akanjs.runtime.AkanNativeScope
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

/** The app's transfers, whatever happens to its activity: a job for each, which also runs in a process that has no page. */
object Transfers : AccountKeeper {
    /** What a page's plugin hears. */
    interface Page {
        /** The activity can be seen; a page behind another app may be gone before it reads anything. */
        val visible: Boolean
        fun progress(progress: TransfersTransferProgress)
        /** Whether the page listens for it. */
        fun end(end: TransfersTransferEnd): Boolean
    }

    const val ID = "id"
    private const val KIND = "transfer"
    private const val START = 5_000L
    private const val FIRST_JOB = 0x7A110000
    private const val FIRST_WAIT = 10_000L // the system takes no less
    /** Android lets an app have 100 jobs, 150 since version 12, and other plugins need some: so many for any network, and so many for Wi-Fi. */
    private const val LINE = 40
    private val main = Handler(Looper.getMainLooper())
    private val records = ConcurrentHashMap<String, TransferRecord>()
    private val works = ConcurrentHashMap<String, TransferWork>()
    private var app: Context? = null
    var page: Page? = null

    @Synchronized
    fun open(context: Context): Transfers {
        if (app == null) {
            app = context.applicationContext
            for (record in TransferRecord.all(folder(context))) records[record.id] = record
            main.post { AccountOwner.keeps(this) }
        }
        return this
    }

    private fun folder(context: Context) = File(context.noBackupFilesDir, "akan-native-transfers").apply { mkdirs() }

    private fun scheduler(context: Context): JobScheduler? = context.getSystemService(JobScheduler::class.java)

    private fun pending(context: Context): Set<Int> =
        scheduler(context)?.allPendingJobs.orEmpty().filter { it.service.className == TransferJobService::class.java.name }.mapTo(HashSet()) { it.id }

    @Synchronized
    fun add(context: Context, plan: TransferPlan, options: JSONObject, scope: AkanNativeScope?): String {
        // A transfer that was told is forgotten a moment before its job is over.
        val jobId = (records.values.map { it.jobId } + pending(context) + FIRST_JOB).max() + 1
        val record = TransferRecord(folder(context), UUID.randomUUID().toString(), jobId, plan, options, scope)
        records[record.id] = record
        record.save()
        recover(context)
        return record.id
    }

    fun list() = ordered().filter { it.end == null || it.lost }

    /** Whether it was one that is kept only to be told. */
    fun forgetLost(id: String): Boolean {
        val record = records[id]?.takeIf { it.lost } ?: return false
        forget(record)
        return true
    }

    private fun forget(record: TransferRecord) {
        records.remove(record.id)
        record.forget()
    }

    fun underWay(id: String?) = id?.let(records::get)?.takeIf { it.end == null }

    /**
     * Gives a job to the oldest that have none, as far as there is room; called when one ends. A job is also gone after
     * "Stop" in the task manager and after a restart of the phone. [resumed] may still be stopping.
     */
    @Synchronized
    fun recover(context: Context, resumed: TransferRecord? = null) {
        val jobs = pending(context)
        for (line in ordered().filter { it.end == null && it.state != TransfersTransferState.PAUSED }.groupBy { it.plan.unmetered }.values) {
            val (held, rest) = line.partition { it !== resumed && (it.jobId in jobs || works.containsKey(it.id)) }
            for (record in rest.take(maxOf(0, LINE - held.size))) schedule(context, record)
        }
    }

    fun pause(context: Context, record: TransferRecord) {
        synchronized(record) { record.state = TransfersTransferState.PAUSED }
        record.save()
        stop(context, record)
    }

    fun resume(context: Context, record: TransferRecord) {
        if (record.state != TransfersTransferState.PAUSED) return
        record.state = TransfersTransferState.WAITING
        record.save()
        recover(context, record)
    }

    fun cancel(context: Context, record: TransferRecord) {
        finish(record, record.ended(TransfersTransferResult.CANCELLED))
        stop(context, record)
    }

    override fun left(answer: (Map<String, Int>) -> Unit) = answer(mapOf(KIND to records.size))

    /** No page is told of it: whom an end was for has left. */
    override fun forget() {
        val context = app ?: return
        val theirs = ordered()
        for (record in theirs) {
            records.remove(record.id)
            record.forget() // before its end, which would be written otherwise
            finish(record, record.ended(TransfersTransferResult.CANCELLED))
        }
        for (record in theirs) stop(context, record)
    }

    private fun stop(context: Context, record: TransferRecord) {
        works[record.id]?.stop()
        scheduler(context)?.cancel(record.jobId)
        recover(context)
    }

    private fun schedule(context: Context, record: TransferRecord) {
        val scheduler = scheduler(context) ?: return
        val job = { asked: Boolean ->
            JobInfo.Builder(record.jobId, ComponentName(context, TransferJobService::class.java))
                .setRequiredNetworkType(if (record.plan.unmetered) JobInfo.NETWORK_TYPE_UNMETERED else JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(FIRST_WAIT, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setExtras(PersistableBundle().apply { putString(ID, record.id) })
                .apply { if (asked && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) Api34.asked(this) }
                .build()
        }
        val asked = record.plan.title != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
        try {
            // Refused while the app is not on the screen: an ordinary job then, which the system runs when it sees fit.
            if (asked && scheduler.schedule(job(true)) == JobScheduler.RESULT_SUCCESS) return
            check(scheduler.schedule(job(false)) == JobScheduler.RESULT_SUCCESS) { "the system took no job" }
        } catch (e: RuntimeException) { // also thrown when the app's other jobs leave no room
            Log.w("akan-native", "transfers: no job for ${record.id} yet; it gets one when another ends or the app starts", e)
        }
    }

    fun began(work: TransferWork) { works[work.record.id] = work }
    fun stopped(work: TransferWork) { works.remove(work.record.id, work) }
    fun work(id: String?) = id?.let(works::get)

    fun moved(record: TransferRecord) {
        val progress = TransfersTransferProgress(record.id, record.bytes.toDouble(), record.total?.toDouble())
        main.post { page?.progress(progress) }
    }

    fun finish(record: TransferRecord, end: TransfersTransferEnd) {
        synchronized(record) {
            if (record.end != null) return
            record.end = end
        }
        record.part.delete()
        if (record.plan.forget) app?.let { record.plan.location(it).takeIf(File::isFile)?.delete() }
        if (record.plan.forget && !record.lost) return forget(record)
        record.save()
        main.post { tell() }
    }

    /** Hands every kept end to a page that can be seen and listens. Main thread. */
    fun tell() {
        val page = page?.takeIf { it.visible } ?: return
        for (record in ended()) {
            if (!page.end(record.end ?: continue)) return tellLater()
            forget(record)
        }
    }

    private fun ended() = ordered().filter { it.end != null && !it.lost && it.id !in handed }

    /** Ends the background page is working on. */
    private val handed = HashSet<String>()
    private val tellAll = Runnable { for (record in ended()) tellAway(record) {} }

    /** Nobody listens, though a page that has just started may in a moment. */
    private fun tellLater() {
        main.removeCallbacks(tellAll)
        main.postDelayed(tellAll, START)
    }

    /** A transfer's job is over; [then] ends it, and with it what keeps the process awake. Any thread. */
    fun jobOver(record: TransferRecord, then: () -> Unit) = main.post { if (page?.visible == true) then() else tellAway(record, then) }

    /** To the app's background page, if that has a handler. What it cannot take waits for a page that listens. */
    private fun tellAway(record: TransferRecord, then: () -> Unit) {
        val end = record.end
        val background = AkanNativeBackground.pageFor(KIND)
        if (end == null || record.lost || background == null || !records.containsKey(record.id) || !handed.add(record.id)) return then()
        background.run(AkanNativeBackgroundWork(KIND, end.toAkanNative())) { outcome ->
            handed.remove(record.id)
            if (outcome != AkanNativeBackgroundOutcome.FAILED) forget(record)
            then()
        }
    }

    private fun ordered() = records.values.sortedBy { it.created }

    private object Api34 {
        fun asked(job: JobInfo.Builder) { job.setUserInitiated(true) }
    }
}
