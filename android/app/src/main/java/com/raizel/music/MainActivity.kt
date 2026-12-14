package com.raizel.music

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import java.lang.ref.WeakReference

class MainActivity : AppCompatActivity() {

    companion object {
        private const val APP_URL = "https://musicrai.vercel.app"
        private const val DESKTOP_CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

        @Volatile
        var keepMediaAlive: Boolean = false

        private var activeActivityRef: WeakReference<MainActivity>? = null
        private val mainHandler = Handler(Looper.getMainLooper())

        fun dispatchNativeAction(action: String) {
            mainHandler.post {
                val activity = activeActivityRef?.get() ?: return@post
                val safeAction = JSONObject.quote(action)
                activity.webView.evaluateJavascript(
                    "if (window.__raizelNativeAction) { window.__raizelNativeAction($safeAction); }",
                    null
                )
            }
        }
    }

    private lateinit var webView: KeepAliveWebView
    private var appVersion: String = "1.0.0"

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ -> }

    class KeepAliveWebView(context: Context) : WebView(context) {
        override fun onWindowVisibilityChanged(visibility: Int) {
            // Prevent Chromium from suspending JS/media timers when screen turns off or app goes background
            if (keepMediaAlive) {
                super.onWindowVisibilityChanged(View.VISIBLE)
            } else {
                super.onWindowVisibilityChanged(visibility)
            }
        }
    }

    inner class RaizelNativeBridge {
        @JavascriptInterface
        fun isNativeApp(): Boolean = true

        @JavascriptInterface
        fun getAppVersion(): String = appVersion

        @JavascriptInterface
        fun updatePlayback(
            title: String,
            artist: String,
            artworkUrl: String,
            isPlaying: Boolean,
            durationSec: Double,
            positionSec: Double
        ) {
            keepMediaAlive = isPlaying
            val serviceIntent = Intent(this@MainActivity, MusicForegroundService::class.java).apply {
                action = MusicForegroundService.ACTION_UPDATE
                putExtra(MusicForegroundService.EXTRA_TITLE, title)
                putExtra(MusicForegroundService.EXTRA_ARTIST, artist)
                putExtra(MusicForegroundService.EXTRA_ARTWORK_URL, artworkUrl)
                putExtra(MusicForegroundService.EXTRA_IS_PLAYING, isPlaying)
                putExtra(MusicForegroundService.EXTRA_DURATION_MS, (durationSec * 1000.0).toLong().coerceAtLeast(0L))
                putExtra(MusicForegroundService.EXTRA_POSITION_MS, (positionSec * 1000.0).toLong().coerceAtLeast(0L))
            }
            mainHandler.post {
                try {
                    if (isPlaying) {
                        ContextCompat.startForegroundService(this@MainActivity, serviceIntent)
                    } else {
                        startService(serviceIntent)
                    }
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun stopPlayback() {
            keepMediaAlive = false
            val serviceIntent = Intent(this@MainActivity, MusicForegroundService::class.java).apply {
                action = MusicForegroundService.ACTION_STOP
            }
            mainHandler.post {
                try {
                    startService(serviceIntent)
                } catch (_: Exception) {
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        activeActivityRef = WeakReference(this)

        appVersion = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }

        window.decorView.setBackgroundColor(Color.parseColor("#0A0A0A"))
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        requestNotificationPermissionIfNeeded()

        webView = KeepAliveWebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#0A0A0A"))

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                cacheMode = WebSettings.LOAD_DEFAULT
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                userAgentString = DESKTOP_CHROME_UA
                setSupportMultipleWindows(false)
            }

            addJavascriptInterface(RaizelNativeBridge(), "RaizelNative")
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val host = uri.host?.lowercase() ?: return false
                    val isInternal = host.endsWith("musicrai.vercel.app") ||
                        host.endsWith("vercel.app") ||
                        host.endsWith("youtube.com") ||
                        host.endsWith("youtu.be") ||
                        host.endsWith("googlevideo.com") ||
                        host.endsWith("ytimg.com") ||
                        host.endsWith("googleusercontent.com") ||
                        host.endsWith("ggpht.com") ||
                        host.endsWith("lrclib.net")

                    return if (isInternal) {
                        false
                    } else {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (_: Exception) {
                        }
                        true
                    }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true) {
                        val offlineHtml = """
                            <!doctype html>
                            <html lang="id">
                            <head>
                              <meta name="viewport" content="width=device-width,initial-scale=1">
                              <style>
                                body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0A0A0A;color:#fff;font-family:sans-serif;text-align:center;padding:24px;}
                                h2{margin:0 0 8px;font-size:20px;}
                                p{margin:0 0 20px;color:#aaa;font-size:14px;}
                                button{background:#A78BFA;color:#000;border:none;padding:12px 24px;border-radius:999px;font-weight:700;font-size:14px;}
                              </style>
                            </head>
                            <body>
                              <h2>Tidak ada koneksi</h2>
                              <p>Pastikan internet aktif lalu coba muat ulang Raizel Music.</p>
                              <button onclick="location.href='$APP_URL'">Coba Lagi</button>
                            </body>
                            </html>
                        """.trimIndent()
                        view?.loadDataWithBaseURL(APP_URL, offlineHtml, "text/html", "UTF-8", null)
                    }
                }
            }
        }

        setContentView(webView)

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(APP_URL)
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    // Minimize instead of closing Activity so playback keeps running cleanly
                    moveTaskToBack(true)
                }
            }
        })
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        activeActivityRef = WeakReference(this)
        webView.onResume()
        webView.resumeTimers()
    }

    override fun onPause() {
        // Keep WebView & JS timers alive when music is playing so audio continues with screen off
        if (!keepMediaAlive) {
            webView.onPause()
        }
        super.onPause()
    }

    override fun onDestroy() {
        if (isFinishing) {
            keepMediaAlive = false
            try {
                startService(
                    Intent(this, MusicForegroundService::class.java).apply {
                        action = MusicForegroundService.ACTION_STOP
                    }
                )
            } catch (_: Exception) {
            }
            webView.destroy()
            if (activeActivityRef?.get() === this) {
                activeActivityRef = null
            }
        }
        super.onDestroy()
    }
}
