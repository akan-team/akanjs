package com.akanjs.plugins.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.widget.RemoteViews

/** The receiver of every widget kind: the build generates one empty subclass per kind (com.akanjs.generated). */
open class AkanWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val component = ComponentName(context, javaClass)
        val kind = kindOf(context, component) ?: return
        for (id in ids) draw(context, manager, kind, id, component)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_TAP) return super.onReceive(context, intent)
        val component = ComponentName(context, javaClass)
        val kind = kindOf(context, component) ?: return
        val action = intent.getStringExtra("action") ?: return
        intent.getStringExtra("toggle")?.takeIf { it.isNotEmpty() }?.let { AkanWidgetStore.flip(context, kind, it) }
        val event = org.json.JSONObject().put("kind", kind).put("action", action).put("at", System.currentTimeMillis().toDouble())
        AkanWidgetStore.record(context, event)
        refresh(context, kind, component)
        WidgetPlugin.tapped()
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) {
        val component = ComponentName(context, javaClass)
        kindOf(context, component)?.let { draw(context, manager, it, id, component) }
    }

    companion object {
        private const val KIND_META = "com.akanjs.widget.kind"
        const val ACTION_TAP = "com.akanjs.widget.TAP"

        /** The declared kinds and their receivers, read from the manifest's meta-data. */
        fun kinds(context: Context): Map<String, ComponentName> =
            AppWidgetManager.getInstance(context).getInstalledProvidersForPackage(context.packageName, null)
                .mapNotNull { info -> kindOf(context, info.provider)?.let { it to info.provider } }
                .toMap()

        @Suppress("DEPRECATION")
        private fun kindOf(context: Context, component: ComponentName): String? =
            runCatching {
                context.packageManager.getReceiverInfo(component, PackageManager.GET_META_DATA).metaData?.getString(KIND_META)
            }.getOrNull()

        fun refresh(context: Context, kind: String, component: ComponentName) {
            val manager = AppWidgetManager.getInstance(context)
            for (id in manager.getAppWidgetIds(component)) draw(context, manager, kind, id, component)
        }

        //? Android sizes are cells, not families: the narrowest widths draw `small`, wide and short ones `medium`.
        fun family(manager: AppWidgetManager, id: Int): String {
            val options = manager.getAppWidgetOptions(id)
            val width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH)
            val height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
            return when {
                width in 1 until 200 -> "small"
                height in 1 until 200 -> "medium"
                width == 0 -> "small"
                else -> "large"
            }
        }

        private fun draw(context: Context, manager: AppWidgetManager, kind: String, id: Int, component: ComponentName) {
            val template = AkanWidgetStore.template(context, kind)
            val views = if (template == null) {
                RemoteViews(context.packageName, context.resources.getIdentifier("akan_w_loading", "layout", context.packageName))
            } else {
                AkanWidgetRenderer(context, AkanWidgetStore.data(context, kind), id, kind, component)
                    .root(template, family(manager, id))
            }
            manager.updateAppWidget(id, views)
        }
    }
}
