package com.guguk.game

import android.app.Activity
import android.content.Context
import android.net.wifi.WifiManager
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val server = LanServer()
    private var mc: WifiManager.MulticastLock? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this)
        setContentView(web)
        web.setBackgroundColor(0xFF14102E.toInt())
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true       // localStorage = your save file
            allowFileAccess = true
            // Needed so the page (file:///android_asset) can call Firebase's REST API (accounts + cloud save)
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = true
            mediaPlaybackRequiresUserGesture = false
        }
        web.webChromeClient = WebChromeClient()
        web.addJavascriptInterface(Bridge(), "GugukLan")
        web.loadUrl("file:///android_asset/index.html")
    }

    private fun lockOn() {
        try {
            if (mc == null) mc = (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
                .createMulticastLock("guguk").apply { setReferenceCounted(false) }
            if (mc?.isHeld != true) mc?.acquire()
        } catch (_: Exception) {}
    }

    inner class Bridge {
        // The room is created even when no Wi-Fi IP is found (ip = ""), so a missing network never blocks CREATE ROOM.
        @JavascriptInterface fun startHost(code: String, name: String): String {
            val ip = LanUtil.localIp() ?: ""
            lockOn()
            return if (server.start(code, name)) "{\"ok\":1,\"ip\":\"$ip\",\"port\":${LanServer.PORT}}"
            else "{\"ok\":0,\"err\":\"Port ${LanServer.PORT} is busy (close the app fully and retry)\"}"
        }
        @JavascriptInterface fun scan() {
            lockOn()
            Thread {
                val json = LanUtil.discoverAll()
                runOnUiThread { web.evaluateJavascript("window.onLanRooms&&window.onLanRooms($json)", null) }
            }.start()
        }
        @JavascriptInterface fun stopHost() { server.stop() }
        @JavascriptInterface fun localIp(): String = LanUtil.localIp() ?: ""
        @JavascriptInterface fun discover(code: String) {
            lockOn()
            Thread {
                val r = LanUtil.discover(code)
                runOnUiThread {
                    web.evaluateJavascript(
                        if (r != null) "window.onLanFound('${r.first}',${r.second})"
                        else "window.onLanFail('Room not found on this Wi-Fi. Check the code or enter the host IP.')", null)
                }
            }.start()
        }
    }

    override fun onWindowFocusChanged(f: Boolean) {
        super.onWindowFocusChanged(f)
        if (f) window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript("window.gugukBack?window.gugukBack():false") { r -> if (r != "true") super.onBackPressed() }
    }

    override fun onDestroy() { server.stop(); try { mc?.release() } catch (_: Exception) {}; super.onDestroy() }
}
