package com.akanjs.plugins.nfc

import android.app.Activity
import android.app.AlertDialog
import android.nfc.FormatException
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.Ndef
import android.nfc.tech.NdefFormatable
import android.nfc.tech.TagTechnology
import android.os.Handler
import android.os.Looper
import java.io.IOException
import java.util.concurrent.Executors

/** One turn of the reader mode, with a dialog where the page gave a message. */
internal class TagSession(
    private val activity: Activity,
    private val adapter: NfcAdapter,
    private val writing: NdefMessage?,
    private val answer: (TagFailure?, List<NdefRecord>, Tag?) -> Unit,
) : TagDriver, NfcAdapter.ReaderCallback {
    private val task = TagTask(this, writing?.byteArrayLength)
    private val main = Handler(Looper.getMainLooper())
    private val radio = Executors.newSingleThreadExecutor()
    private val late = Runnable { task.ended(TagFailure.LATE) }
    private var sheet: AlertDialog? = null
    private var tag: Tag? = null
    private var ndef: Ndef? = null
    private var records = emptyList<NdefRecord>()
    private var outcome: TagFailure? = null
    private var isWriting = false
    var isClosing = false
        private set

    /** [last]: the tag of the session before, which the system still ignores while it lies at the phone. */
    fun start(message: String?, last: Tag?) {
        main.postDelayed(late, LIMIT_MS)
        try {
            if (message != null) sheet = sheet(message)
            if (last != null) adapter.ignore(last, 0, null, null)
            adapter.enableReaderMode(activity, this, KINDS, null)
        } catch (e: RuntimeException) {
            fail(TagFailure(TagFailure.Code.FAILED, e.toString()))
        }
    }

    private fun sheet(message: String) = AlertDialog.Builder(activity)
        .setMessage(message)
        .setNegativeButton(android.R.string.cancel, null)
        .setOnDismissListener { close() }
        .show()
        .apply { setCanceledOnTouchOutside(false) }

    fun close() = task.ended(TagFailure.CLOSED)

    fun fail(failure: TagFailure) = task.ended(failure)

    override fun onTagDiscovered(found: Tag) {
        main.post {
            if (!isClosing) {
                tag = found
                task.found(1)
            }
        }
    }

    /** The system tells of the next tag by itself. */
    override fun again() {}

    override fun open() {
        val found = tag ?: return task.lost()
        val known = Ndef.get(found)
        ndef = known
        when {
            known == null -> task.opened(if (NdefFormatable.get(found) == null) TagForm.NONE else TagForm.BLANK, 0)
            else -> task.opened(if (known.isWritable) TagForm.WRITABLE else TagForm.READ_ONLY, known.maxSize)
        }
    }

    /** What the system read when it found the tag, so a tag that is gone again by now is no loss. */
    override fun read() {
        records = ndef?.cachedNdefMessage?.records.orEmpty().toList()
        task.moved()
    }

    override fun write() {
        val message = writing ?: return
        val known = ndef
        val blank = if (known == null) tag?.let(NdefFormatable::get) else null
        val used: TagTechnology = known ?: blank ?: return task.lost()
        isWriting = true
        radio.execute {
            val end = try {
                used.connect()
                known?.writeNdefMessage(message) ?: blank?.format(message)
                task::moved
            } catch (_: IOException) { // for a tag that left and for one that refuses alike
                if (isThere(used)) task::refused else task::lost
            } catch (_: FormatException) {
                { fail(TagFailure.NOT_NDEF) }
            } catch (_: RuntimeException) { // SecurityException: the tag has left, and another one came
                task::lost
            }
            quietly { used.close() }
            main.post {
                isWriting = false
                if (isClosing) finish() else end()
            }
        }
    }

    override fun done(failure: TagFailure?) {
        outcome = failure
        isClosing = true
        main.removeCallbacks(late)
        sheet?.setOnDismissListener(null)
        sheet?.dismiss()
        if (!isWriting) finish() // a write under way ends first: cut off, it leaves a tag nobody can read
    }

    private fun finish() {
        radio.shutdown()
        try {
            // Without it the system looks anew, finds the tag at the phone and opens its address over the app.
            tag?.let { adapter.ignore(it, GONE_MS, null, null) }
            adapter.disableReaderMode(activity)
        } catch (_: RuntimeException) { // the activity is gone, and its reader mode with it
        }
        answer(outcome, records, tag)
    }

    private fun isThere(used: TagTechnology) = quietly { used.isConnected } == true

    private fun <T> quietly(step: () -> T): T? = try {
        step()
    } catch (_: IOException) {
        null
    } catch (_: RuntimeException) {
        null
    }

    private companion object {
        const val LIMIT_MS = 60_000L
        const val GONE_MS = 1000
        const val KINDS = NfcAdapter.FLAG_READER_NFC_A or NfcAdapter.FLAG_READER_NFC_B or
            NfcAdapter.FLAG_READER_NFC_F or NfcAdapter.FLAG_READER_NFC_V
    }
}
