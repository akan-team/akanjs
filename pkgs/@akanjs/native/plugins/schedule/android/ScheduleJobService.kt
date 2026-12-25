package com.akanjs.plugins.schedule

import android.app.job.JobParameters
import android.app.job.JobService
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundWork
import org.json.JSONObject

/** One run of a `schedule` handler, which keeps the process awake for the background page. */
class ScheduleJobService : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        // The web bundle may have dropped the name since: the next start of the process takes the job back.
        val entry = ScheduleCenter.entries().find { it.name == params.extras.getString("name") } ?: return false
        val page = AkanNativeBackground.pageFor("schedule") ?: return false
        ScheduleCenter.ran(entry.name)
        val limit = if (entry.charging) 300_000L else 25_000L
        page.run(AkanNativeBackgroundWork("schedule", JSONObject(), entry.name, limit)) { jobFinished(params, false) }
        return true
    }

    /** false: its next turn comes by itself. */
    override fun onStopJob(params: JobParameters): Boolean {
        AkanNativeBackground.page?.giveUp()
        return false
    }
}
