package com.akanjs.plugins.localnotifications

import android.app.Notification
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.util.Log
import java.io.File
import java.io.IOException

/** The pictures of notifications still to come, a file for each id. The page drew them small and sent each as a data: address. */
internal object LocalNotificationPictures {
    private const val FOLDER = "akan-native.localNotifications"

    // Not in the backup: the notifications themselves are in none that knows their alarms.
    private fun folder(context: Context) = File(context.noBackupFilesDir, FOLDER)

    private fun file(context: Context, id: Int) = File(folder(context), id.toString())

    /** Takes the place of the one this id had. */
    fun keep(context: Context, id: Int, address: String?) {
        drop(context, id)
        val bytes = address?.substringAfter(',', "")?.let { runCatching { Base64.decode(it, Base64.DEFAULT) }.getOrNull() } ?: return
        try {
            folder(context).mkdirs()
            file(context, id).writeBytes(bytes)
        } catch (e: IOException) {
            Log.w(LocalNotifications.TAG, "local-notifications: $id is shown without its picture", e)
        }
    }

    fun drop(context: Context, id: Int) {
        file(context, id).delete()
    }

    /** Those of notifications that wait no more: the app may have ended between showing one and dropping its picture. */
    fun dropAllBut(context: Context, ids: Set<Int>) {
        for (file in folder(context).listFiles().orEmpty()) if (file.name.toIntOrNull() !in ids) file.delete()
    }

    fun add(context: Context, builder: Notification.Builder, id: Int) {
        val picture = file(context, id).takeIf(File::exists)?.let { BitmapFactory.decodeFile(it.path) } ?: return
        builder.setLargeIcon(picture).setStyle(Notification.BigPictureStyle().bigPicture(picture).bigLargeIcon(null as Bitmap?))
    }
}
