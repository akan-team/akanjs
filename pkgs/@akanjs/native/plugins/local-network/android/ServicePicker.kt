package com.akanjs.plugins.localnetwork

import android.net.nsd.DiscoveryRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativeReply
import java.util.concurrent.Executor

internal object Api35 {
    /**
     * The system's picker, whose choice the app may connect to without the permission. Its two calls came with API 37 and
     * with the T extension 22, so they are looked up by name: the app compiles against API 36.
     * https://developer.android.com/reference/android/net/nsd/NsdManager
     */
    class ServicePicker(
        private val nsd: NsdManager,
        private val executor: Executor,
        private val type: String,
        private val reply: AkanNativeReply<LocalNetworkLocalService?>,
    ) : NsdManager.ServiceInfoCallback {
        fun open() {
            val builder = DiscoveryRequest.Builder(type)
            builder.javaClass.getMethod("setFlags", Long::class.javaPrimitiveType).invoke(builder, FLAG_SHOW_PICKER)
            NsdManager::class.java
                .getMethod("registerServiceInfoCallback", DiscoveryRequest::class.java, Executor::class.java, NsdManager.ServiceInfoCallback::class.java)
                .invoke(nsd, builder.build(), executor, this)
            reply.call.onCancel { nsd.unregisterServiceInfoCallback(this) }
        }

        override fun onServiceUpdated(info: NsdServiceInfo) = reply.resolve(info.asLocalService(type))

        override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) =
            reply.reject(AkanNativeErrorCode.INTERNAL, "the picker failed (NsdManager error $errorCode)")

        /** Also after a choice, whose answer counts. */
        override fun onServiceInfoCallbackUnregistered() = reply.resolve(null)

        override fun onServiceLost() {}

        private companion object {
            const val FLAG_SHOW_PICKER = 2L
        }
    }
}
