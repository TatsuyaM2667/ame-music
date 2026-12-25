package io.github.tatsuyam2667.ame

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors

private const val CHANNEL = "playback"
private const val NOTE = 1
private const val STAY = 10 * 60_000L // how long a paused song keeps its controls

/** Keeps the app alive while it plays, and gives the song its place on the lock screen, on headphones and in cars. */
class AmeService : Service() {
  private lateinit var session: MediaSession
  private lateinit var lock: PowerManager.WakeLock
  private val covers = Executors.newSingleThreadExecutor()
  private var cover: Pair<String?, Bitmap?> = null to null
  private val leave = Runnable { stop() }
  private val unplugged = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = Ame.ask("pause")
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    Ame.init(this)
    running = this
    if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager::class.java)
      .createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.ame_channel), NotificationManager.IMPORTANCE_LOW))
    lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ame:playback").apply { setReferenceCounted(false) }
    ContextCompat.registerReceiver(this, unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
    session = MediaSession(this, "AME Music").apply {
      setCallback(object : MediaSession.Callback() {
        override fun onPlay() = Ame.ask("play")
        override fun onPause() = Ame.ask("pause")
        override fun onSkipToNext() = Ame.ask("next")
        override fun onSkipToPrevious() = Ame.ask("previous")
        override fun onSeekTo(position: Long) = Ame.ask("seek", (position / 1000.0).toString())
        override fun onStop() = Ame.ask("pause")
        override fun onCustomAction(action: String, extras: Bundle?) = Ame.ask(action)
      })
      setSessionActivity(openApp(this@AmeService))
      isActive = true
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    show() // Android wants the notification within seconds, whatever the page takes
    if (intent?.action == ASK) Ame.ask(intent.getStringExtra("name")!!, intent.getStringExtra("value") ?: "")
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    if (State.now?.playing != true) stop()
  }

  override fun onDestroy() {
    running = null
    Ame.main.removeCallbacksAndMessages(this)
    Ame.main.removeCallbacks(leave)
    unregisterReceiver(unplugged)
    covers.shutdownNow()
    session.release()
    if (lock.isHeld) lock.release()
    super.onDestroy()
  }

  private fun stop() {
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun show() {
    val now = State.now
    describe(now)
    val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
    ServiceCompat.startForeground(this, NOTE, notification(now), type)
    Ame.main.removeCallbacks(leave)
    if (now?.playing == true) lock.acquire(60 * 60_000L) // renewed with every song
    else {
      if (lock.isHeld) lock.release()
      Ame.main.postDelayed(leave, STAY)
    }
    val art = now?.song?.art
    if (art != cover.first) covers.execute {
      val picture = Covers.get(this, art, 512)
      Ame.main.post {
        cover = art to picture
        if (running === this && State.now?.song?.art == art) {
          describe(State.now)
          getSystemService(NotificationManager::class.java).notify(NOTE, notification(State.now))
        }
      }
    }
    followLyrics()
  }

  private fun picture(now: State.Now?) = cover.second.takeIf { now != null && cover.first == now.song.art }

  private fun describe(now: State.Now?) {
    session.setMetadata(MediaMetadata.Builder().apply {
      putString(MediaMetadata.METADATA_KEY_TITLE, now?.song?.title ?: getString(R.string.ame_name))
      putString(MediaMetadata.METADATA_KEY_ARTIST, now?.song?.artist)
      putString(MediaMetadata.METADATA_KEY_ALBUM, now?.album)
      if (now != null && now.duration > 0) putLong(MediaMetadata.METADATA_KEY_DURATION, (now.duration * 1000).toLong())
      picture(now)?.let { putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) }
    }.build())
    val playing = now?.playing == true
    session.setPlaybackState(PlaybackState.Builder().apply {
      setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or
        PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO or PlaybackState.ACTION_STOP)
      setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, ((now?.position ?: 0.0) * 1000).toLong(), if (playing) 1f else 0f)
      now?.liked?.let { liked ->
        addCustomAction(PlaybackState.CustomAction.Builder("like", getString(if (liked) R.string.ame_unlike else R.string.ame_like),
          if (liked) R.drawable.ame_liked else R.drawable.ame_like).build())
      }
    }.build())
  }

  private fun notification(now: State.Now?): Notification {
    @Suppress("DEPRECATION") // the one without a channel is for Android 7
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    val playing = now?.playing == true
    fun action(icon: Int, label: Int, name: String) = Notification.Action.Builder(Icon.createWithResource(this, icon), getString(label), asking(this, name)).build()
    return builder.setSmallIcon(R.drawable.ame_drop).setContentTitle(now?.song?.title ?: getString(R.string.ame_name)).setContentText(now?.song?.artist)
      .setLargeIcon(picture(now)).setContentIntent(openApp(this)).setVisibility(Notification.VISIBILITY_PUBLIC).setShowWhen(false).setOngoing(playing)
      .addAction(action(R.drawable.ame_previous, R.string.ame_previous, "previous"))
      .addAction(if (playing) action(R.drawable.ame_pause, R.string.ame_pause, "pause") else action(R.drawable.ame_play, R.string.ame_play, "play"))
      .addAction(action(R.drawable.ame_next, R.string.ame_next, "next"))
      .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2)).build()
  }

  /** Draws the lyrics widget again when the next line starts. */
  private fun followLyrics() {
    Ame.main.removeCallbacksAndMessages(this)
    val now = State.now ?: return
    if (!now.playing || !Widgets.shows(this, LyricsWidget::class.java)) return
    val next = State.lyrics.getOrNull(State.lineAt(State.lyrics, now.position) + 1) ?: return
    val wait = ((next.time - now.position) * 1000).toLong().coerceAtLeast(20)
    Ame.main.postAtTime({
      Widgets.update(this, "lyrics")
      followLyrics()
    }, this, android.os.SystemClock.uptimeMillis() + wait)
  }

  companion object {
    private const val ASK = "ask"
    private var running: AmeService? = null

    /** The song, its state or its lyrics are new. */
    fun changed(context: Context) {
      running?.let { return it.show() }
      if (State.now?.playing != true) return
      try {
        ContextCompat.startForegroundService(context, Intent(context, AmeService::class.java))
      } catch (e: IllegalStateException) { // not from the background; the music plays until Android stops the app
        Log.w("Ame", "no service from the background", e)
      }
    }

    /** What a button outside the window does: see DO in public/phone.js. The address keeps the buttons apart. */
    fun asking(context: Context, name: String, value: String = ""): PendingIntent {
      val intent = Intent(context, AmeService::class.java).setAction(ASK).setData(Uri.fromParts("ame", "$name/$value", null))
        .putExtra("name", name).putExtra("value", value)
      val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      return if (Build.VERSION.SDK_INT >= 26) PendingIntent.getForegroundService(context, 0, intent, flags) else PendingIntent.getService(context, 0, intent, flags)
    }

    fun openApp(context: Context): PendingIntent =
      PendingIntent.getActivity(context, 0, context.packageManager.getLaunchIntentForPackage(context.packageName)!!, PendingIntent.FLAG_IMMUTABLE)
  }
}
