package com.raizel.music

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.media.app.NotificationCompat.MediaStyle
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MusicForegroundService : Service() {

    companion object {
        const val CHANNEL_ID = "raizel_music_playback"
        const val NOTIFICATION_ID = 1001

        const val ACTION_UPDATE = "com.raizel.music.ACTION_UPDATE"
        const val ACTION_PLAY = "com.raizel.music.ACTION_PLAY"
        const val ACTION_PAUSE = "com.raizel.music.ACTION_PAUSE"
        const val ACTION_NEXT = "com.raizel.music.ACTION_NEXT"
        const val ACTION_PREV = "com.raizel.music.ACTION_PREV"
        const val ACTION_STOP = "com.raizel.music.ACTION_STOP"

        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_ARTIST = "extra_artist"
        const val EXTRA_ARTWORK_URL = "extra_artwork_url"
        const val EXTRA_IS_PLAYING = "extra_is_playing"
        const val EXTRA_DURATION_MS = "extra_duration_ms"
        const val EXTRA_POSITION_MS = "extra_position_ms"
    }

    private lateinit var mediaSession: MediaSessionCompat
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private val artworkExecutor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())

    private var currentTitle: String = "Raizel Music"
    private var currentArtist: String = "Siap memutar"
    private var currentArtworkUrl: String = ""
    private var currentArtwork: Bitmap? = null
    private var isPlaying: Boolean = false
    private var durationMs: Long = 0L
    private var positionMs: Long = 0L

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        initMediaSession()
        initLocks()
    }

    private fun createNotificationChannel() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Pemutaran Musik",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Kontrol musik dan pemutaran di latar belakang"
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun initMediaSession() {
        mediaSession = MediaSessionCompat(this, "RaizelMusicSession").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    MainActivity.dispatchNativeAction("play")
                }

                override fun onPause() {
                    MainActivity.dispatchNativeAction("pause")
                }

                override fun onSkipToNext() {
                    MainActivity.dispatchNativeAction("next")
                }

                override fun onSkipToPrevious() {
                    MainActivity.dispatchNativeAction("prev")
                }

                override fun onStop() {
                    MainActivity.dispatchNativeAction("pause")
                    stopAndRelease()
                }
            })
            isActive = true
        }
    }

    @Suppress("DEPRECATION")
    private fun initLocks() {
        val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK,
            "RaizelMusic::AudioWakeLock"
        ).apply {
            setReferenceCounted(false)
        }

        val wifiManager = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val lockMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            WifiManager.WIFI_MODE_FULL_LOW_LATENCY
        } else {
            WifiManager.WIFI_MODE_FULL_HIGH_PERF
        }
        wifiLock = wifiManager.createWifiLock(lockMode, "RaizelMusic::WifiLock").apply {
            setReferenceCounted(false)
        }
    }

    private fun acquireLocks() {
        try {
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(4 * 60 * 60 * 1000L) // up to 4 hours safety cap
            }
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
            if (wifiLock?.isHeld == true) wifiLock?.release()
        } catch (_: Exception) {
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY -> {
                MainActivity.dispatchNativeAction("play")
                return START_STICKY
            }
            ACTION_PAUSE -> {
                MainActivity.dispatchNativeAction("pause")
                return START_STICKY
            }
            ACTION_NEXT -> {
                MainActivity.dispatchNativeAction("next")
                return START_STICKY
            }
            ACTION_PREV -> {
                MainActivity.dispatchNativeAction("prev")
                return START_STICKY
            }
            ACTION_STOP -> {
                stopAndRelease()
                return START_NOT_STICKY
            }
            ACTION_UPDATE -> {
                val title = intent.getStringExtra(EXTRA_TITLE)
                val artist = intent.getStringExtra(EXTRA_ARTIST)
                val artworkUrl = intent.getStringExtra(EXTRA_ARTWORK_URL) ?: ""
                val playing = intent.getBooleanExtra(EXTRA_IS_PLAYING, false)
                val dur = intent.getLongExtra(EXTRA_DURATION_MS, 0L)
                val pos = intent.getLongExtra(EXTRA_POSITION_MS, 0L)

                if (!title.isNullOrBlank()) currentTitle = title
                if (!artist.isNullOrBlank()) currentArtist = artist
                isPlaying = playing
                if (dur >= 0L) durationMs = dur
                if (pos >= 0L) positionMs = pos

                MainActivity.keepMediaAlive = isPlaying

                if (isPlaying) {
                    acquireLocks()
                } else {
                    releaseLocks()
                }

                updateMediaSessionState()
                showNotification(asForeground = isPlaying)

                if (artworkUrl.isNotBlank() && artworkUrl != currentArtworkUrl) {
                    currentArtworkUrl = artworkUrl
                    loadArtworkAsync(artworkUrl)
                }
            }
        }
        return START_STICKY
    }

    private fun updateMediaSessionState() {
        val state = if (isPlaying) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED
        val actions =
            PlaybackStateCompat.ACTION_PLAY or
                PlaybackStateCompat.ACTION_PAUSE or
                PlaybackStateCompat.ACTION_PLAY_PAUSE or
                PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
                PlaybackStateCompat.ACTION_STOP

        mediaSession.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(state, positionMs, if (isPlaying) 1.0f else 0.0f)
                .build()
        )

        val metaBuilder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, "Raizel Music")

        if (durationMs > 0L) {
            metaBuilder.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durationMs)
        }
        currentArtwork?.let {
            metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it)
        }
        mediaSession.setMetadata(metaBuilder.build())
    }

    private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, MusicForegroundService::class.java).apply {
            this.action = action
        }
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPendingIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val prevAction = NotificationCompat.Action(
            R.drawable.ic_prev,
            "Sebelumnya",
            servicePendingIntent(ACTION_PREV, 1)
        )
        val playPauseAction = if (isPlaying) {
            NotificationCompat.Action(
                R.drawable.ic_pause,
                "Jeda",
                servicePendingIntent(ACTION_PAUSE, 2)
            )
        } else {
            NotificationCompat.Action(
                R.drawable.ic_play,
                "Putar",
                servicePendingIntent(ACTION_PLAY, 2)
            )
        }
        val nextAction = NotificationCompat.Action(
            R.drawable.ic_next,
            "Berikutnya",
            servicePendingIntent(ACTION_NEXT, 3)
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_music_note)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setLargeIcon(currentArtwork)
            .setContentIntent(contentPendingIntent)
            .setDeleteIntent(servicePendingIntent(ACTION_STOP, 4))
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(isPlaying)
            .setSilent(true)
            .addAction(prevAction)
            .addAction(playPauseAction)
            .addAction(nextAction)
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )
            .build()
    }

    private fun showNotification(asForeground: Boolean) {
        val notification = buildNotification()
        try {
            if (asForeground) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } else {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
                NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, notification)
            }
        } catch (_: Exception) {
        }
    }

    private fun loadArtworkAsync(urlString: String) {
        artworkExecutor.execute {
            try {
                val connection = (URL(urlString).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 5000
                    readTimeout = 5000
                    doInput = true
                }
                connection.connect()
                if (connection.responseCode in 200..299) {
                    val bitmap = connection.inputStream.use { BitmapFactory.decodeStream(it) }
                    if (bitmap != null && urlString == currentArtworkUrl) {
                        mainHandler.post {
                            currentArtwork = bitmap
                            updateMediaSessionState()
                            showNotification(asForeground = isPlaying)
                        }
                    }
                }
                connection.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    private fun stopAndRelease() {
        isPlaying = false
        MainActivity.keepMediaAlive = false
        releaseLocks()
        try {
            mediaSession.isActive = false
        } catch (_: Exception) {
        }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep foreground service alive if audio is actively playing when task is swiped away
        if (!isPlaying) {
            stopAndRelease()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        releaseLocks()
        try {
            mediaSession.release()
        } catch (_: Exception) {
        }
        artworkExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
