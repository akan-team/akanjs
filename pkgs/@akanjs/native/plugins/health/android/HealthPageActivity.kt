package com.akanjs.plugins.health

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import com.akanjs.runtime.AkanNativeActivity
import com.akanjs.runtime.AkanNativeLinks

/**
 * Where the system's permission screens go for what the app does with health data: to the page of its config
 * (health.page), as a deep link. The app's activity is singleTask, so the screen that asked ends with it.
 */
class HealthPageActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val info = packageManager.getActivityInfo(ComponentName(this, javaClass), PackageManager.GET_META_DATA)
        if (savedInstanceState == null) info.metaData?.getString("page")?.let(AkanNativeLinks::open)
        startActivity(
            Intent(this, AkanNativeActivity::class.java)
                .setAction(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        finish()
    }
}
