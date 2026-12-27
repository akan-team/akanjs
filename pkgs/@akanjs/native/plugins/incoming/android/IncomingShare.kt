package com.akanjs.plugins.incoming

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Log
import com.akanjs.runtime.AkanNativeCompat
import org.json.JSONArray
import org.json.JSONObject

@Suppress("DEPRECATION") // getApplicationInfo(String, ApplicationInfoFlags) is API 33+
private fun <T> setting(context: Context, name: String, read: (String) -> T): T? = try {
    context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
        ?.getString("com.akanjs.incoming.$name")?.let(read)
} catch (e: Exception) {
    Log.e("AkanNative", "incoming: the $name settings are unreadable", e)
    null
}

/** native.incoming.documents, as the build put it into the manifest's meta-data: MIME types with their endings. */
internal object OpenedTypes {
    fun of(context: Context): List<Pair<String, List<String>>>? = setting(context, "documents") { text ->
        val types = JSONArray(text)
        (0 until types.length()).map { types.getJSONObject(it) }.map { type ->
            val endings = type.getJSONArray("extensions")
            type.getString("mime") to (0 until endings.length()).map { endings.getString(it) }
        }
    }
}

/** native.incoming.share, as the build put it into the manifest's meta-data. */
internal class ShareRules(json: JSONObject) {
    val text = json.optBoolean("text")
    val links = json.optBoolean("links")
    val files: List<String> = json.optJSONArray("files")?.let { list -> (0 until list.length()).map { list.optString(it) } } ?: emptyList()
    val maxFiles = json.optInt("maxFiles", 1)

    companion object {
        fun of(context: Context): ShareRules? = setting(context, "share") { ShareRules(JSONObject(it)) }
    }
}

internal class Skipped(val name: String, val reason: String)

/** What a SEND or VIEW intent carries, before its files are copied. */
internal class IncomingShare(
    val kind: String,
    val title: String?,
    val text: String?,
    val url: String?,
    val uris: List<Uri>,
    val type: String?,
    val skipped: List<Skipped>,
    val maxFiles: Int,
    val target: PickedTarget? = null,
    /** The type the app takes a file as, by its name and what its provider reports; null: it does not take it. */
    val typeOf: (name: String, reported: String) -> String?,
    /** The flags of the intent, for a file that stays the person's own; null: only its copy is the app's. */
    val grants: Int? = null,
) {
    companion object {
        /** A file another app opens with this one. null for any other intent, a link included. */
        fun opened(intent: Intent, types: List<Pair<String, List<String>>>): IncomingShare? {
            val uri = intent.data?.takeIf { intent.action == Intent.ACTION_VIEW && it.scheme == "content" } ?: return null
            return IncomingShare(
                kind = "open",
                title = null,
                text = null,
                url = null,
                uris = listOf(uri),
                type = intent.type,
                skipped = emptyList(),
                maxFiles = 1,
                typeOf = { name, reported -> SharedText.openedType(types, name, reported) },
                grants = intent.flags,
            )
        }

        /** null for any other intent. The launcher activity is exported, so every app can send one, past the manifest's filters. */
        fun of(intent: Intent, rules: ShareRules, targetOf: (Intent) -> PickedTarget?): IncomingShare? {
            val several = intent.action == Intent.ACTION_SEND_MULTIPLE
            if (intent.action != Intent.ACTION_SEND && !several) return null
            val shared = if (several) intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT)?.joinToString("\n") else null
            val whole = (shared ?: intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()).orEmpty()
            val uris = streams(intent, several)
            val title = listOf(Intent.EXTRA_SUBJECT, Intent.EXTRA_TITLE)
                .firstNotNullOfOrNull { intent.getCharSequenceExtra(it)?.toString()?.trim()?.ifEmpty { null } }
            val (words, link) = if (rules.links) SharedText.split(whole) else whole.trim().ifEmpty { null } to null
            // Words beside a link or a file are its caption; alone they are a text, which the app may not take.
            val refused = words != null && link == null && uris.isEmpty() && !rules.text
            if (words == null && link == null && uris.isEmpty()) return null
            return IncomingShare(
                kind = "share",
                title = title,
                text = if (refused) null else words,
                url = link,
                uris = uris,
                type = intent.type,
                skipped = if (refused) listOf(Skipped("text", "type")) else emptyList(),
                maxFiles = rules.maxFiles,
                target = targetOf(intent),
                typeOf = { _, reported -> reported.takeIf { SharedText.takesType(rules.files, it) } },
            )
        }

        private fun streams(intent: Intent, several: Boolean): List<Uri> {
            val named = if (several) AkanNativeCompat.parcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            else listOfNotNull(AkanNativeCompat.parcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            if (named.isNotEmpty()) return named
            val clip = intent.clipData ?: return emptyList()
            return (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
        }
    }
}
