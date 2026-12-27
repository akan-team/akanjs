package com.akanjs.plugins.health

/**
 * What the plugin takes from a page, checked again here (src/check.ts names the field that is wrong). The same as
 * HealthLimits.swift; test/vectors/limits.json holds both to it.
 */
internal object HealthLimits {
    const val DAYS = 366
    private const val DAY = 86_400_000.0
    private const val LAST_TIME = 253_402_300_799_000.0

    fun reads(from: Double, to: Double, limit: Double): Boolean =
        from >= 0 && from < to && to <= LAST_TIME && limit >= 1 && limit <= 5000

    fun writes(start: Double, end: Double, kg: Double?, meters: Double?, workout: Boolean): Boolean {
        if (start < 0 || end > LAST_TIME || end - start > DAY) return false
        if (!workout) return start == end && (kg ?: 0.0) > 0 && (kg ?: 0.0) <= 1000
        return start < end && (meters == null || (meters > 0 && meters <= 1_000_000))
    }
}
