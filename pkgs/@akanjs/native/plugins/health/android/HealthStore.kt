package com.akanjs.plugins.health

import android.content.Context
import android.content.pm.PackageManager
import android.health.connect.AggregateRecordsGroupedByDurationResponse
import android.health.connect.AggregateRecordsRequest
import android.health.connect.AggregateRecordsResponse
import android.health.connect.HealthConnectException
import android.health.connect.HealthConnectManager
import android.health.connect.HealthPermissions
import android.health.connect.InsertRecordsResponse
import android.health.connect.ReadRecordsRequestUsingFilters
import android.health.connect.ReadRecordsResponse
import android.health.connect.RecordIdFilter
import android.health.connect.TimeInstantRangeFilter
import android.health.connect.datatypes.AggregationType
import android.health.connect.datatypes.DataOrigin
import android.health.connect.datatypes.DistanceRecord
import android.health.connect.datatypes.ExerciseSessionRecord
import android.health.connect.datatypes.HeartRateRecord
import android.health.connect.datatypes.Metadata
import android.health.connect.datatypes.Record
import android.health.connect.datatypes.SleepSessionRecord
import android.health.connect.datatypes.StepsRecord
import android.health.connect.datatypes.WeightRecord
import android.health.connect.datatypes.units.Length
import android.health.connect.datatypes.units.Mass
import android.os.OutcomeReceiver
import java.time.Duration
import java.time.Instant
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor

/** The reads and writes of the plugin on Health Connect. Every one waits for it: on a worker thread only. */
internal class HealthStore(private val app: Context, private val manager: HealthConnectManager) {
    fun granted(permission: String) = app.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    fun daily(type: HealthDailyType, runs: List<HealthDayRun>): List<HealthRawDay> = when (type) {
        HealthDailyType.STEPS -> daily(HealthPermissions.READ_STEPS, runs, StepsRecord.STEPS_COUNT_TOTAL) { it.toDouble() }
        HealthDailyType.HEART_RATE ->
            daily(HealthPermissions.READ_HEART_RATE, runs, HeartRateRecord.BPM_AVG, HeartRateRecord.BPM_MIN, HeartRateRecord.BPM_MAX) { it.toDouble() }
        HealthDailyType.WEIGHT -> daily(HealthPermissions.READ_WEIGHT, runs, WeightRecord.WEIGHT_AVG, WeightRecord.WEIGHT_MIN, WeightRecord.WEIGHT_MAX, ::kilograms)
    }

    private fun <T : Any> daily(
        permission: String, runs: List<HealthDayRun>, value: AggregationType<T>, min: AggregationType<T>? = null, max: AggregationType<T>? = null,
        number: (T) -> Double,
    ): List<HealthRawDay> = empty(permission) {
        runs.flatMap { run ->
            val request = AggregateRecordsRequest.Builder<T>(range(run.start, run.end)).addAggregationType(value)
            listOfNotNull(min, max).forEach(request::addAggregationType)
            await<List<AggregateRecordsGroupedByDurationResponse<T>>> { executor, done ->
                manager.aggregateGroupByDuration(request.build(), run.length, executor, done)
            }.mapNotNull { sum ->
                val day = run.day(sum.startTime) ?: return@mapNotNull null
                val found = sum.get(value) ?: return@mapNotNull null
                HealthRawDay(day = day, value = number(found), min = min?.let(sum::get)?.let(number), max = max?.let(sum::get)?.let(number))
            }
        }
    }

