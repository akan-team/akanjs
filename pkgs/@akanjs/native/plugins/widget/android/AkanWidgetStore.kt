package com.akanjs.plugins.widget

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** What the widget plugin stores per kind, under the keys the iOS App Group uses. */
object AkanWidgetStore {
    private const val FILE = "akan.widget"

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun put(context: Context, kind: String, part: String, value: JSONObject) {
        prefs(context).edit().putString("akan.widget.$kind.$part", value.toString()).apply()
    }

    fun template(context: Context, kind: String): JSONObject? =
        prefs(context).getString("akan.widget.$kind.template", null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    fun data(context: Context, kind: String): AkanWidgetData =
        AkanWidgetData.parse(prefs(context).getString("akan.widget.$kind.data", null))

    fun flip(context: Context, kind: String, path: String) {
        val root = prefs(context).getString("akan.widget.$kind.data", null)
            ?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
        val parts = path.split('.')
        var target = root
        for (part in parts.dropLast(1)) target = target.optJSONObject(part) ?: JSONObject().also { target.put(part, it) }
        target.put(parts.last(), !AkanWidgetData.truthy(target.opt(parts.last())))
        put(context, kind, "data", root)
    }

    @Synchronized
    fun record(context: Context, event: JSONObject) {
        val queue = takeQueue(context, keep = true)
        queue.put(event)
        while (queue.length() > 64) queue.remove(0)
        prefs(context).edit().putString(ACTIONS, queue.toString()).apply()
    }

    @Synchronized
    fun takeQueue(context: Context, keep: Boolean = false): JSONArray {
        val queue = prefs(context).getString(ACTIONS, null)?.let { runCatching { JSONArray(it) }.getOrNull() } ?: JSONArray()
        if (!keep) prefs(context).edit().remove(ACTIONS).apply()
        return queue
    }

    private const val ACTIONS = "akan.widget.actions"
}
