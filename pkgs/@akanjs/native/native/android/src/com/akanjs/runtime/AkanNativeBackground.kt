package com.akanjs.runtime

import org.json.JSONObject

/** One thing that happened, for the handler of its kind in the app's background.ts, which may take [limitMs]. */
class AkanNativeBackgroundWork(val kind: String, val data: JSONObject, val name: String? = null, val limitMs: Long = 25_000)

enum class AkanNativeBackgroundOutcome(val json: String) { NEW("new"), NONE("none"), FAILED("failed") }

/**
 * What happens while nobody looks at the app goes to its background page, if it has one (background plugin). The shell
 * knows the plugin only through this: an app without it carries no code for such a page.
 */
interface AkanNativeBackgroundPage {
    /** Whether the web bundle that would run has a handler for [kind]. */
    fun handles(kind: String): Boolean

    /** Its `schedule` handlers: by name, `every` in minutes and `charging`. */
    fun schedule(): JSONObject

    /**
     * Runs it once the work before it is done. The caller keeps the process awake until [done], which is called in any
     * case. Main thread.
     */
    fun run(work: AkanNativeBackgroundWork, done: (AkanNativeBackgroundOutcome) -> Unit)

    /** [run] in a job of its own, for a caller the system leaves no time; what fails is kept. [network]: only with one. */
    fun post(work: AkanNativeBackgroundWork, network: Boolean)

    /** The system wants back the time it gave for [work], running or waiting: it fails, and nothing else with it. */
    fun giveUp(work: AkanNativeBackgroundWork)

    /** What no handler could take, the last twenty of a kind, for the next page that listens. */
    fun takeKept(kind: String): List<JSONObject>
}

object AkanNativeBackground {
    /** Set at the process's start by the background plugin. */
    @Volatile
    var page: AkanNativeBackgroundPage? = null

    fun pageFor(kind: String): AkanNativeBackgroundPage? = page?.takeIf { it.handles(kind) }
}