    /** What began from [from] on and before [to], the newest first. */
    fun samples(type: HealthType, from: Long, to: Long, limit: Int): List<HealthRawSample> = when (type) {
        HealthType.STEPS -> read(HealthPermissions.READ_STEPS, StepsRecord::class.java, from, to, limit) {
            listOf(raw(it, it.startTime, it.endTime).copy(value = it.count.toDouble()))
        }
        HealthType.WEIGHT -> read(HealthPermissions.READ_WEIGHT, WeightRecord::class.java, from, to, limit) {
            listOf(raw(it, it.time, it.time).copy(value = kilograms(it.weight)))
        }
        HealthType.HEART_RATE -> read(HealthPermissions.READ_HEART_RATE, HeartRateRecord::class.java, from, to, limit, LONGEST) { record ->
            record.samples.mapIndexed { i, beat -> raw(record, beat.time, beat.time, i).copy(value = beat.beatsPerMinute.toDouble()) }
        }
        HealthType.SLEEP -> read(HealthPermissions.READ_SLEEP, SleepSessionRecord::class.java, from, to, limit, LONGEST) { night ->
            if (night.stages.isEmpty()) listOf(raw(night, night.startTime, night.endTime).copy(stage = HealthSleepStage.ASLEEP))
            else night.stages.mapIndexed { i, stage ->
                raw(night, stage.startTime, stage.endTime, i).copy(stage = HealthSleepStage.entries.first { it.json == HealthNames.stage(stage.type) })
            }
        }
        HealthType.WORKOUTS -> {
            val measured = granted(HealthPermissions.READ_DISTANCE)
            read(HealthPermissions.READ_EXERCISE, ExerciseSessionRecord::class.java, from, to, limit) { listOf(workout(it)) }
                .map { if (measured) it.copy(meters = meters(it)) else it }
        }
    }

    /** [reach]: how long a record can go on, whose parts then begin after it did. */
    private fun <T : Record> read(
        permission: String, kind: Class<T>, from: Long, to: Long, limit: Int, reach: Long = 0, parts: (T) -> List<HealthRawSample>,
    ): List<HealthRawSample> = empty(permission) {
        val found = ArrayList<HealthRawSample>()
        var page = NO_PAGE
        do {
            val request = ReadRecordsRequestUsingFilters.Builder(kind)
                .setTimeRangeFilter(range(Instant.ofEpochMilli(from - reach), Instant.ofEpochMilli(to)))
                .setPageSize(if (reach > 0) PAGE else limit.coerceAtMost(PAGE))
            if (page == NO_PAGE) request.setAscending(false) else request.setPageToken(page)
            val answer = await<ReadRecordsResponse<T>> { executor, done -> manager.readRecords(request.build(), executor, done) }
            val samples = answer.records.flatMap(parts)
            found += samples.filter { it.start >= from && it.start < to }
            found.sortByDescending { it.start }
            page = answer.nextPageToken
            // What comes next began before the last record; its parts may still be newer than some that were found.
            val next = samples.minOfOrNull { it.start }?.plus(reach) ?: Double.MAX_VALUE
        } while (page != NO_PAGE && (found.size < limit || found[limit - 1].start < next))
        found.take(limit)
    }

    fun write(type: HealthWriteType, samples: List<HealthRawWrite>) {
        val version = System.currentTimeMillis()
        val records = samples.flatMap { sample ->
            val (start, end) = instant(sample.start) to instant(sample.end)
            when (type) {
                HealthWriteType.WEIGHT -> listOf(WeightRecord.Builder(named(sample.key, version), start, Mass.fromGrams((sample.kg ?: 0.0) * 1000)).build())
                HealthWriteType.WORKOUTS -> listOfNotNull(
                    ExerciseSessionRecord.Builder(named(sample.key, version), start, end, HealthNames.type(sample.activity?.json ?: "other")).build(),
                    sample.meters?.let { DistanceRecord.Builder(named(distanceKey(sample.key), version), start, end, Length.fromMeters(it)).build() },
                )
            }
        }
        await<InsertRecordsResponse> { executor, done -> manager.insertRecords(records, executor, done) }
        // The distance of a workout is a record of its own, which stays behind when the workout is written anew without one.
        val gone = if (type == HealthWriteType.WORKOUTS && granted(HealthPermissions.WRITE_DISTANCE)) samples.filter { it.meters == null } else emptyList()
        if (gone.isNotEmpty()) {
            val ids = gone.map { RecordIdFilter.fromClientRecordId(DistanceRecord::class.java, distanceKey(it.key)) }
            await<Void?> { executor, done -> manager.deleteRecords(ids, executor, done) }
        }
    }

