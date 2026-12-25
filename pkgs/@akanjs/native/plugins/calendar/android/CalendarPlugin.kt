package com.akanjs.plugins.calendar

import android.content.ActivityNotFoundException
import android.content.Intent
import android.provider.CalendarContract
import android.provider.CalendarContract.Events
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset

/**
 * The calendar app's own form, which needs no permission. Android documents no result for it, so the call answers as
 * soon as the form is asked for, and the app keeps nothing that would be lost if it ended behind the form.
 * Arguments arrive decoded and checked by the generated CalendarPluginSpec (PL-10).
 */
class CalendarPlugin(private val context: AkanNativePluginContext) : CalendarPluginSpec {
    override fun addEvent(args: CalendarNewEvent, reply: AkanNativeReply<CalendarAddEventResult>) {
        val title = args.title.trim()
        if (title.isEmpty()) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "title must be a non-empty string")
        if (args.end < args.start) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "end must not be before start")
        val allDay = args.allDay ?: false
        val intent = Intent(Intent.ACTION_INSERT).setData(Events.CONTENT_URI)
            .putExtra(Events.TITLE, title)
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, if (allDay) utcDay(args.start) else args.start.toLong())
            .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, if (allDay) utcDay(args.end, 1) else args.end.toLong())
            .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, allDay)
        args.location?.let { intent.putExtra(Events.EVENT_LOCATION, it) }
        args.notes?.let { intent.putExtra(Events.DESCRIPTION, it) }
        try {
            context.activity.startActivity(intent)
            reply.resolve(CalendarAddEventResult(result = CalendarAddOutcome.UNKNOWN))
        } catch (e: ActivityNotFoundException) {
            reply.reject(AkanNativeErrorCode.UNSUPPORTED, "no calendar app on this device")
        }
    }

    /** The calendar keeps whole days as midnights in UTC, the end as the day after the last one. */
    private fun utcDay(ms: Double, later: Long = 0): Long =
        Instant.ofEpochMilli(ms.toLong()).atZone(ZoneId.systemDefault()).toLocalDate().plusDays(later)
            .atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
}
