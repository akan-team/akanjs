package com.akanjs.plugins.localnetwork

import android.content.pm.PackageManager
import android.net.nsd.NsdManager
import android.os.Build
import android.os.ext.SdkExtensions
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply

/**
 * Android 17 keeps an app that targets it off the local network until the user allows it:
 * https://developer.android.com/privacy-and-security/local-network-permission
 * An app with an older target holds the permission implicitly and must neither declare it nor ask.
 */
class LocalNetworkPlugin(private val context: AkanNativePluginContext) : LocalNetworkPluginSpec {
    private val activity = context.activity
    private val events = LocalNetworkEvents(context)
    private val manager: NsdManager? = activity.getSystemService(NsdManager::class.java)
    private val discoveries = HashMap<String, ServiceDiscovery>()
    private val lookups = lazy { lookupQueue(activity) }
    private val asks = Build.VERSION.SDK_INT >= ASKED_FROM && activity.applicationInfo.targetSdkVersion >= ASKED_FROM
    private val types: List<String> by lazy {
        activity.packageManager.getApplicationInfo(activity.packageName, PackageManager.GET_META_DATA)
            .metaData?.getString(SERVICES_META)?.split(',').orEmpty()
    }

    override fun checkPermission(reply: AkanNativeReply<LocalNetworkCheckPermissionResult>) =
        reply.resolve(LocalNetworkCheckPermissionResult(access = access()))

    override fun requestPermission(reply: AkanNativeReply<LocalNetworkRequestPermissionResult>) {
        val current = access()
        val answer = { reply.resolve(LocalNetworkRequestPermissionResult(access = access())) }
        when {
            current == LocalNetworkPermissionState.GRANTED -> answer()
            !declared() -> reply.reject(AkanNativeErrorCode.NOT_ALLOWED, NO_ACCESS)
            current == LocalNetworkPermissionState.DENIED -> answer()
            else -> context.requestPermissions(arrayOf(PERMISSION)) { answer() }
        }
    }

    override fun pickService(args: LocalNetworkPickServiceArgs, reply: AkanNativeReply<LocalNetworkLocalService?>) {
        if (args.type !in types) return reply.reject(AkanNativeErrorCode.NOT_ALLOWED, unnamed(args.type))
        val nsd = manager
        if (nsd == null || tiramisuExtension() < PICKER_FROM)
            return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "this Android has no picker for local services")
        Api35.ServicePicker(nsd, activity.mainExecutor, args.type, reply).open()
    }

    override fun startDiscovery(args: LocalNetworkStartDiscoveryArgs, reply: AkanNativeVoidReply) {
        if (args.type !in types) return reply.reject(AkanNativeErrorCode.NOT_ALLOWED, unnamed(args.type))
        if (manager == null) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "this device finds no local services")
        if (access() == LocalNetworkPermissionState.GRANTED) return start(args, reply)
        if (!declared()) return reply.reject(AkanNativeErrorCode.NOT_ALLOWED, NO_ACCESS)
        context.requestPermissions(arrayOf(PERMISSION)) {
            if (access() == LocalNetworkPermissionState.GRANTED) start(args, reply)
            else reply.reject(AkanNativeErrorCode.PERMISSION_DENIED, "local network access was denied")
        }
    }

    private fun start(args: LocalNetworkStartDiscoveryArgs, reply: AkanNativeVoidReply) {
        val id = args.id
        if (id in discoveries) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "id is in use")
        val nsd = manager ?: return
        discoveries[id] = ServiceDiscovery(
            activity, nsd, args.type, locks = tiramisuExtension() < SYSTEM_LOCKS_FROM, queue = lookups,
            onServices = { events.services(LocalNetworkServicesEvent(id = id, services = it)) },
            onError = { events.discoveryError(LocalNetworkDiscoveryErrorEvent(id = id, code = LocalNetworkErrorCode.INTERNAL, message = it)) },
        )
        reply.call.document?.own { stop(id) }
        reply.resolve()
    }

    override fun stopDiscovery(args: LocalNetworkStopDiscoveryArgs, reply: AkanNativeVoidReply) {
        stop(args.id)
        reply.resolve()
    }

    override fun destroy() = discoveries.keys.toList().forEach(::stop)

    private fun stop(id: String) {
        discoveries.remove(id)?.close()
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

    /** NsdManager changes with Google Play's system updates, which this number counts. */
    private fun tiramisuExtension() = if (Build.VERSION.SDK_INT >= 33) Api30.extension(Build.VERSION_CODES.TIRAMISU) else 0

    private object Api30 {
        fun extension(of: Int) = SdkExtensions.getExtensionVersion(of)
    }

    private fun unnamed(type: String) = "the app's config does not name $type (localNetwork.services)"

    private companion object {
        const val ASKED_FROM = 37
        const val PICKER_FROM = 22
        /** From this extension on the system hears multicast for an app in the foreground; before it the app takes a lock. */
        const val SYSTEM_LOCKS_FROM = 7
        /** Manifest.permission.ACCESS_LOCAL_NETWORK (API 37), by its value: the app compiles against API 36. */
        const val PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"
        /** LOCAL_SERVICES_META of the build (lib/local-network.ts). */
        const val SERVICES_META = "com.akanjs.local.services"
        const val NO_ACCESS = "the app's config does not ask for the local network (localNetwork.access)"
    }
}
