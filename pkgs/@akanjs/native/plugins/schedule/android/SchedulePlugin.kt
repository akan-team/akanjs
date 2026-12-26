package com.akanjs.plugins.schedule

import android.app.Application
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply

/** The page's look at its schedule (ScheduleCenter). */
class SchedulePlugin(@Suppress("UNUSED_PARAMETER") context: AkanNativePluginContext) : SchedulePluginSpec {
    override fun list(reply: AkanNativeReply<ScheduleListResult>) = reply.resolve(
        ScheduleListResult(
            schedules = ScheduleCenter.entries().map {
                ScheduleState(name = it.name, every = it.every.toDouble(), charging = it.charging, last = ScheduleCenter.last(it.name)?.toDouble())
            },
        ),
    )

    companion object {
        fun launched(app: Application) = ScheduleCenter.launched(app)
    }
}
