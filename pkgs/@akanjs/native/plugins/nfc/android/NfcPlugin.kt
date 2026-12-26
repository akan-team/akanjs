package com.akanjs.plugins.nfc

import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.os.Build
import android.util.Base64
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply

/** NfcAdapter's reader mode. android.permission.NFC is granted at install, and the system draws no sheet. */
class NfcPlugin(private val context: AkanNativePluginContext) : NfcPluginSpec {
    private val adapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(context.activity)
    private var current: TagSession? = null
    private var last: Tag? = null

    override fun getState(reply: AkanNativeReply<NfcGetStateResult>) {
        val state = when {
            adapter == null -> NfcState.UNSUPPORTED
            isOn(adapter) -> NfcState.ON
            else -> NfcState.OFF
        }
        reply.resolve(NfcGetStateResult(state = state))
    }

    override fun readTag(args: NfcReadTagArgs, reply: AkanNativeReply<NfcReadTagResult>) =
        start(args.message, null, reply) { records -> reply.resolve(NfcReadTagResult(records = records.map(::raw))) }

    override fun writeTag(args: NfcWriteTagArgs, reply: AkanNativeVoidReply) {
        val message = try {
            NdefMessage(args.records.map { NdefRecord(it.format.toInt().toShort(), bytes(it.type), null, bytes(it.payload)) }.toTypedArray())
        } catch (e: IllegalArgumentException) {
            return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "no NDEF records: ${e.message}")
        }
        start(args.message, message, reply) { reply.resolve() }
    }

    override fun destroy() {
        current?.close()
    }

    private fun start(message: String?, writing: NdefMessage?, reply: AkanNativeReply<*>, resolve: (List<NdefRecord>) -> Unit) {
        val adapter = adapter ?: return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "this device has no NFC")
        if (current != null) return reply.reject(AkanNativeErrorCode.CANCELLED, "another tag is being read or written")
        val session = TagSession(context.activity, adapter, writing) { failure, records, tag ->
            current = null
            last = tag
            if (failure == null) resolve(records)
            else reply.reject(failure.code.json, failure.message, failure.reason?.let { mapOf("reason" to it) })
        }
        current = session
        reply.onCancel { session.close() }
        if (isOn(adapter)) session.start(message, last) else session.fail(TagFailure.OFF)
    }

    private fun isOn(adapter: NfcAdapter) = adapter.isEnabled && (Build.VERSION.SDK_INT < 35 || Api35.canRead(adapter))

    private fun bytes(base64: String) = Base64.decode(base64, Base64.DEFAULT)

    private fun raw(record: NdefRecord) = NfcRawRecord(
        format = record.tnf.toDouble(),
        type = Base64.encodeToString(record.type, Base64.NO_WRAP),
        payload = Base64.encodeToString(record.payload, Base64.NO_WRAP),
    )

    private object Api35 {
        fun canRead(adapter: NfcAdapter) = !adapter.isReaderOptionSupported || adapter.isReaderOptionEnabled
    }
}
