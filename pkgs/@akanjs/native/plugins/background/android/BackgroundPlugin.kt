package com.akanjs.plugins.background

import android.app.Application
import android.content.pm.ApplicationInfo
import android.os.SystemClock
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundOutcome
import com.akanjs.runtime.AkanNativeBackgroundWork
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply
import org.json.JSONObject

/** The background page's side of its work (BackgroundRunner), and a debug build's way to start it from the page in front. */
class BackgroundPlugin(private val context: AkanNativePluginContext) : BackgroundPluginSpec {
    override fun task(reply: AkanNativeReply<BackgroundTaskResult>) {
        if (context.hasWindow) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, ONLY)
        reply.resolve(BackgroundTaskResult(task = BackgroundRunner.next()))
    }

    override fun done(args: BackgroundDoneArgs, reply: AkanNativeVoidReply) {
        if (context.hasWindow) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, ONLY)
        BackgroundRunner.finish(args.id, AkanNativeBackgroundOutcome.entries.first { it.json == args.outcome.json })
        reply.resolve()
    }

    override fun run(args: BackgroundRunArgs, reply: AkanNativeReply<BackgroundRunResult>) {
        if (context.app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) {
            return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "background.run() is for debug builds")
        }
        val page = AkanNativeBackground.pageFor(args.kind)
            ?: return reply.reject(AkanNativeErrorCode.NOT_FOUND, "this web bundle has no \"${args.kind}\" handler in its background.ts")
        val schedules = page.schedule().keys().asSequence().toList()
        if (args.kind == "schedule" && args.name !in schedules) {
            return reply.reject(
                AkanNativeErrorCode.NOT_FOUND,
                "this web bundle has no schedule named \"${args.name}\" in its background.ts, which has: ${schedules.joinToString()}",
            )
        }
        val started = SystemClock.elapsedRealtime()
        page.run(AkanNativeBackgroundWork(args.kind, JSONObject(args.data ?: emptyMap<String, Any>()), args.name)) { outcome ->
            val ms = (SystemClock.elapsedRealtime() - started).toDouble()
            reply.resolve(BackgroundRunResult(outcome = BackgroundOutcome.entries.first { it.json == outcome.json }, ms = ms))
        }
    }

    companion object {
        private const val ONLY = "only the background page is given work"

        fun launched(app: Application) = BackgroundRunner.launched(app)
    }
}
