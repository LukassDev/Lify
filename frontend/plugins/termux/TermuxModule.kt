package com.lify.app

import android.content.Intent
import android.content.pm.PackageManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class TermuxModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "LifyTermux"

  @ReactMethod
  fun start(promise: Promise) {
    try {
      if (context.checkSelfPermission("com.termux.permission.RUN_COMMAND") != PackageManager.PERMISSION_GRANTED) {
        promise.reject("PERMISSION", "Termux permission not granted")
        return
      }
      val intent = Intent("com.termux.RUN_COMMAND").apply {
        setClassName("com.termux", "com.termux.app.RunCommandService")
        putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/usr/bin/bash")
        putExtra("com.termux.RUN_COMMAND_ARGUMENTS", arrayOf("/data/data/com.termux/files/home/.lify/start-server.sh"))
        putExtra("com.termux.RUN_COMMAND_WORKDIR", "/data/data/com.termux/files/home")
        putExtra("com.termux.RUN_COMMAND_BACKGROUND", true)
        putExtra("com.termux.RUN_COMMAND_LABEL", "Lify server")
      }
      if (context.startService(intent) == null) promise.reject("UNAVAILABLE", "Termux service unavailable")
      else promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("UNAVAILABLE", e.message, e)
    }
  }
}
