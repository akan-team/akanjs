package com.akanjs.plugins.incoming

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Log
import com.akanjs.runtime.AkanNativeCompat
import org.json.JSONObject

/** native.incoming.share, as the build put it into the manifest's meta-data. */
internal class ShareRules(json: JSONObject) {
    val text = json.optBoolean("text")
    val links = json.optBoolean("links")
    val files: List<String> = json.optJSONArray("files")?.let { list -> (0 until list.length()).map { list.optString(it) } } ?: emptyList()
    val maxFiles = json.optInt("maxFiles", 1)

    companion object {
        @Suppress("DEPRECATION") // getApplicationInfo(String, ApplicationInfoFlags) is API 33+
        fun of(context: Context): ShareRules? = try {
            context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
                ?.getString("com.akanjs.incoming.share")?.let { ShareRules(JSONObject(it)) }
        } catch (e: Exception) {
            Log.e("AkanNative", "incoming: the share settings are unreadable", e)
            null
        }
    }
}

internal class Skipped(val name: String, val reason: String)

/** What a SEND intent carries, before its files are copied. */
internal class IncomingShare(
    val title: String?,
    val text: String?,
    val url: String?,
    val uris: List<Uri>,
    val type: String?,
    val skipped: List<Skipped>,
) {
    companion object {
        /** null for any other intent. The launcher activity is exported, so every app can send one, past the manifest's filters. */
        fun of(intent: Intent, rules: ShareRules): IncomingShare? {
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
                title = title,
                text = if (refused) null else words,
                url = link,
                uris = uris,
                type = intent.type,
                skipped = if (refused) listOf(Skipped("text", "type")) else emptyList(),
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
