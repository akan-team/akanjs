package com.akanjs.plugins.health

import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeParseException
import java.time.temporal.ChronoUnit

/**
 * Days in a row of one length. Where the clocks change a day has 23 or 25 hours, and the health store adds up in steps of
 * one length only. The same as HealthDays.swift; test/vectors/days.json holds both to it.
 */
internal data class HealthDayRun(val start: Instant, val length: Duration, val days: List<String>) {
    val end: Instant get() = start.plus(length.multipliedBy(days.size.toLong()))

    /** Which day of the run a step of the store is, null outside of it. */
    fun day(at: Instant): String? = days.getOrNull(Math.floorDiv(Duration.between(start, at).toMillis(), length.toMillis()).toInt())
}

internal object HealthDays {
    /** null for what is no day. A day begins at the zone's own first moment of it, which is not midnight everywhere. */
    fun runs(from: String, to: String, zone: ZoneId): List<HealthDayRun>? {
        val (first, last) = try { LocalDate.parse(from) to LocalDate.parse(to) } catch (_: DateTimeParseException) { return null }
        if (first > last || ChronoUnit.DAYS.between(first, last) >= HealthLimits.DAYS) return null
        val runs = ArrayList<HealthDayRun>()
        var day = first
        while (day <= last) {
            val start = day.atStartOfDay(zone).toInstant()
            val length = Duration.between(start, day.plusDays(1).atStartOfDay(zone).toInstant())
            val run = runs.lastOrNull()
            // A zone that crossed the date line had no such day.
            if (length > Duration.ZERO) {
                if (run?.length == length) runs[runs.size - 1] = run.copy(days = run.days + day.toString())
                else runs.add(HealthDayRun(start, length, listOf(day.toString())))
            }
            day = day.plusDays(1)
        }
        return runs
    }
}
