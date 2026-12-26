package com.akanjs.plugins.nfc

internal data class TagFailure(val code: Code, val message: String, val reason: String? = null) {
    enum class Code(val json: String) {
        CANCELLED("CANCELLED"),
        FAILED("INTERNAL"),
        NOT_FOUND("NOT_FOUND"),
        TIMEOUT("TIMEOUT"),
    }

    companion object {
        val CLOSED = TagFailure(Code.CANCELLED, "closed before the tag was done")
        val LATE = TagFailure(Code.TIMEOUT, "no tag was done within 60 seconds")
        val OFF = TagFailure(Code.NOT_FOUND, "NFC is switched off", "off")
        val NOT_NDEF = TagFailure(Code.NOT_FOUND, "the tag takes no NDEF data", "notNdef")
        val READ_ONLY = TagFailure(Code.NOT_FOUND, "the tag is read-only", "readOnly")

        fun tooSmall(capacity: Int, needed: Int) =
            TagFailure(Code.NOT_FOUND, "the tag holds $capacity bytes, and the records need $needed", "tooSmall")
    }
}

/** BLANK: no NDEF on it yet, and it can be formatted. */
internal enum class TagForm(val json: String) {
    NONE("none"),
    BLANK("blank"),
    READ_ONLY("readOnly"),
    WRITABLE("writable"),
}

/** What a task asks of the reader. Each request ends with the call to the task named beside it, or with `lost` or `refused`. */
internal interface TagDriver {
    /** `found`, for a tag that comes from now on. */
    fun again()

    /** `opened`. */
    fun open()

    /** `moved`, once the records are read. */
    fun read()

    /** `moved`, once the records are written. */
    fun write()

    /** Ends the reader and answers the page, once. */
    fun done(failure: TagFailure?)
}

/**
 * One readTag or writeTag, without a reader: the same steps as ios/TagTask.swift and test/tagTask.ts.
 * test/vectors/task.json runs over all three (scripts/nfc-vectors.ts). [needed]: the bytes to write, null to read.
 */
internal class TagTask(private val driver: TagDriver, private val needed: Int?) {
    private enum class Phase { LOOKING, OPENING, MOVING, OVER }

    private var phase = Phase.LOOKING
    private var form = TagForm.NONE
    private var isNextThere = false
    private var refusals = 0
    private var isTorn = false

    fun found(count: Int) {
        if (phase != Phase.LOOKING) isNextThere = count == 1
        else if (count == 1) openFirst()
        else driver.again()
    }

    fun opened(form: TagForm, capacity: Int) {
        if (phase != Phase.OPENING) return
        this.form = form
        when {
            form == TagForm.NONE -> ended(TagFailure.NOT_NDEF)
            needed == null && form == TagForm.BLANK -> ended(null)
            needed == null -> {
                phase = Phase.MOVING
                driver.read()
            }
            form == TagForm.READ_ONLY -> ended(TagFailure.READ_ONLY)
            form == TagForm.WRITABLE && capacity < needed -> ended(TagFailure.tooSmall(capacity, needed))
            else -> {
                phase = Phase.MOVING
                isTorn = true
                driver.write()
            }
        }
    }

    fun moved() {
        if (phase == Phase.MOVING) ended(null)
    }

    /** The tag went away too early: the person holds it to the phone once more. */
    fun lost() {
        if (phase != Phase.OPENING && phase != Phase.MOVING) return
        if (isNextThere) return openFirst()
        phase = Phase.LOOKING
        driver.again()
    }

    /** The tag is still there and did not do it: a password, a card with keys of its own, damaged data. Tried three times. */
    fun refused() {
        if (phase != Phase.OPENING && phase != Phase.MOVING) return
        refusals++
        if (refusals < TRIES) return open()
        val isLocked = phase == Phase.MOVING && needed != null && form == TagForm.WRITABLE
        ended(if (isLocked) TagFailure.READ_ONLY else TagFailure.NOT_NDEF)
    }

    fun ended(failure: TagFailure?) {
        if (phase == Phase.OVER) return
        phase = Phase.OVER
        val isUnfinished = failure != null && failure.reason == null && isTorn
        driver.done(if (isUnfinished) failure.copy(reason = "unfinished") else failure)
    }

    private fun openFirst() {
        refusals = 0
        open()
    }

    private fun open() {
        phase = Phase.OPENING
        isNextThere = false
        driver.open()
    }

    private companion object {
        const val TRIES = 3
    }
}
