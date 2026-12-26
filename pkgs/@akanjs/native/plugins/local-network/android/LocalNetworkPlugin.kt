package com.akanjs.plugins.localnetwork

import android.content.pm.PackageManager
import android.os.Build
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply

/**
 * Android 17 keeps an app that targets it off the local network until the user allows it:
 * https://developer.android.com/privacy-and-security/local-network-permission
 * An app with an older target holds the permission implicitly and must neither declare it nor ask.
 */
class LocalNetworkPlugin(private val context: AkanNativePluginContext) : LocalNetworkPluginSpec {
    private val activity = context.activity
    private val asks = Build.VERSION.SDK_INT >= ASKED_FROM && activity.applicationInfo.targetSdkVersion >= ASKED_FROM

    override fun checkPermission(reply: AkanNativeReply<LocalNetworkCheckPermissionResult>) =
        reply.resolve(LocalNetworkCheckPermissionResult(access = access()))

    override fun requestPermission(reply: AkanNativeReply<LocalNetworkRequestPermissionResult>) {
        val current = access()
        val answer = { reply.resolve(LocalNetworkRequestPermissionResult(access = access())) }
        when {
            current == LocalNetworkPermissionState.GRANTED -> answer()
            !declared() -> reply.reject(AkanNativeErrorCode.NOT_ALLOWED, "the app's config does not ask for the local network (localNetwork.access)")
            current == LocalNetworkPermissionState.DENIED -> answer()
            else -> context.requestPermissions(arrayOf(PERMISSION)) { answer() }
        }
    }

    private fun access(): LocalNetworkPermissionState {
        if (!asks) return LocalNetworkPermissionState.GRANTED
        if (!declared()) return LocalNetworkPermissionState.DENIED
        val state = context.permissionState(PERMISSION)
        return LocalNetworkPermissionState.entries.first { it.json == state }
    }

    private fun declared(): Boolean {
        val info = activity.packageManager.getPackageInfo(activity.packageName, PackageManager.GET_PERMISSIONS)
        return info.requestedPermissions?.contains(PERMISSION) == true
    }

    private companion object {
        const val ASKED_FROM = 37
        /** Manifest.permission.ACCESS_LOCAL_NETWORK (API 37), by its value: the app compiles against API 36. */
        const val PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"
    }
}
