package com.akanjs.plugins.widget

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.text.SpannableString
import android.text.Spanned
import android.text.format.DateFormat
import android.text.format.DateUtils
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.util.TypedValue
import android.view.Gravity
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject

/**
 * Draws the view tree of plugins/widget/src/template.ts as RemoteViews, one per node, from the layouts in res/.
 * SF Symbols have no Android counterpart, so a symbol node draws nothing; spacing and fixed frames need API 31.
 */
class AkanWidgetRenderer(
    private val context: Context,
    private val data: AkanWidgetData,
    private val widgetId: Int,
    private val kind: String,
    private val provider: ComponentName,
) {
    private val night =
        context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private var links = 0

    fun root(template: JSONObject, family: String): RemoteViews {
        val root = RemoteViews(context.packageName, layout("akan_w_root"))
        //? A host given the same layout id reapplies onto the view it has, so addView alone stacks a second tree.
        root.removeAllViews(id("akan_w_root"))
        val node = template.optJSONObject(family) ?: template.optJSONObject("default")
        node?.let { render(it, top = true) }?.let { root.addView(id("akan_w_root"), it) }
        template.optString("background").takeIf { it.isNotEmpty() }?.let { color(it) }?.let {
            root.setInt(id("akan_w_root"), "setBackgroundColor", it)
        }
        template.optString("url").takeIf { it.isNotEmpty() }?.let { link(root, id("akan_w_root"), it) }
        return root
    }

    private fun render(node: JSONObject, top: Boolean = false): RemoteViews? {
        node.optString("when").takeIf { it.isNotEmpty() }?.let { if (!data.truthy(it)) return null }
        val fill = top || node.optJSONObject("frame")?.optString("maxWidth") == "infinity"
        return when (val type = node.optString("type")) {
            "vstack", "hstack", "zstack" -> stack(node, type, fill, top)
            "button" -> stack(node, "hstack", fill, top).also { tap(it, node) }
            "spacer" -> RemoteViews(context.packageName, layout("akan_w_spacer"))
            "text" -> text(node, data.interpolate(node.optString("text")), fill)
            "date" -> text(node, date(node), fill)
            "timer" -> timer(node)
            "progress" -> progress(node, "akan_w_progress")
            "gauge" -> if (node.optString("style") == "linear") progress(node, "akan_w_progress") else gauge(node)
            else -> null
        }?.also { views -> style(views, node, node.optString("type")) }
    }

    private fun stack(node: JSONObject, type: String, fill: Boolean, top: Boolean): RemoteViews {
        val views = RemoteViews(context.packageName, layout("akan_w_$type" + if (fill) "_fill" else ""))
        val box = id("akan_w_box")
        val align = node.optString("align")
        val gravity = when (type) {
            "vstack" -> horizontal(align) or if (top) Gravity.CENTER_VERTICAL else 0
            "hstack" -> vertical(align) or if (top) Gravity.CENTER_HORIZONTAL else 0
            else -> horizontal(align) or vertical(align)
        }
        views.setInt(box, "setGravity", gravity)
        val children = node.optJSONArray("children") ?: JSONArray()
        val spacing = if (node.has("spacing")) node.optDouble("spacing", 8.0) else 8.0
        var first = true
        for (i in 0 until children.length()) {
            val child = children.optJSONObject(i) ?: continue
            val drawn = render(child) ?: continue
            val rootView = rootOf(child)
            if (!first && type != "zstack" && rootView != null && Build.VERSION.SDK_INT >= 31)
                Api31.gap(drawn, rootView, type == "vstack", dp(spacing))
            views.addView(box, drawn)
            first = false
        }
        return views
    }

    private fun text(node: JSONObject, text: String, fill: Boolean): RemoteViews {
        val views = RemoteViews(context.packageName, layout(if (fill) "akan_w_text_fill" else "akan_w_text"))
        views.setTextViewText(id("akan_w_text"), spanned(node, text))
        return views
    }

    private fun spanned(node: JSONObject, text: String): CharSequence {
        val bold = node.optString("weight") in setOf("semibold", "bold", "heavy") || node.optString("font") == "headline"
        val family = when (node.optString("design")) {
            "monospaced" -> "monospace"
            "serif" -> "serif"
            else -> null
        }
        if (!bold && family == null) return text
        return SpannableString(text).apply {
            if (bold) setSpan(StyleSpan(Typeface.BOLD), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            if (family != null) setSpan(TypefaceSpan(family), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
    }

    private fun date(node: JSONObject): String {
        val ms = data.resolve(node.opt("date"))?.toLong() ?: return ""
        return when (node.optString("style")) {
            "date" -> DateFormat.getDateFormat(context).format(ms)
            "relative", "offset" ->
                DateUtils.getRelativeTimeSpanString(ms, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString()
            else -> DateFormat.getTimeFormat(context).format(ms)
        }
    }

    private fun timer(node: JSONObject): RemoteViews {
        val views = RemoteViews(context.packageName, layout("akan_w_timer"))
        val left = (data.resolve(node.opt("date")) ?: 0.0).toLong() - System.currentTimeMillis()
        val text = id("akan_w_text")
        views.setChronometer(text, SystemClock.elapsedRealtime() + maxOf(left, 0L), null, left > 0)
        views.setChronometerCountDown(text, true)
        return views
    }

    private fun fraction(node: JSONObject): Int {
        val value = data.resolve(node.opt("value")) ?: 0.0
        val total = data.resolve(node.opt("total"))?.takeIf { it > 0 } ?: 1.0
        return (value / total * 1000).toInt().coerceIn(0, 1000)
    }

    private fun progress(node: JSONObject, name: String): RemoteViews {
        val views = RemoteViews(context.packageName, layout(name))
        views.setProgressBar(id("akan_w_progress"), 1000, fraction(node), false)
        return views
    }

    private fun gauge(node: JSONObject): RemoteViews {
        val views = progress(node, "akan_w_gauge")
        views.setTextViewText(id("akan_w_text"), data.interpolate(node.optString("label")))
        return views
    }

    private fun rootOf(node: JSONObject): Int? = when (node.optString("type")) {
        "vstack", "hstack", "zstack", "button" -> id("akan_w_box")
        "progress" -> id("akan_w_progress")
        "gauge" -> if (node.optString("style") == "linear") id("akan_w_progress") else id("akan_w_box")
        "text", "date", "timer" -> id("akan_w_text")
        else -> null
    }

    private fun style(views: RemoteViews, node: JSONObject, type: String) {
        val target = rootOf(node) ?: return
        if (type in setOf("text", "date", "timer", "gauge")) {
            val text = id("akan_w_text")
            FONT_SIZES[node.optString("font")]?.let { views.setTextViewTextSize(text, TypedValue.COMPLEX_UNIT_SP, it) }
            val base = color(node.optString("color").ifEmpty { "primary" }) ?: Color.BLACK
            val alpha = node.optDouble("opacity", 1.0).coerceIn(0.0, 1.0)
            views.setTextColor(text, Color.argb((Color.alpha(base) * alpha).toInt(), Color.red(base), Color.green(base), Color.blue(base)))
            if (node.has("lineLimit")) views.setInt(text, "setMaxLines", node.optInt("lineLimit"))
            if (type != "gauge") views.setInt(text, "setGravity", horizontal(node.optString("align")) or Gravity.CENTER_VERTICAL)
        }
        if (node.has("padding")) dp(node.optDouble("padding")).let { views.setViewPadding(target, it, it, it, it) }
        node.optJSONObject("frame")?.let { if (Build.VERSION.SDK_INT >= 31) Api31.frame(views, target, it, this::dp) }
        node.optString("url").takeIf { it.isNotEmpty() }?.let { link(views, target, it) }
    }

    private fun tap(views: RemoteViews, node: JSONObject) {
        val intent = Intent(context, AkanWidgetTapReceiver::class.java)
            .putExtra("kind", kind)
            .putExtra("provider", provider.flattenToString())
            .putExtra("action", node.optString("action"))
            .putExtra("toggle", node.optString("toggle"))
        val pending = PendingIntent.getBroadcast(
            context, widgetId * REQUESTS_PER_WIDGET + links++, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        views.setOnClickPendingIntent(id("akan_w_box"), pending)
    }

    private fun link(views: RemoteViews, target: Int, url: String) {
        val uri = Uri.parse(data.interpolate(url))
        val intent = Intent(Intent.ACTION_VIEW, uri).setPackage(context.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val request = widgetId * REQUESTS_PER_WIDGET + links++
        val pending = PendingIntent.getActivity(
            context, request, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        views.setOnClickPendingIntent(target, pending)
    }

    fun color(name: String): Int? {
        if (name.startsWith("#") && (name.length == 7 || name.length == 9)) {
            val rgb = name.substring(1, 7).toLongOrNull(16) ?: return null
            val alpha = if (name.length == 9) name.substring(7, 9).toLongOrNull(16) ?: return null else 0xFFL
            return ((alpha shl 24) or rgb).toInt()
        }
        val (light, dark) = SEMANTIC[name] ?: return null
        return (if (night) dark else light).toInt()
    }

    private fun horizontal(align: String) = when {
        align.contains("leading", ignoreCase = true) -> Gravity.START
        align.contains("trailing", ignoreCase = true) -> Gravity.END
        else -> Gravity.CENTER_HORIZONTAL
    }

    private fun vertical(align: String) = when {
        align.startsWith("top") -> Gravity.TOP
        align.startsWith("bottom") -> Gravity.BOTTOM
        else -> Gravity.CENTER_VERTICAL
    }

    fun dp(value: Double): Int = (value * context.resources.displayMetrics.density).toInt()

    private fun layout(name: String) = resource(name, "layout")

    private fun id(name: String) = resource(name, "id")

    //? The plugin cannot import the app's R class, whose package is the app's: the ids are looked up once by name.
    private fun resource(name: String, type: String): Int =
        IDS.getOrPut("$type/$name") { context.resources.getIdentifier(name, type, context.packageName) }

    private object Api31 {
        fun gap(views: RemoteViews, target: Int, vertical: Boolean, px: Int) {
            val edge = if (vertical) RemoteViews.MARGIN_TOP else RemoteViews.MARGIN_START
            views.setViewLayoutMargin(target, edge, px.toFloat(), TypedValue.COMPLEX_UNIT_PX)
        }

        fun frame(views: RemoteViews, target: Int, frame: JSONObject, dp: (Double) -> Int) {
            if (frame.has("width")) views.setViewLayoutWidth(target, dp(frame.optDouble("width")).toFloat(), TypedValue.COMPLEX_UNIT_PX)
            if (frame.has("height")) views.setViewLayoutHeight(target, dp(frame.optDouble("height")).toFloat(), TypedValue.COMPLEX_UNIT_PX)
        }
    }

    companion object {
        //? Above the template's 400-node cap, so one widget's tap targets never reuse another widget's request codes.
        private const val REQUESTS_PER_WIDGET = 512
        private val IDS = HashMap<String, Int>()
        private val FONT_SIZES = mapOf(
            "largeTitle" to 34f, "title" to 28f, "title2" to 22f, "title3" to 20f, "headline" to 17f,
            "subheadline" to 15f, "body" to 17f, "callout" to 16f, "footnote" to 13f, "caption" to 12f, "caption2" to 11f,
        )
        private val SEMANTIC = mapOf(
            "primary" to (0xFF000000L to 0xFFFFFFFFL),
            "secondary" to (0x993C3C43L to 0x99EBEBF5L),
            "tertiary" to (0x4D3C3C43L to 0x4DEBEBF5L),
            "accent" to (0xFF007AFFL to 0xFF0A84FFL),
            "success" to (0xFF34C759L to 0xFF30D158L),
            "warning" to (0xFFFF9500L to 0xFFFF9F0AL),
            "danger" to (0xFFFF3B30L to 0xFFFF453AL),
            "background" to (0xFFFFFFFFL to 0xFF000000L),
        )
    }
}
