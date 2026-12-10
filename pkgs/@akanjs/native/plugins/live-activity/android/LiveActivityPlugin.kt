package com.akanjs.plugins.liveactivity

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * An activity is an ongoing notification drawn from the template's `android` section; Android 16 promotes it to a
 * Live Update (status bar chip, ProgressStyle). The page starts and changes it: there is no push token, so a server
 * reaches it through the page (a push the push plugin hands over).
 */
class LiveActivityPlugin(private val context: AkanNativePluginContext) : LiveActivityPluginSpec {
    private val app: Context = context.activity.applicationContext
    private val manager: NotificationManager = app.getSystemService(NotificationManager::class.java)
    private val prefs = app.getSharedPreferences("akan.activity", Context.MODE_PRIVATE)
    private val events = LiveActivityEvents(context)
    private val kinds: List<String> = runCatching {
        app.packageManager.getApplicationInfo(app.packageName, PackageManager.GET_META_DATA)
            .metaData?.getString(KINDS_META)?.split(',')?.filter { it.isNotEmpty() }
    }.getOrNull() ?: emptyList()

    init {
        if (kinds.isNotEmpty()) {
            val channel = NotificationChannel(CHANNEL, "Live updates", NotificationManager.IMPORTANCE_DEFAULT)
            channel.setSound(null, null)
            manager.createNotificationChannel(channel)
        }
    }

