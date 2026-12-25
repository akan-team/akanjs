package com.akanjs.plugins.transfers

import android.app.Activity
import android.app.Application
import android.os.Bundle
import com.akanjs.runtime.AkanNativeCall
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply
import org.json.JSONObject

/** Files that travel in jobs of the system (Transfers, TransferJobService); this is the page's door to them. */
class TransfersPlugin(private val context: AkanNativePluginContext) : TransfersPluginSpec, Transfers.Page {
    private val app = context.app
    private val events = TransfersEvents(context)
    private val transfers = Transfers.open(app)
    private var hearsEnds = false
    private var hearsProgress = false
    override var visible = true // the shell creates plugins while the activity is being resumed

    private val lifecycle = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) {
            visible = true
            transfers.tell()
        }

        override fun onActivityStopped(activity: Activity) { visible = false }
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivityResumed(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    init {
        if (context.hasWindow) {
            transfers.page = this
            context.activity.registerActivityLifecycleCallbacks(lifecycle)
        }
        transfers.recover(app)
    }

    override fun download(args: TransfersDownloadOptions, reply: AkanNativeReply<TransfersDownloadResult>) {
        val plan = checked(reply.call, "download from") { TransferPlan(args) } ?: return
        if (plan.location(activity).isDirectory) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "${plan.file.path} is a folder in ${plan.file.base.json}")
        reply.resolve(TransfersDownloadResult(start(plan, args.toAkanNative(), reply.call)))
    }

    override fun upload(args: TransfersUploadOptions, reply: AkanNativeReply<TransfersUploadResult>) {
        val plan = checked(reply.call, "upload to") { TransferPlan(args).apply { checkParts(location(app).length()) } } ?: return
        if (!plan.location(app).isFile) return reply.reject(AkanNativeErrorCode.NOT_FOUND, "${plan.file.path} is no file in ${plan.file.base.json}")
        reply.resolve(TransfersUploadResult(start(plan, args.toAkanNative(), reply.call)))
    }

    private fun checked(call: AkanNativeCall, what: String, plan: () -> TransferPlan): TransferPlan? = try {
        plan().takeIf { call.inScope(mapOf("url" to it.url), urlFields = setOf("url"), what = "$what ${it.url}") }
    } catch (e: InvalidTransfer) {
        call.reject(AkanNativeErrorCode.INVALID_ARGS, e.message ?: "invalid transfer")
        null
    }

    private fun start(plan: TransferPlan, options: JSONObject, call: AkanNativeCall) = transfers.add(app, plan, options, call.scope)

    override fun list(reply: AkanNativeReply<TransfersListResult>) = reply.resolve(TransfersListResult(transfers.list().map { it.listed }))
    override fun pause(args: TransfersPauseArgs, reply: AkanNativeVoidReply) = with(args.id, reply) { transfers.pause(app, it) }
    override fun resume(args: TransfersResumeArgs, reply: AkanNativeVoidReply) = with(args.id, reply) { transfers.resume(app, it) }
    override fun cancel(args: TransfersCancelArgs, reply: AkanNativeVoidReply) =
        if (transfers.forgetLost(args.id)) reply.resolve() else with(args.id, reply) { transfers.cancel(app, it) }

    private fun with(id: String, reply: AkanNativeVoidReply, work: (TransferRecord) -> Unit) {
        work(transfers.underWay(id) ?: return reply.reject(AkanNativeErrorCode.NOT_FOUND, "no transfer $id is under way"))
        reply.resolve()
    }

    override fun startListening(event: String) {
        if (event == "progress") hearsProgress = true
        if (event != "end") return
        hearsEnds = true
        transfers.tell()
    }

    override fun stopListening(event: String) {
        if (event == "progress") hearsProgress = false else hearsEnds = false
    }

    override fun progress(progress: TransfersTransferProgress) {
        if (hearsProgress) events.progress(progress)
    }

    override fun end(end: TransfersTransferEnd): Boolean {
        if (hearsEnds) events.end(end)
        return hearsEnds
    }

    override fun destroy() {
        if (context.hasWindow) context.activity.unregisterActivityLifecycleCallbacks(lifecycle)
        if (transfers.page === this) transfers.page = null
    }
}
