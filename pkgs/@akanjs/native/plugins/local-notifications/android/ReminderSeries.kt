package com.akanjs.plugins.localnotifications

import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset

/**
 * When a repeating reminder comes next: src/schedule.ts `Series`, over the same cases (test/vectors/series.json, run
 * on the JVM by scripts/native-vectors.ts), so nothing of Android is in this file.
 *
 * [clock], for a day or a week: what the device's clock and calendar show at a delivery, as that reading would be in
 * UTC. The device may be in another zone at the next one, where the same reading is another instant.
 */
internal class ReminderSeries(val at: Long, private val every: String, private val clock: Long?) {
    private val step = when (every) {
        "minute" -> 60_000L
        "hour" -> HOUR
        "day" -> 24 * HOUR
        else -> 7 * 24 * HOUR
    }

    /** The delivery after the one just made; repeats missed since are skipped. */
    fun afterDelivery(now: Long): Long {
        // The night the clocks go back shows one reading twice, an hour apart: past both, a day's reminder comes once.
        val twice = if (clock == null) 0 else 2 * HOUR
        return firstAfter(maxOf(now, at + twice))
    }

    /** The next delivery as the device's zone and clock are now: [at] itself unless one of them has changed. */
    fun stillDue(now: Long): Long {
        val inPlace = clock == null || (clockOf(at) - clock) % step == 0L
        return if (at > now && inPlace && at - now <= step + HOUR) at else firstAfter(now)
    }

    private fun firstAfter(after: Long): Long {
        if (clock == null) return at + (Math.floorDiv(after - at, step) + 1) * step
        var reading = clock + Math.floorDiv(clockOf(after) - clock, step) * step
        while (atClock(reading) <= after) reading += step
        return atClock(reading)
    }

    companion object {
        private const val HOUR = 3_600_000L

        /** The clock the series [at] starts keeps, or null for a minute or an hour, which are fixed lengths. */
        fun clockFor(at: Long, every: String?): Long? = if (every == "day" || every == "week") clockOf(at) else null

        private fun clockOf(at: Long): Long =
            Instant.ofEpochMilli(at).atZone(ZoneId.systemDefault()).toLocalDateTime().toInstant(ZoneOffset.UTC).toEpochMilli()

        private fun atClock(clock: Long): Long =
            LocalDateTime.ofInstant(Instant.ofEpochMilli(clock), ZoneOffset.UTC).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
    }
}
