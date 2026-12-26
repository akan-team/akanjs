package com.akanjs.plugins.shortcuts

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import com.akanjs.runtime.AkanNativeActivity
import com.akanjs.runtime.AkanNativeLinks

/**
 * Where the launcher goes for a shortcut. For one of res/xml the system first ends every activity of the task it opens,
 * and what a person was writing in the page with them: this activity has a task of its own, hands the page over as a
 * deep link and brings the app's task forward as it is. Not exported, so the system alone starts it, and with nothing
 * but what the app registered.
 */
class ShortcutActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) intent.getStringExtra(PAGE)?.let(AkanNativeLinks::open)
        startActivity(
            Intent(this, AkanNativeActivity::class.java)
                .setAction(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        finish()
    }

    companion object {
        const val PAGE = "url"
    }
}
