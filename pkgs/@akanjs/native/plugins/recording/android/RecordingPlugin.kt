package com.akanjs.plugins.recording

import android.os.Build
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeVoidReply

/** Called by the page's own script (src/page.ts) around its live microphone tracks. */
class RecordingPlugin(private val context: AkanNativePluginContext) : RecordingPluginSpec {
    /** The page still wants it: it may stop while the user answers the question. */
    private var wanted = false

    override fun begin(args: RecordingOptions, reply: AkanNativeVoidReply) {
        wanted = true
        // Without it the recording runs all the same, with no notification in the drawer.
        val notices = if (Build.VERSION.SDK_INT >= 33) arrayOf("android.permission.POST_NOTIFICATIONS") else emptyArray()
        context.requestPermissions(notices) {
            if (!wanted) return@requestPermissions reply.resolve()
            RecordingService.shown.start(context.app, args.title, System.currentTimeMillis()) { failure ->
                if (failure == null || !wanted) reply.resolve() else reply.reject(AkanNativeErrorCode.INTERNAL, "Android refused the microphone service: ${failure.message}")
            }
        }
    }

    override fun end(reply: AkanNativeVoidReply) {
        leave()
        reply.resolve()
    }

    override fun documentEnded(document: String) = leave()

    override fun destroy() = leave()

    private fun leave() {
        wanted = false
        RecordingService.shown.stop()
    }
}
