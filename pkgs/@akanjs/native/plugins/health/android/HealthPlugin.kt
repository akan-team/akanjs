package com.akanjs.plugins.health

import android.content.pm.PackageManager
import android.health.connect.HealthConnectException
import android.health.connect.HealthConnectManager
import android.health.connect.HealthPermissions
import android.os.UserManager
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply
import java.time.ZoneId

/**
 * Health Connect, a part of the system since Android 14: https://developer.android.com/health-and-fitness/health-connect
 * As on iOS, a kind that was refused, or not asked for yet, reads as empty: a page is not told which of the two it was.
 * Every failure is caught here and answered with its code alone, as the bridge writes what it catches itself to the log,
 * and Health Connect's own messages quote the record.
 */
class HealthPlugin(private val context: AkanNativePluginContext) : HealthPluginSpec {
    private val manager = context.app.getSystemService(HealthConnectManager::class.java)
    private val store by lazy { HealthStore(context.app, manager) }
    /** What the app's config names, as the build writes it (lib/health.ts). */
    private val declared: Set<String> by lazy {
        val info = context.app.packageManager.getPackageInfo(context.app.packageName, PackageManager.GET_PERMISSIONS)
        info.requestedPermissions.orEmpty().toSet()
    }

    /** A device may leave Health Connect out, as cars do. In a work profile it is there and fails every call. */
    override val unsupported: Set<String> =
        if (manager == null || context.app.getSystemService(UserManager::class.java).isProfile)
            setOf("requestAccess", "readDaily", "readSamples", "writeSamples")
        else emptySet()

    override fun requestAccess(reply: AkanNativeVoidReply) {
        val kinds = HealthType.entries.flatMap(HealthStore::readPermissions) + HealthWriteType.entries.flatMap(HealthStore::writePermissions)
        val open = kinds.filter { it in declared && !store.granted(it) }
        if (open.isEmpty()) return reply.resolve()
        context.requestPermissions(open.toTypedArray()) { reply.resolve() }
    }

    override fun readDaily(args: HealthReadDailyArgs, reply: AkanNativeReply<HealthReadDailyResult>) {
        val type = HealthType.entries.first { it.json == args.type.json }
        if (!allowed("read", type.json, HealthStore.readPermissions(type), reply)) return
        val runs = HealthDays.runs(args.from, args.to, ZoneId.systemDefault())
            ?: return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "from and to must be days")
        answer(reply, HealthStore.readPermissions(type)) { HealthReadDailyResult(days = store.daily(args.type, runs)) }
    }

    override fun readSamples(args: HealthReadSamplesArgs, reply: AkanNativeReply<HealthReadSamplesResult>) {
        if (!allowed("read", args.type.json, HealthStore.readPermissions(args.type), reply)) return
        if (!HealthLimits.reads(args.from, args.to, args.limit))
            return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "from, to or limit is out of range")
        answer(reply, HealthStore.readPermissions(args.type)) {
            val limit = args.limit.toInt()
            // One more than asked for says whether anything is left out.
            val samples = store.samples(args.type, args.from.toLong(), args.to.toLong(), limit + 1)
            HealthReadSamplesResult(samples = samples.take(limit), more = samples.size > limit)
        }
    }

    override fun writeSamples(args: HealthWriteSamplesArgs, reply: AkanNativeVoidReply) {
        val permissions = HealthStore.writePermissions(args.type)
        if (!allowed("write", args.type.json, permissions, reply)) return
        if (!args.samples.all { HealthLimits.writes(it.start, it.end, it.kg, it.meters, args.type == HealthWriteType.WORKOUTS) })
            return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "a sample is out of range")
        val measured = args.samples.any { it.meters != null }
        if (!permissions.all { store.granted(it) || (it == HealthPermissions.WRITE_DISTANCE && !measured) })
            return reply.reject(AkanNativeErrorCode.PERMISSION_DENIED, "the person has not allowed the app to write this")
        answer(reply, permissions) { store.write(args.type, args.samples) }
    }

    private fun <T> allowed(access: String, type: String, permissions: List<String>, reply: AkanNativeReply<T>): Boolean {
        if (declared.containsAll(permissions)) return true
        reply.reject(AkanNativeErrorCode.NOT_ALLOWED, "the app's config does not name $type (health.$access)")
        return false
    }

    private fun <T> answer(reply: AkanNativeReply<T>, permissions: List<String>, work: () -> T) {
        Thread {
            try {
                reply.resolve(work())
            } catch (e: Exception) {
                val code = (e as? HealthConnectException)?.errorCode
                when {
                    code == HealthConnectException.ERROR_SECURITY || e is SecurityException ->
                        if (store.granted(permissions.first()))
                            reply.reject(AkanNativeErrorCode.NOT_ALLOWED, "health data is read while the app is in front", retryable = true)
                        else reply.reject(AkanNativeErrorCode.PERMISSION_DENIED, "the person has not allowed the app to write this")
                    code == HealthConnectException.ERROR_RATE_LIMIT_EXCEEDED ->
                        reply.reject(AkanNativeErrorCode.INTERNAL, "too many calls of Health Connect in a short time", retryable = true)
                    code == HealthConnectException.ERROR_DATA_SYNC_IN_PROGRESS ->
                        reply.reject(AkanNativeErrorCode.INTERNAL, "Health Connect is busy with its own data", retryable = true)
                    else -> reply.reject(AkanNativeErrorCode.INTERNAL, "Health Connect failed with ${code?.let { "code $it" } ?: e.javaClass.simpleName}")
                }
            }
        }.start()
    }
}
