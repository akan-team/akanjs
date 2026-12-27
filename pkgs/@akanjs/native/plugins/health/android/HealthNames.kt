package com.akanjs.plugins.health

import android.health.connect.datatypes.ExerciseSessionType
import android.health.connect.datatypes.SleepSessionRecord.StageType

/** The words of the plugin for what Health Connect counts in numbers. test/vectors/names.json holds it, and HealthNames.swift, to them. */
internal object HealthNames {
    /** The first type is the one that is written. */
    private val activities = mapOf(
        "running" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING, ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING_TREADMILL),
        "walking" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_WALKING),
        "hiking" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_HIKING),
        "cycling" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_BIKING, ExerciseSessionType.EXERCISE_SESSION_TYPE_BIKING_STATIONARY),
        "swimming" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_SWIMMING_POOL, ExerciseSessionType.EXERCISE_SESSION_TYPE_SWIMMING_OPEN_WATER),
        "rowing" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_ROWING, ExerciseSessionType.EXERCISE_SESSION_TYPE_ROWING_MACHINE),
        "elliptical" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_ELLIPTICAL),
        "stairs" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_STAIR_CLIMBING, ExerciseSessionType.EXERCISE_SESSION_TYPE_STAIR_CLIMBING_MACHINE),
        "strength" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_STRENGTH_TRAINING, ExerciseSessionType.EXERCISE_SESSION_TYPE_WEIGHTLIFTING),
        "hiit" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING),
        "yoga" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_YOGA),
        "pilates" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_PILATES),
        "dancing" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_DANCING),
        "soccer" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_SOCCER),
        "basketball" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_BASKETBALL),
        "tennis" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_TENNIS),
        "badminton" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_BADMINTON),
        "golf" to listOf(ExerciseSessionType.EXERCISE_SESSION_TYPE_GOLF),
    )

    fun activity(type: Int): String = activities.entries.firstOrNull { type in it.value }?.key ?: "other"

    fun type(activity: String): Int = activities[activity]?.first() ?: ExerciseSessionType.EXERCISE_SESSION_TYPE_OTHER_WORKOUT

    fun stage(type: Int): String = when (type) {
        StageType.STAGE_TYPE_AWAKE, StageType.STAGE_TYPE_AWAKE_IN_BED, StageType.STAGE_TYPE_AWAKE_OUT_OF_BED -> "awake"
        StageType.STAGE_TYPE_SLEEPING_LIGHT -> "light"
        StageType.STAGE_TYPE_SLEEPING_DEEP -> "deep"
        StageType.STAGE_TYPE_SLEEPING_REM -> "rem"
        else -> "asleep"
    }
}