    private fun workout(record: ExerciseSessionRecord): HealthRawSample {
        val name = HealthNames.activity(record.exerciseType)
        return raw(record, record.startTime, record.endTime).copy(activity = HealthWorkoutActivity.entries.first { it.json == name })
    }

    /** Health Connect keeps the distance beside the workout; the app that wrote one wrote the other. */
    private fun meters(workout: HealthRawSample): Double? {
        val request = AggregateRecordsRequest.Builder<Length>(range(instant(workout.start), instant(workout.end)))
            .addAggregationType(DistanceRecord.DISTANCE_TOTAL)
            .addDataOriginsFilter(DataOrigin.Builder().setPackageName(workout.source).build())
            .build()
        val sum = await<AggregateRecordsResponse<Length>> { executor, done -> manager.aggregate(request, executor, done) }
        return sum.get(DistanceRecord.DISTANCE_TOTAL)?.inMeters
    }

    /** Health Connect refuses a query for a kind the person did not allow, and in the background every one: that is no empty answer. */
    private fun <T> empty(permission: String, read: () -> List<T>): List<T> = try { read() } catch (e: HealthConnectException) {
        if (e.errorCode != HealthConnectException.ERROR_SECURITY || granted(permission)) throw e
        emptyList()
    }

    private fun raw(record: Record, start: Instant, end: Instant, part: Int? = null): HealthRawSample {
        val metadata = record.metadata
        val own = metadata.dataOrigin.packageName == app.packageName
        return HealthRawSample(
            id = if (part == null) metadata.id else "${metadata.id}/$part",
            start = start.toEpochMilli().toDouble(), end = end.toEpochMilli().toDouble(),
            source = metadata.dataOrigin.packageName.orEmpty(), own = own, key = if (own) metadata.clientRecordId else null,
        )
    }

    companion object {
        private const val PAGE = 5000
        private const val NO_PAGE = -1L
        private const val LONGEST = 86_400_000L

        fun readPermissions(type: HealthType): List<String> = when (type) {
            HealthType.STEPS -> listOf(HealthPermissions.READ_STEPS)
            HealthType.HEART_RATE -> listOf(HealthPermissions.READ_HEART_RATE)
            HealthType.WEIGHT -> listOf(HealthPermissions.READ_WEIGHT)
            HealthType.SLEEP -> listOf(HealthPermissions.READ_SLEEP)
            HealthType.WORKOUTS -> listOf(HealthPermissions.READ_EXERCISE, HealthPermissions.READ_DISTANCE)
        }

        fun writePermissions(type: HealthWriteType): List<String> = when (type) {
            HealthWriteType.WEIGHT -> listOf(HealthPermissions.WRITE_WEIGHT)
            HealthWriteType.WORKOUTS -> listOf(HealthPermissions.WRITE_EXERCISE, HealthPermissions.WRITE_DISTANCE)
        }

        private fun range(from: Instant, to: Instant) = TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(to).build()
        private fun instant(milliseconds: Double): Instant = Instant.ofEpochMilli(milliseconds.toLong())
        private fun kilograms(mass: Mass) = mass.inGrams / 1000
        private fun distanceKey(key: String) = "$key/meters"

        /** Health Connect replaces what this app wrote under the same name with the higher version. */
        private fun named(key: String, version: Long): Metadata =
            Metadata.Builder().setClientRecordId(key).setClientRecordVersion(version).build()

        private fun <T> await(start: (Executor, OutcomeReceiver<T, HealthConnectException>) -> Unit): T {
            val answer = CompletableFuture<T>()
            start(Runnable::run, object : OutcomeReceiver<T, HealthConnectException> {
                override fun onResult(result: T) { answer.complete(result) }
                override fun onError(error: HealthConnectException) { answer.completeExceptionally(error) }
            })
            try { return answer.get() } catch (e: ExecutionException) { throw e.cause ?: e }
        }
    }
}
