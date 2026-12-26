package com.akanjs.plugins.transfers

import android.util.Log
import com.akanjs.runtime.AkanNativeScope
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** One transfer, kept as a file of its own until a page heard its end. */
class TransferRecord private constructor(
    private val folder: File,
    val id: String,
    val jobId: Int,
    val created: Long,
    val plan: TransferPlan,
    private val options: JSONObject,
    val scope: AkanNativeScope?,
) {
    constructor(folder: File, id: String, jobId: Int, plan: TransferPlan, options: JSONObject, scope: AkanNativeScope?) :
        this(folder, id, jobId, System.currentTimeMillis(), plan, options, scope)

    @Volatile var state = TransfersTransferState.WAITING
    @Volatile var bytes = 0L
    @Volatile var total: Long? = null
    /** Parts that arrived. */
    @Volatile var sent = 0
    /** The ETag or date of the file a download began with: a server that has another one by now sends it all again. */
    @Volatile var validator: String? = null
    @Volatile var end: TransfersTransferEnd? = null

    /** Nobody waits for its end, but the person has to hear that it was refused. */
    val lost get() = plan.forget && end?.result == TransfersTransferResult.FAILED

    /** The bytes of a download so far. */
    val part get() = File(folder, "$id.part")
    private val file get() = File(folder, "$id.json")
    private var forgotten = false

    /** How a job says it goes: a pause that came while it asked the server holds. */
    @Synchronized
    fun goes(next: TransfersTransferState) {
        if (state != TransfersTransferState.PAUSED) state = next
    }

    /** Nothing once it is forgotten: a page may have heard the end while the job was still about to save it. */
    @Synchronized
    fun save() {
        if (forgotten) return
        val json = JSONObject().put("id", id).put("jobId", jobId).put("created", created).put("kind", plan.kind.json).put("options", options).put("state", state.json).put("sent", sent)
        total?.let { json.put("total", it) }
        validator?.let { json.put("validator", it) }
        end?.let { json.put("end", it.toAkanNative()) }
        scope?.let { scope ->
            json.put("scope", JSONObject().put("deny", entries(scope.deny)).apply { scope.allow?.let { put("allow", entries(it)) } })
        }
        val next = File(folder, "$id.new")
        next.writeText(json.toString())
        next.renameTo(file)
    }

    @Synchronized
    fun forget() {
        forgotten = true
        part.delete()
        file.delete()
    }

    fun ended(result: TransfersTransferResult, status: Int? = null, error: String? = null, body: String? = null) =
        TransfersTransferEnd(id, plan.kind, plan.url, plan.file, result, status?.toDouble(), error, body)

    val listed get() = TransfersTransfer(id, plan.kind, plan.url, plan.file, if (lost) TransfersTransferState.FAILED else state, bytes.toDouble(), total?.toDouble())

    companion object {
        fun all(folder: File): List<TransferRecord> = folder.listFiles { file -> file.name.endsWith(".json") }.orEmpty().mapNotNull { file ->
            runCatching { read(folder, JSONObject(file.readText())) }.getOrElse {
                Log.w("akan-native", "transfers: ${file.name} cannot be read and is dropped", it)
                file.delete()
                File(folder, "${file.nameWithoutExtension}.part").delete()
                null
            }
        }

        private fun read(folder: File, json: JSONObject): TransferRecord {
            val options = json.getJSONObject("options")
            val plan = if (json.getString("kind") == TransfersTransferKind.UPLOAD.json) {
                TransferPlan(TransfersUploadOptions.fromAkanNative(options, "options"))
            } else {
                TransferPlan(TransfersDownloadOptions.fromAkanNative(options, "options"))
            }
            val scope = json.optJSONObject("scope")?.let { AkanNativeScope(it.optJSONArray("allow")?.let(::maps), maps(it.getJSONArray("deny"))) }
            return TransferRecord(folder, json.getString("id"), json.getInt("jobId"), json.getLong("created"), plan, options, scope).apply {
                state = if (json.getString("state") == TransfersTransferState.PAUSED.json) TransfersTransferState.PAUSED else TransfersTransferState.WAITING
                total = if (json.has("total")) json.getLong("total") else null
                validator = json.optString("validator").ifEmpty { null }
                sent = json.getInt("sent")
                bytes = if (plan.kind == TransfersTransferKind.DOWNLOAD) part.length() else sent * (plan.partSize ?: 0)
                end = json.optJSONObject("end")?.let { TransfersTransferEnd.fromAkanNative(it, "end") }
            }
        }

        private fun entries(list: List<Map<String, String>>) = JSONArray(list.map { JSONObject(it) })

        private fun maps(list: JSONArray) = List(list.length()) { i ->
            val entry = list.getJSONObject(i)
            entry.keys().asSequence().associateWith { entry.getString(it) }
        }
    }
}
