package com.akanjs.plugins.track

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply

/** The page's door to TrackRecorder, which goes on without it. */
class TrackPlugin(private val context: AkanNativePluginContext) : TrackPluginSpec {
    private val app = context.app
    private val events = TrackEvents(context)
    private val recorder = TrackRecorder.of(app)
    private val hear: (TrackPoint) -> Unit = { events.point(it) }

    init {
        if (context.hasWindow) recorder.handOver() // what failed after the last stop()
    }

    override fun start(args: TrackOptions, reply: AkanNativeVoidReply) {
        if (!context.hasWindow) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "a track starts on the screen")
        val distance = args.distance ?: TrackRecorder.DISTANCE
        if (!(distance >= 0 && distance <= 100_000)) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "distance must be meters from 0 to 100000")
        if (args.title.isBlank()) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "title says what the user started")
        context.requestPermissions(PERMISSIONS) {
            if (PERMISSIONS.none { app.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) {
                return@requestPermissions reply.reject(AkanNativeErrorCode.PERMISSION_DENIED, "location access was denied")
            }
            // Without it the track runs all the same, with no notification in the drawer.
            val notices = if (Build.VERSION.SDK_INT >= 33) arrayOf("android.permission.POST_NOTIFICATIONS") else emptyArray()
            context.requestPermissions(notices) {
                val since = recorder.store.since.takeIf { args.append == true } ?: System.currentTimeMillis()
                TrackService.shown.start(app, args.title, since) { refused ->
                    val failure = refused ?: runCatching { recorder.begin(distance, since) }.exceptionOrNull()
                    if (failure == null) return@start reply.resolve()
                    TrackService.shown.stop()
                    reply.reject(AkanNativeErrorCode.INTERNAL, "the track did not start: ${failure.message}")
                }
            }
        }
    }

    override fun stop(reply: AkanNativeVoidReply) {
        recorder.end()
        TrackService.shown.stop()
        reply.resolve()
    }

    override fun getState(reply: AkanNativeReply<TrackState>) =
        reply.resolve(TrackState(recording = recorder.recording, since = recorder.store.since?.toDouble(), count = recorder.store.count.toDouble()))

    override fun points(args: TrackPointsOptions, reply: AkanNativeReply<TrackPointsResult>) {
        val limit = (args.limit ?: MOST).coerceIn(1.0, MOST).toInt()
        reply.resolve(TrackPointsResult(points = recorder.store.points(after = args.after ?: 0.0, limit = limit)))
    }

    override fun startListening(event: String) {
        if (event == "point") recorder.onPoint = hear
    }

    override fun stopListening(event: String) {
        if (event == "point" && recorder.onPoint === hear) recorder.onPoint = null
    }

    override fun destroy() {
        if (recorder.onPoint === hear) recorder.onPoint = null
    }

    private companion object {
        const val MOST = 5000.0
        val PERMISSIONS = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
    }
}
