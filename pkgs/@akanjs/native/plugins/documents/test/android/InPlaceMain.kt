// Saves that do not end, without a phone (scripts/native-vectors.ts kotlin).
import com.akanjs.plugins.documents.InPlace
import java.io.File
import java.io.IOException
import kotlin.system.exitProcess

var passed = 0
var failed = 0

fun <T> check(what: String, got: T, expected: T) {
    if (got == expected) passed++ else println("FAIL $what: $got, not $expected").also { failed++ }
}

class Phone(var text: String?) : InPlace.Target {
    /** Writes before one succeeds: each leaves the first half behind. */
    var failures = 0
    override val address = "content://example/plan.board"
    override fun open() = (text ?: throw IOException("gone")).byteInputStream()
    override fun write(content: File) {
        val whole = content.readText()
        if (failures-- > 0) {
            text = whole.take(whole.length / 2)
            throw IOException("no space left")
        }
        text = whole
    }
}

/** The app's folder and the file as an app that was ended behind [step] leaves them. */
fun ended(folder: File, now: String?, old: String, next: String?, failure: String? = null): Phone {
    val waiting = File(folder, "one").apply { mkdirs() }
    File(waiting, "address").writeText("content://example/plan.board")
    File(waiting, "old").writeText(old)
    if (next != null) File(waiting, "next").writeText(next)
    if (failure != null) File(waiting, "failed").writeText(failure)
    return Phone(now)
}

fun main() {
    val root = File(System.getProperty("java.io.tmpdir"), "akan-native-in-place-${ProcessHandle.current().pid()}")
    var folders = 0
    fun folder() = File(root, "${folders++}").apply { mkdirs() }
    fun settled(phone: Phone, folder: File, now: Long = System.currentTimeMillis()): Pair<String?, Int> {
        val inPlace = InPlace(folder)
        for ((_, waiting) in inPlace.left()) runCatching { inPlace.settle(waiting, phone, now) }
        return phone.text to folder.list().orEmpty().size
    }
    try {
        folder().let { folder ->
            val phone = Phone("the old plan")
            InPlace(folder).write(phone, "the new plan".toByteArray()) { true }
            check("a save", phone.text to folder.list().orEmpty().size, "the new plan" to 0)
        }
        folder().let { folder ->
            val phone = Phone("their plan")
            val saved = InPlace(folder).write(phone, "the new plan".toByteArray()) { it.readText() == "the old plan" }
            check("another app's change", Triple(saved, phone.text, folder.list().orEmpty().size), Triple(false, "their plan", 0))
        }
        folder().let { folder ->
            val phone = Phone("the old plan").apply { failures = 1 }
            val told = runCatching { InPlace(folder).write(phone, "the new plan".toByteArray()) { true } }.exceptionOrNull()?.message
            check("a full disk", Triple(told, phone.text, folder.list().orEmpty().size), Triple("no space left", "the old plan", 0))
        }
        folder().let { folder ->
            val phone = Phone("the old plan").apply { failures = 2 }
            runCatching { InPlace(folder).write(phone, "the new plan".toByteArray()) { true } }
            check("a disk still full", phone.text, "the ol")
            check("the start after it", settled(phone, folder), "the old plan" to 0)
        }
        for ((what, now, expected) in listOf(
            Triple("half of the new content", "the ne", "the new plan"),
            Triple("nothing yet", "", "the new plan"),
            Triple("not begun", "the old plan", "the old plan"),
            Triple("through", "the new plan", "the new plan"),
            Triple("another app's since", "their plan", "their plan"),
        )) folder().let { check("a killed save, $what", settled(ended(it, now, "the old plan", "the new plan"), it), expected to 0) }
        folder().let { check("a failed save, half put back", settled(ended(it, "the ol", "the old plan", null, "the new plan"), it), "the old plan" to 0) }
        folder().let { check("a save killed before it began", settled(ended(it, "the old plan", "the o", null), it), "the old plan" to 0) }
        folder().let { check("a file out of reach", settled(ended(it, null, "the old plan", "the new plan"), it), null to 1) }
        folder().let { check("… for seven days", settled(ended(it, null, "the old plan", "the new plan"), it, System.currentTimeMillis() + 8L * 24 * 60 * 60 * 1000), null to 0) }
    } finally {
        root.deleteRecursively()
    }
    println("kotlin documents: $passed/${passed + failed}")
    exitProcess(if (failed == 0) 0 else 1)
}
