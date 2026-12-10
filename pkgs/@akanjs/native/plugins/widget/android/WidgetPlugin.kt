package com.akanjs.plugins.widget

import android.appwidget.AppWidgetManager
import android.content.Context
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply
import org.json.JSONObject

/**
 * Home screen widgets drawn from the same view tree as on iOS (AkanWidgetRenderer). The build declares one receiver per
 * `widgets.kinds` entry; setTemplate and setData store what it draws and redraw the kind's placed widgets.
 */
class WidgetPlugin(private val context: AkanNativePluginContext) : WidgetPluginSpec {
    private val app: Context = context.activity.applicationContext

    override fun setTemplate(args: WidgetSetTemplateArgs, reply: AkanNativeVoidReply) {
        val template = args.template as? JSONObject
            ?: return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "template must be an object")
        store(args.kind, "template", template, reply)
    }

    override fun setData(args: WidgetSetDataArgs, reply: AkanNativeVoidReply) =
        store(args.kind, "data", JSONObject(args.data), reply)

    override fun reload(args: WidgetReloadArgs, reply: AkanNativeVoidReply) {
        val kinds = AkanWidgetProvider.kinds(app)
        if (kinds.isEmpty()) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, NO_WIDGETS)
        val kind = args.kind
        if (kind != null && kind !in kinds) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, unknownKind(kind, kinds.keys))
        for ((name, component) in kinds) if (kind == null || kind == name) AkanWidgetProvider.refresh(app, name, component)
        reply.resolve()
    }

    override fun getInstalled(reply: AkanNativeReply<WidgetGetInstalledResult>) {
        val manager = AppWidgetManager.getInstance(app)
        val widgets = AkanWidgetProvider.kinds(app).flatMap { (kind, component) ->
            manager.getAppWidgetIds(component).toList().mapNotNull { id ->
                WidgetFamily.from(AkanWidgetProvider.family(manager, id))?.let { WidgetInstalledWidget(kind, it) }
            }
        }
        reply.resolve(WidgetGetInstalledResult(widgets))
    }

    override fun requestPin(args: WidgetRequestPinArgs, reply: AkanNativeReply<WidgetRequestPinResult>) {
        val kinds = AkanWidgetProvider.kinds(app)
        if (kinds.isEmpty()) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, NO_WIDGETS)
        val component = kinds[args.kind]
            ?: return reply.reject(AkanNativeErrorCode.INVALID_ARGS, unknownKind(args.kind, kinds.keys))
        val manager = AppWidgetManager.getInstance(app)
        val requested = manager.isRequestPinAppWidgetSupported && manager.requestPinAppWidget(component, null, null)
        reply.resolve(WidgetRequestPinResult(requested))
    }

    private fun store(kind: String, part: String, value: JSONObject, reply: AkanNativeVoidReply) {
        val kinds = AkanWidgetProvider.kinds(app)
        if (kinds.isEmpty()) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, NO_WIDGETS)
        val component = kinds[kind] ?: return reply.reject(AkanNativeErrorCode.INVALID_ARGS, unknownKind(kind, kinds.keys))
        AkanWidgetStore.put(app, kind, part, value)
        AkanWidgetProvider.refresh(app, kind, component)
        reply.resolve()
    }

    private fun unknownKind(kind: String, kinds: Set<String>) =
        "kind $kind is not among widgets.kinds (${kinds.joinToString(", ")})"

    private companion object {
        const val NO_WIDGETS = "the app declares no widgets (widgets.kinds in the config)"
    }
}
