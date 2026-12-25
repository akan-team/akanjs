package com.akanjs.plugins.schedule

import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.util.Log
import com.akanjs.runtime.AkanNativeBackground

/** One periodic job for each `schedule` handler of the web bundle, put right at every start of the process. */
object ScheduleCenter {
    private const val JOBS = 0x60000000
    private const val MINUTE = 60_000L
    private lateinit var app: Context

    class Entry(val name: String, val every: Long, val charging: Boolean) {
        val id = JOBS or (name.hashCode() and 0x0FFFFFFF)

        fun isSame(job: JobInfo) = job.id == id && job.intervalMillis == every * MINUTE && job.isRequireCharging == charging
    }

    fun launched(context: Context) {
        app = context
        // Once every plugin has launched, the background plugin among them.
        Handler(Looper.getMainLooper()).post(::sync)
    }

    fun entries(): List<Entry> {
        val listed = AkanNativeBackground.pageFor("schedule")?.schedule() ?: return emptyList()
        return listed.keys().asSequence().toList().mapNotNull { name ->
            val entry = listed.optJSONObject(name) ?: return@mapNotNull null
            Entry(name, entry.optLong("every").takeIf { it > 0 } ?: return@mapNotNull null, entry.optBoolean("charging"))
        }
    }

    private fun sync() {
        val scheduler = app.getSystemService(JobScheduler::class.java) ?: return
        val service = ComponentName(app, ScheduleJobService::class.java)
        val entries = entries()
        val jobs = scheduler.allPendingJobs.filter { it.service == service }
        for (job in jobs) if (entries.none { it.isSame(job) }) scheduler.cancel(job.id)
        for (entry in entries) {
            // Scheduled again, a job starts its time anew.
            if (jobs.any(entry::isSame)) continue
            val every = entry.every * MINUTE
            val job = JobInfo.Builder(entry.id, service)
                .setPeriodic(every, every / 2) // in the second half: two runs stay at least half of it apart
                .setPersisted(true)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setRequiresCharging(entry.charging)
                .setExtras(PersistableBundle().apply { putString("name", entry.name) })
                .build()
            if (scheduler.schedule(job) != JobScheduler.RESULT_SUCCESS) Log.w("AkanNative", "schedule: ${entry.name} was not taken")
        }
    }

    private val store get() = app.getSharedPreferences("akan-native.schedule", Context.MODE_PRIVATE)

    fun ran(name: String) = store.edit().putLong("last.$name", System.currentTimeMillis()).apply()

    fun last(name: String): Long? = store.getLong("last.$name", 0).takeIf { it > 0 }
}
