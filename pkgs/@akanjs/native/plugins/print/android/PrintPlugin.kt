package com.akanjs.plugins.print

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.pdf.PdfRenderer
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import com.akanjs.runtime.AkanNativeBase64
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeVoidReply
import java.io.File
import java.io.IOException

/**
 * Android's print dialog over the WebView's own document. The page has left only the element on paper and waited for its
 * pictures (src/job.ts). The dialog asks for the pages again after every change of paper, so the page stays so until
 * onFinish, the last call Android makes, printed or not.
 * - printers, send, sendFile, sendRaw, toPdf: refused in the manifest. The dialog always asks, and the callbacks an app
 *   would need to write the WebView's pages itself have hidden constructors.
 * Arguments arrive decoded and checked by the generated PrintPluginSpec (PL-10).
 */
class PrintPlugin(private val context: AkanNativePluginContext) : PrintPluginSpec {
    private val folder = File(context.activity.cacheDir, "akan-native-print")

    init {
        // A PDF of a session that ended with the dialog open.
        folder.deleteRecursively()
    }

    override fun open(args: PrintOpenJob, reply: AkanNativeVoidReply) {
        val name = sequenceOf(args.title, context.webView.title).firstOrNull { !it.isNullOrBlank() } ?: context.activity.packageName
        show(name, Document(context.webView.createPrintDocumentAdapter(name)) { reply.resolve() }, reply)
    }

    override fun openFile(args: PrintOpenFileJob, reply: AkanNativeVoidReply) {
        val bytes = AkanNativeBase64.decode(args.data) ?: return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "data is not valid base64")
        folder.mkdirs()
        val file = File.createTempFile("job", ".pdf", folder)
        val pages = try {
            file.writeBytes(bytes)
            ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { fd -> PdfRenderer(fd).use { it.pageCount } }
        } catch (_: SecurityException) {
            file.delete()
            return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "this PDF asks for a password")
        } catch (e: IOException) {
            file.delete()
            return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "Android cannot read this PDF: ${e.message}")
        }
        val name = args.title?.takeIf { it.isNotBlank() } ?: context.activity.packageName
        val document = Document(Pdf(file, name, pages)) {
            file.delete()
            reply.resolve()
        }
        if (!show(name, document, reply)) file.delete()
    }

    /** false: this device does not print, and the call was answered. */
    private fun show(name: String, document: Document, reply: AkanNativeVoidReply): Boolean {
        val activity = context.activity
        val manager = activity.getSystemService(PrintManager::class.java)
        if (manager == null || !activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PRINTING)) {
            reply.reject(AkanNativeErrorCode.UNSUPPORTED, "this device cannot print")
            return false
        }
        val job = manager.print(name, document, null)
        reply.onCancel {
            document.withdrawn = true
            job.cancel()
            // PrintJob.cancel leaves the dialog open. It lies on the app in the app's own task and lets it show through,
            // so the app may start itself, which ends what lies on it.
            activity.startActivity(Intent(activity, activity.javaClass).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        return true
    }

    private class Document(private val pages: PrintDocumentAdapter, private val finished: () -> Unit) : PrintDocumentAdapter() {
        /** The page has put itself back by now, and a dialog that is still open would print all of it. */
        var withdrawn = false

        override fun onStart() = pages.onStart()

        override fun onLayout(
            old: PrintAttributes?, new: PrintAttributes, signal: CancellationSignal, callback: LayoutResultCallback, extras: Bundle?,
        ) = if (withdrawn) callback.onLayoutFailed(null) else pages.onLayout(old, new, signal, callback, extras)

        override fun onWrite(
            ranges: Array<out PageRange>, target: ParcelFileDescriptor, signal: CancellationSignal, callback: WriteResultCallback,
        ) = if (withdrawn) callback.onWriteFailed(null) else pages.onWrite(ranges, target, signal, callback)

        override fun onFinish() {
            pages.onFinish()
            finished()
        }
    }

    /** The file as it is, whatever the paper: Android fits its pages to the one the person picks. */
    private class Pdf(private val file: File, private val name: String, private val pages: Int) : PrintDocumentAdapter() {
        override fun onLayout(
            old: PrintAttributes?, new: PrintAttributes, signal: CancellationSignal, callback: LayoutResultCallback, extras: Bundle?,
        ) {
            val info = PrintDocumentInfo.Builder(name).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(pages)
            callback.onLayoutFinished(info.build(), false)
        }

        override fun onWrite(
            ranges: Array<out PageRange>, target: ParcelFileDescriptor, signal: CancellationSignal, callback: WriteResultCallback,
        ) = try {
            ParcelFileDescriptor.AutoCloseOutputStream(target).use { out -> file.inputStream().use { it.copyTo(out) } }
            callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
        } catch (e: IOException) {
            callback.onWriteFailed(e.message)
        }
    }
}
