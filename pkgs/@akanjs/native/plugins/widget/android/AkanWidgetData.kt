package com.akanjs.plugins.widget

import org.json.JSONArray
import org.json.JSONObject

/** A kind's data object: `{{a.b}}` in text and the paths numbers and dates name read from it, as on iOS. */
class AkanWidgetData(private val root: JSONObject) {
    fun value(path: String): Any? {
        var current: Any? = root
        for (part in path.split('.')) {
            current = when (current) {
                is JSONObject -> current.opt(part)
                is JSONArray -> part.toIntOrNull()?.let { current.opt(it) }
                else -> null
            }
            if (current == null || current == JSONObject.NULL) return null
        }
        return current
    }

    fun number(path: String): Double? = when (val v = value(path)) {
        is Number -> v.toDouble()
        is String -> v.toDoubleOrNull()
        else -> null
    }

    fun text(path: String): String = when (val v = value(path)) {
        null -> ""
        is Int, is Long -> v.toString()
        is Number -> v.toDouble().let { if (it % 1.0 == 0.0 && Math.abs(it) < 1e15) it.toLong().toString() else it.toString() }
        else -> v.toString()
    }

    fun truthy(path: String): Boolean = truthy(value(path))

    fun interpolate(template: String): String = PLACEHOLDER.replace(template) { text(it.groupValues[1].trim()) }

    /** A number in the template, or the path of one in the data. */
    fun resolve(number: Any?): Double? = when (number) {
        is Number -> number.toDouble()
        is String -> number(number)
        else -> null
    }

    companion object {
        private val PLACEHOLDER = Regex("\\{\\{([^}]*)\\}\\}")

        fun truthy(value: Any?): Boolean = when (value) {
            null, JSONObject.NULL -> false
            is Boolean -> value
            is Number -> value.toDouble() != 0.0
            is String -> value.isNotEmpty()
            is JSONArray -> value.length() > 0
            else -> true
        }

        fun parse(json: String?): AkanWidgetData =
            AkanWidgetData(json?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject())
    }
}
