package com.akanjs.plugins.push

/** A pressed button, as the intent that opened the app tells of it: believed only from a notification this app drew. */
internal class PushPress private constructor(val button: String, val text: String?, val slot: String?) {
    companion object {
        /** [mark]: this installation's own (PushButtonSets.mark), [shown]: what the intent brought. */
        fun of(mark: String, shown: String?, button: String?, text: String?, slot: String?): PushPress? =
            if (shown == mark && button != null) PushPress(button, text, slot) else null
    }
}
