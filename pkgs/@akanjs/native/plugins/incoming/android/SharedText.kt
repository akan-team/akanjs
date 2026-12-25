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
