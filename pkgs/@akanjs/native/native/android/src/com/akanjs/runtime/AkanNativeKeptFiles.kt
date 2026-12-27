package com.akanjs.runtime

import android.net.Uri
import java.io.File

/** A file of the person as the documents plugin keeps it (plugins/documents/src/common.ts, ReadDocument). */
class AkanNativeKeptFile(val id: String, val name: String, val writable: Boolean, val lasting: Boolean, val version: String)

/** The documents plugin, for the plugins that are handed a file of the person. Not on the main thread. */
interface AkanNativeFileKeeper {
    /** Who is signed in: ask before a copy that may take minutes, and hand it to [keep]. */
    val signedIn: String?

    /**
     * [grants]: the flags of the intent that brought [uri]. [copy]: what the page reads. [account]: who was signed in
     * then, null for nobody, and then it is for who is now or signs in next. null when it is not kept.
     */
    fun keep(uri: Uri, grants: Int, copy: File, mime: String, account: String?): AkanNativeKeptFile?

    /** The file with this [id] for who is signed in, as the page read it at [version]. */
    fun read(id: String, version: String): AkanNativeKeptFile?
}

/** An app without the documents plugin has no keeper, and keeps nothing. */
object AkanNativeKeptFiles {
    @Volatile var keeper: AkanNativeFileKeeper? = null
}
