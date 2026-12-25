package com.akanjs.plugins.incoming

/** src/sharedText.ts in Kotlin: test/vectors/shared-text.json holds the cases of both. */
object SharedText {
    private val SPACE = Regex("[\\s\\p{Z}]+")
    private val LINK = Regex("^https?://[^/?#]+.*$", RegexOption.IGNORE_CASE)
    private val STARTS_A_LINK = Regex("^https?://", RegexOption.IGNORE_CASE)
    private const val ENDS_A_SENTENCE = ".,;:!\"'>"

    /** The words and the link of a shared text; either is null when there is none. */
    fun split(shared: String): Pair<String?, String?> {
        val text = shared.trim()
        if (text.isEmpty()) return null to null
        val words = text.split(SPACE)
        val last = words.last()
        val links = words.count { STARTS_A_LINK.containsMatchIn(it) }
        if (links != 1 || !LINK.matches(last) || last.last() in ENDS_A_SENTENCE) return text to null
        return text.dropLast(last.length).trimEnd().ifEmpty { null } to last
    }

    /** openedType of packages/core/src/fileTypes.ts: the type the app takes an opened file as, null when it takes none like it. */
    fun openedType(types: List<Pair<String, List<String>>>, name: String, reported: String): String? {
        val mime = reported.substringBefore(';').trim().lowercase()
        val ending = if (name.lastIndexOf('.') > 0) name.substringAfterLast('.').lowercase() else ""
        val named = if (ending.isEmpty()) null else types.firstOrNull { ending in it.second }?.first
        if (named == null) return if (takesType(types.map { it.first }, mime)) mime else null
        if (!named.endsWith("/*")) return named
        return if (takesType(listOf(named), mime)) mime else "application/octet-stream"
    }

    fun takesType(accepts: List<String>, mime: String): Boolean {
        val type = mime.substringBefore(';').trim().lowercase()
        return accepts.any { accept ->
            val wanted = accept.lowercase()
            when {
                wanted == "*/*" -> true
                wanted.endsWith("/*") -> type.startsWith(wanted.dropLast(1))
                else -> type == wanted
            }
        }
    }
}