    override fun setTemplate(args: LiveActivitySetTemplateArgs, reply: AkanNativeVoidReply) {
        if (kinds.isEmpty()) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, NO_ACTIVITIES)
        if (args.kind !in kinds) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, unknownKind(args.kind))
        val template = args.template as? JSONObject
            ?: return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "template must be an object")
        prefs.edit().putString("template.${args.kind}", template.toString()).apply()
        reply.resolve()
    }

    override fun getStatus(reply: AkanNativeReply<LiveActivityStatus>) =
        reply.resolve(LiveActivityStatus(enabled = manager.areNotificationsEnabled(), frequentPushes = false))

    override fun start(args: LiveActivityStartArgs, reply: AkanNativeReply<LiveActivityStartResult>) {
        if (kinds.isEmpty()) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, NO_ACTIVITIES)
        if (args.kind !in kinds) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, unknownKind(args.kind))
        if (!manager.areNotificationsEnabled())
            return reply.reject(AkanNativeErrorCode.PERMISSION_DENIED, "notifications are off for this app")
        val id = UUID.randomUUID().toString()
        post(id, args.kind, JSONObject(args.data), ongoing = true, alert = false)
        save(id, args.kind, JSONObject(args.data), LiveActivityState.ACTIVE)
        events.state(LiveActivityStateEvent(id, args.kind, LiveActivityState.ACTIVE))
        reply.resolve(LiveActivityStartResult(id))
    }

    override fun update(args: LiveActivityUpdateArgs, reply: AkanNativeVoidReply) {
        val kind = active(args.id) ?: return reply.reject(AkanNativeErrorCode.NOT_FOUND, gone(args.id))
        val data = JSONObject(args.data)
        save(args.id, kind, data, LiveActivityState.ACTIVE)
        post(args.id, kind, data, ongoing = true, alert = args.alert != null)
        reply.resolve()
    }

    override fun end(args: LiveActivityEndArgs, reply: AkanNativeVoidReply) {
        val kind = active(args.id) ?: return reply.reject(AkanNativeErrorCode.NOT_FOUND, gone(args.id))
        val data = args.data?.let { JSONObject(it) } ?: record(args.id)?.optJSONObject("data") ?: JSONObject()
        val immediate = args.dismissal == LiveActivityEndArgsDismissal.IMMEDIATE ||
            (args.dismissAt != null && args.dismissAt <= System.currentTimeMillis())
        val state = if (immediate) LiveActivityState.DISMISSED else LiveActivityState.ENDED
        save(args.id, kind, data, state)
        if (immediate) {
            manager.cancel(TAG_PREFIX + args.id, NOTIFICATION_ID)
        } else {
            val until = args.dismissAt?.toLong() ?: (System.currentTimeMillis() + DEFAULT_LINGER_MS)
            post(args.id, kind, data, ongoing = false, alert = false, timeoutAt = until)
        }
        events.state(LiveActivityStateEvent(args.id, kind, state))
        reply.resolve()
    }

    override fun list(reply: AkanNativeReply<LiveActivityListResult>) {
        val shown = manager.activeNotifications.mapNotNull { it.tag?.removePrefix(TAG_PREFIX) }.toSet()
        val activities = prefs.all.keys.filter { it.startsWith("activity.") }.mapNotNull { key ->
            val id = key.removePrefix("activity.")
            val record = record(id) ?: return@mapNotNull null
            val stored = LiveActivityState.from(record.optString("state")) ?: LiveActivityState.ACTIVE
            val state = if (id !in shown) LiveActivityState.DISMISSED else stored
            if (state == LiveActivityState.DISMISSED) prefs.edit().remove(key).apply()
            LiveActivity(id, record.optString("kind"), state, map(record.optJSONObject("data") ?: JSONObject()))
        }
        reply.resolve(LiveActivityListResult(activities))
    }

    private fun post(id: String, kind: String, data: JSONObject, ongoing: Boolean, alert: Boolean, timeoutAt: Long? = null) {
        val section = prefs.getString("template.$kind", null)
            ?.let { runCatching { JSONObject(it).optJSONObject("android") }.getOrNull() } ?: JSONObject()
        val label = app.packageManager.getApplicationLabel(app.applicationInfo).toString()
        val builder = Notification.Builder(app, CHANNEL)
            .setSmallIcon(smallIcon)
            .setContentTitle(fill(section.optString("title").ifEmpty { label }, data))
            .setOngoing(ongoing)
            .setOnlyAlertOnce(!alert)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setContentIntent(open(id, prefs.getString("template.$kind", null)?.let { JSONObject(it).optString("url") }, data))
        section.optString("text").takeIf { it.isNotEmpty() }?.let { builder.setContentText(fill(it, data)) }
        val total = number(section.opt("total"), data)?.takeIf { it > 0 } ?: 1.0
        val progress = number(section.opt("progress"), data)?.let { (it / total * 1000).toInt().coerceIn(0, 1000) }
        number(section.opt("timer"), data)?.let {
            builder.setWhen(it.toLong()).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
        }
        timeoutAt?.let { builder.setTimeoutAfter(maxOf(it - System.currentTimeMillis(), 1L)) }
        val chip = section.optString("chip").takeIf { it.isNotEmpty() }?.let { fill(it, data) }
        if (Build.VERSION.SDK_INT >= 36) {
            Api36.promote(builder, ongoing, progress, chip)
        } else if (progress != null) {
            builder.setProgress(1000, progress, false)
        }
        manager.notify(TAG_PREFIX + id, NOTIFICATION_ID, builder.build())
    }

    //? A notification without a small icon is refused: push.android's icon, else the app's, else a system one.
    private val smallIcon: Int by lazy {
        app.resources.getIdentifier("akan_native_push_icon", "drawable", app.packageName).takeIf { it != 0 }
            ?: app.applicationInfo.icon.takeIf { it != 0 }
            ?: android.R.drawable.stat_notify_sync
    }

    private fun open(id: String, url: String?, data: JSONObject): PendingIntent {
        val intent = url?.takeIf { it.isNotEmpty() }
            ?.let { Intent(Intent.ACTION_VIEW, Uri.parse(fill(it, data))).setPackage(app.packageName) }
            ?: app.packageManager.getLaunchIntentForPackage(app.packageName) ?: Intent()
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return PendingIntent.getActivity(app, id.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun record(id: String): JSONObject? =
        prefs.getString("activity.$id", null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    //? The user can swipe an ongoing notification away (Android 14+) and a reboot clears it, with no callback to the
    //? app: an activity whose notification is gone is dismissed, as iOS reports one the user removed.
    private fun active(id: String): String? {
        val record = record(id) ?: return null
        if (record.optString("state") != LiveActivityState.ACTIVE.json) return null
        val kind = record.optString("kind")
        if (manager.activeNotifications.none { it.tag == TAG_PREFIX + id }) {
            prefs.edit().remove("activity.$id").apply()
            events.state(LiveActivityStateEvent(id, kind, LiveActivityState.DISMISSED))
            return null
        }
        return kind
    }

    private fun save(id: String, kind: String, data: JSONObject, state: LiveActivityState) {
        val record = JSONObject().put("kind", kind).put("data", data).put("state", state.json)
        prefs.edit().putString("activity.$id", record.toString()).apply()
    }

    private fun unknownKind(kind: String) = "kind $kind is not among widgets.liveActivities.kinds (${kinds.joinToString(", ")})"

    private fun gone(id: String) = "no Live Activity $id: it ended or was dismissed"

    private fun value(path: String, data: JSONObject): Any? {
        var current: Any? = data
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

    private fun number(spec: Any?, data: JSONObject): Double? = when (spec) {
        is Number -> spec.toDouble()
        is String -> when (val v = value(spec, data)) {
            is Number -> v.toDouble()
            is String -> v.toDoubleOrNull()
            else -> null
        }
        else -> null
    }

    private fun fill(template: String, data: JSONObject): String = PLACEHOLDER.replace(template) { match ->
        when (val v = value(match.groupValues[1].trim(), data)) {
            null -> ""
            is Int, is Long -> v.toString()
            is Number -> v.toDouble().let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }
            else -> v.toString()
        }
    }

    private fun map(o: JSONObject): Map<String, Any> = o.keys().asSequence().associateWith { o.get(it) }

    private object Api36 {
        fun promote(builder: Notification.Builder, ongoing: Boolean, progress: Int?, chip: String?) {
            //? Android 16's SDK names no setter or constant for the request; AndroidX's compat builder sets this extra.
            builder.addExtras(Bundle().apply { putBoolean("android.requestPromotedOngoing", ongoing) })
            chip?.let { builder.setShortCriticalText(it) }
            if (progress != null) {
                builder.setStyle(
                    Notification.ProgressStyle()
                        .setProgressSegments(listOf(Notification.ProgressStyle.Segment(1000)))
                        .setProgress(progress),
                )
            }
        }
    }

    private companion object {
        const val CHANNEL = "akan.live-activity"
        const val TAG_PREFIX = "akan.activity:"
        const val NOTIFICATION_ID = 1
        const val KINDS_META = "com.akanjs.activity.kinds"
        //? iOS keeps an ended activity on the lock screen for up to four hours unless told otherwise.
        const val DEFAULT_LINGER_MS = 4 * 60 * 60 * 1000L
        const val NO_ACTIVITIES = "the app declares no Live Activities (widgets.liveActivities in the config)"
        val PLACEHOLDER = Regex("\\{\\{([^}]*)\\}\\}")
    }
}
