package com.akanjs.plugins.print

import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeVoidReply

/**
 * Android's print dialog over the WebView's own document. The page has left only the element on paper and waited for its
 * pictures (src/job.ts). The dialog asks for the pages again after every change of paper, so the page stays so until
 * onFinish, the last call Android makes, printed or not.
 * - printers, send, toPdf: refused in the manifest. The dialog always asks, and the callbacks an app would need to
 *   write the WebView's pages itself have hidden constructors.
 * Arguments arrive decoded and checked by the generated PrintPluginSpec (PL-10).
 */
class PrintPlugin(private val context: AkanNativePluginContext) : PrintPluginSpec {
    override fun open(args: PrintOpenJob, reply: AkanNativeVoidReply) {
        val activity = context.activity
        val manager = activity.getSystemService(PrintManager::class.java)
        if (manager == null || !activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PRINTING)) {
            return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "this device cannot print")
        }
        val name = sequenceOf(args.title, context.webView.title).firstOrNull { !it.isNullOrBlank() } ?: activity.packageName
        val document = Document(context.webView.createPrintDocumentAdapter(name)) { reply.resolve() }
        val job = manager.print(name, document, null)
        reply.onCancel {
            document.withdrawn = true
            job.cancel()
            // PrintJob.cancel leaves the dialog open. It lies on the app in the app's own task and lets it show through,
            // so the app may start itself, which ends what lies on it.
            activity.startActivity(Intent(activity, activity.javaClass).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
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
}
