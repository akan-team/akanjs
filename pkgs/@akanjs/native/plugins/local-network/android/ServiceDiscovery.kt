package com.akanjs.plugins.localnetwork

import android.app.Activity
import android.app.Application
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import java.net.Inet4Address
import java.net.InetAddress
import java.util.concurrent.Executor

/** One search for a service type while the app is visible, each service found kept with its host, port and addresses. */
internal class ServiceDiscovery(
    private val activity: Activity,
    private val nsd: NsdManager,
    private val type: String,
    private val locks: Boolean,
    private val onServices: (List<LocalNetworkLocalService>) -> Unit,
    private val onError: (String) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val services = sortedMapOf<String, LocalNetworkLocalService>()
    private var search: Search? = null
    private var telling = false
    private val lock: WifiManager.MulticastLock? by lazy {
        if (locks) activity.applicationContext.getSystemService(WifiManager::class.java)?.createMulticastLock("akan-local-network") else null
    }

    private val lifecycle = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) = start()
        override fun onActivityStopped(activity: Activity) = stop()
        override fun onActivityResumed(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    init {
        activity.registerActivityLifecycleCallbacks(lifecycle)
        start()
    }

    fun close() {
        activity.unregisterActivityLifecycleCallbacks(lifecycle)
        stop()
    }

    private fun start() {
        if (search != null) return
        lock?.acquire()
        search = Search().also { nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, it) }
    }

    private fun stop() {
        val running = search ?: return
        search = null
        running.end()
        services.clear()
        lock?.release()
    }

    /** Devices answer one packet after the other: the page gets one list for those of a tenth of a second. */
    private fun tell() {
        if (telling) return
        telling = true
        main.postDelayed({
            telling = false
            if (search != null) onServices(services.values.toList())
        }, 100)
    }

    /** NsdManager answers on a thread of its own; everything here runs on the main one, and nothing after `end`. */
    private inner class Search : NsdManager.DiscoveryListener {
        private val present = HashSet<String>()
        private val lookups: Lookups = if (Build.VERSION.SDK_INT >= 34) Api34.WatchingLookups(nsd, activity.mainExecutor, ::found) else QueuedLookups()

        fun end() {
            lookups.end()
            runCatching { nsd.stopServiceDiscovery(this) } // IllegalArgumentException when it had not started
        }

        private fun here(block: () -> Unit) {
            main.post { if (search === this) block() }
        }

        override fun onServiceFound(info: NsdServiceInfo) = here {
            if (present.add(info.serviceName)) lookups.add(info)
        }

        override fun onServiceLost(info: NsdServiceInfo) = here {
            present.remove(info.serviceName)
            lookups.remove(info.serviceName)
            if (services.remove(info.serviceName) != null) tell()
        }

        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) = here {
            stop()
            onError("looking for $type failed (NsdManager error $errorCode)")
        }

        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
        override fun onDiscoveryStarted(serviceType: String) {}
        override fun onDiscoveryStopped(serviceType: String) {}

        fun found(name: String, info: NsdServiceInfo) = here {
            val service = info.asLocalService(type).copy(name = name)
            if (name in present && service.addresses.isNotEmpty() && services.put(name, service) != service) tell()
        }

        /** Before Android 14 the system looks up one service at a time, and never answers for one that has left. */
        private inner class QueuedLookups : Lookups {
            private val waiting = ArrayDeque<NsdServiceInfo>()
            private var running: NsdManager.ResolveListener? = null
            private val giveUp = Runnable { next() }

            override fun add(info: NsdServiceInfo) {
                waiting.addLast(info)
                if (running == null) next()
            }

            override fun remove(name: String) {
                waiting.removeAll { it.serviceName == name }
            }

            override fun end() {
                waiting.clear()
                main.removeCallbacks(giveUp)
            }

            private fun next() {
                main.removeCallbacks(giveUp)
                running = null
                val info = waiting.removeFirstOrNull() ?: return
                val name = info.serviceName
                val listener = object : NsdManager.ResolveListener {
                    override fun onServiceResolved(info: NsdServiceInfo) {
                        found(name, info)
                        done(this)
                    }

                    override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) = done(this)
                }
                running = listener
                main.postDelayed(giveUp, 5_000)
                @Suppress("DEPRECATION")
                nsd.resolveService(info, listener)
            }

            private fun done(listener: NsdManager.ResolveListener) = here { if (running === listener) next() }
        }
    }
}

internal interface Lookups {
    fun add(info: NsdServiceInfo)
    fun remove(name: String)
    fun end()
}

internal object Api34 {
    fun addresses(info: NsdServiceInfo): List<InetAddress> = info.hostAddresses

    class WatchingLookups(
        private val nsd: NsdManager,
        private val executor: Executor,
        private val found: (String, NsdServiceInfo) -> Unit,
    ) : Lookups {
        private val watched = HashMap<String, NsdManager.ServiceInfoCallback>()

        override fun add(info: NsdServiceInfo) {
            val name = info.serviceName
            val callback = object : NsdManager.ServiceInfoCallback {
                override fun onServiceUpdated(info: NsdServiceInfo) = found(name, info)
                override fun onServiceLost() {}
                override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) {
                    watched.remove(name)
                }
                override fun onServiceInfoCallbackUnregistered() {}
            }
            watched[name] = callback
            nsd.registerServiceInfoCallback(info, executor, callback)
        }

        override fun remove(name: String) {
            watched.remove(name)?.let { runCatching { nsd.unregisterServiceInfoCallback(it) } }
        }

        override fun end() = watched.keys.toList().forEach(::remove)
    }
}

internal object Api36 {
    fun host(info: NsdServiceInfo): String? = info.hostname?.let { "$it.local" }
}

internal fun NsdServiceInfo.asLocalService(type: String): LocalNetworkLocalService {
    @Suppress("DEPRECATION")
    val found = if (Build.VERSION.SDK_INT >= 34) Api34.addresses(this) else listOfNotNull(host)
    val addresses = found.sortedBy { it !is Inet4Address }.mapNotNull { it.hostAddress }
    val named = if (Build.VERSION.SDK_INT >= 36) Api36.host(this) else null
    return LocalNetworkLocalService(
        name = serviceName,
        type = type,
        host = named ?: addresses.firstOrNull() ?: "",
        port = port.toDouble(),
        addresses = addresses,
        txt = attributes.mapValues { (_, value) -> value?.toString(Charsets.UTF_8) ?: "" },
    )
}
