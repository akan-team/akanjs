package com.akanjs.runtime

/** endRules.ts EndKind. */
enum class AkanNativeEndKind(val wire: String) {
    CRASH("crash"), HANG("hang"), MEMORY("memory"), START("start"), PAGE("page"), UNCLEAN("unclean");

    companion object {
        fun of(wire: String?): AkanNativeEndKind? = entries.firstOrNull { it.wire == wire }
    }
}

/** endRules.ts KeptEnd: a run that ended badly, what it ran, and whether a page has sent it. */
data class AkanNativeEnd(
    val kind: AkanNativeEndKind,
    val name: String,
    val stack: String,
    val version: String,
    val build: String,
    val bundle: String?,
    val at: Long,
    val count: Int = 1,
    val sentAt: Long? = null,
)

/** The twin of packages/core/src/endRules.ts; packages/core/vectors/ends.json runs against both (AkanNativeVectors). */
object AkanNativeEndRules {
    const val KEPT = 5
    const val KEPT_FOR_MS = 14 * 86_400_000L
    const val REPEAT_MS = 86_400_000L
    const val STACK_LIMIT = 3_500

    /** endRules.ts endStack: the lines that fit whole. */
    fun stack(stack: String): String {
        if (stack.length <= STACK_LIMIT) return stack
        val cut = stack.lastIndexOf('\n', STACK_LIMIT)
        return stack.substring(0, if (cut < 0) STACK_LIMIT else cut)
    }

    /** endRules.ts noteEnd: the same end again is one entry that counts. */
    fun note(ends: List<AkanNativeEnd>, end: AkanNativeEnd): List<AkanNativeEnd> {
        val noted = end.copy(stack = stack(end.stack), count = 1, sentAt = null)
        val known = ends.firstOrNull { it.copy(at = noted.at, count = 1, sentAt = null) == noted }
        val next = known?.copy(at = maxOf(known.at, noted.at), count = known.count + 1) ?: noted
        return (ends.filter { it !== known } + next).sortedBy { it.at }.takeLast(KEPT)
    }

    /** endRules.ts endsToSend. */
    fun toSend(ends: List<AkanNativeEnd>, now: Long): List<AkanNativeEnd> = ends.filter {
        it.count > 0 && now - it.at < KEPT_FOR_MS && (it.sentAt == null || it.sentAt > now || now - it.sentAt >= REPEAT_MS)
    }

    /** endRules.ts endsSent. */
    fun sent(ends: List<AkanNativeEnd>, at: List<Long>, now: Long): List<AkanNativeEnd> =
        ends.map { if (it.at in at) it.copy(count = 0, sentAt = now) else it }
}

/** What of a crash, a hang or a native crash is kept: classes, functions and lines, never a message. */
object AkanNativeEndTraces {
    private const val FRAMES = 30
    private const val CAUSES = 3
    private const val CAUSE_FRAMES = 10

    fun exception(error: Throwable): String {
        val lines = error.stackTrace.take(FRAMES).mapTo(ArrayList()) { "at $it" }
        var cause = error.cause
        repeat(CAUSES) {
            val inner = cause ?: return@repeat
            lines.add("Caused by: ${inner.javaClass.name}")
            inner.stackTrace.take(CAUSE_FRAMES).mapTo(lines) { "at $it" }
            cause = inner.cause.takeIf { it !== inner }
        }
        return lines.joinToString("\n")
    }

    /** The main thread's frames of the traces the system took as the app stopped answering ("DALVIK THREADS"). */
    fun anr(trace: String): String = trace.lineSequence()
        .dropWhile { !it.startsWith("\"main\" ") }.drop(1)
        .takeWhile { it.isNotBlank() }
        .map { it.trim() }.filter { it.startsWith("at ") || it.startsWith("native: #") }
        .take(FRAMES).joinToString("\n")

    /**
     * The signal and the crashed thread's frames of a tombstone, whose schema is AOSP's system/core/debuggerd/proto/tombstone.proto:
     * tid 6, signal_info 10 (name 2), threads 16 (a map: key 1, value 2), current_backtrace 4 of a thread, and of a frame rel_pc 1,
     * function_name 4, function_offset 5, file_name 6 and build_id 8. Null for bytes that hold no signal.
     */
    fun tombstone(bytes: ByteArray): Pair<String, String>? {
        var tid = 0L
        var signal: String? = null
        val threads = HashMap<Long, Fields>()
        for ((field, value) in Fields(bytes)) when (field) {
            6 -> tid = value.number
            10 -> signal = value.fields().text(2)
            16 -> value.fields().let { entry -> entry.firstOrNull { it.first == 2 }?.let { threads[entry.number(1)] = it.second.fields() } }
        }
        val frames = threads[tid]?.filter { it.first == 4 }?.map { it.second.fields() } ?: emptyList()
        return (signal ?: return null) to frames.take(FRAMES).joinToString("\n") { frame ->
            val file = frame.text(6).orEmpty().substringAfterLast('/')
            val function = frame.text(4)?.takeIf { it.isNotEmpty() }?.let { " ($it+${frame.number(5)})" }.orEmpty()
            val build = frame.text(8)?.takeIf { it.isNotEmpty() }?.let { " (BuildId: $it)" }.orEmpty()
            // "<anonymous:7b3c2d1000>", "<unknown>" or "memfd:jit-cache (deleted)", what Android compiled during the run: at
            // another address in every run.
            if (file.startsWith("<") || file.startsWith("memfd:jit-")) "at ?$function"
            else "at $file 0x${frame.number(1).toString(16)}$function$build"
        }
    }

    private class Value(val number: Long, private val bytes: ByteArray, private val from: Int, private val to: Int) {
        fun fields() = Fields(bytes, from, to)
        fun text() = String(bytes, from, to - from, Charsets.UTF_8)
    }

    /** A protobuf message's fields in order. A message cut off in the middle gives the ones before the cut. */
    private class Fields(private val bytes: ByteArray, private val from: Int = 0, private val to: Int = bytes.size) : Iterable<Pair<Int, Value>> {
        fun number(field: Int): Long = lastOrNull { it.first == field }?.second?.number ?: 0
        fun text(field: Int): String? = lastOrNull { it.first == field }?.second?.text()

        override fun iterator(): Iterator<Pair<Int, Value>> = iterator {
            var at = from
            fun varint(): Long? {
                var value = 0L
                for (shift in 0..63 step 7) {
                    if (at >= to) return null
                    val byte = bytes[at++].toInt()
                    value = value or ((byte and 0x7f).toLong() shl shift)
                    if (byte and 0x80 == 0) return value
                }
                return null
            }
            while (at < to) {
                val tag = varint() ?: return@iterator
                val number = if (tag.toInt() and 7 == 0) varint() ?: return@iterator else 0
                val size = when (tag.toInt() and 7) {
                    0 -> 0
                    1 -> 8
                    2 -> varint() ?: return@iterator
                    5 -> 4
                    else -> return@iterator
                }
                if (size < 0 || size > to - at) return@iterator
                yield((tag ushr 3).toInt() to Value(number, bytes, at, at + size.toInt()))
                at += size.toInt()
            }
        }
    }
}
