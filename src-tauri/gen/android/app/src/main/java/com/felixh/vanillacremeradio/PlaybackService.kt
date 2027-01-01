package com.felixh.vanillacremeradio

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Metadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy.LoadErrorInfo
import androidx.media3.extractor.metadata.icy.IcyInfo
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Nativer Radio-Player (Media3/ExoPlayer) als Hintergrunddienst.
 * Spielt weiter bei gesperrtem Bildschirm und zeigt Steuerung in der
 * Benachrichtigung und auf dem Sperrbildschirm.
 *
 * Neuverbinden nach Funkloch oder Bluetooth-Abbruch passiert hier und nicht in
 * der Oberfläche: Die schläft, sobald der Bildschirm aus ist.
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {
  private var mediaSession: MediaSession? = null
  private val enhancer = SoundEnhancer()
  private var audioSessionId = C.AUDIO_SESSION_ID_UNSET
  private val handler = Handler(Looper.getMainLooper())

  /** Der aktuelle Sender lief schon: Aussetzer sind dann vorübergehend. */
  @Volatile private var hasPlayed = false
  /** Zeitpunkt, zu dem die Kopfhörer weg waren (0 = nicht deswegen pausiert). */
  private var headphonesLostAt = 0L
  private var lastRestartAt = -60_000L
  private var currentUri = ""

  /** Verbindet nach einem Netzabbruch weiter neu, statt nach wenigen Versuchen aufzugeben. */
  private val keepTrying = object : DefaultLoadErrorHandlingPolicy() {
    override fun getMinimumLoadableRetryCount(dataType: Int): Int =
      if (hasPlayed) Int.MAX_VALUE else super.getMinimumLoadableRetryCount(dataType)

    override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorInfo): Long =
      if (loadErrorInfo.errorCount > MAX_RETRIES) C.TIME_UNSET else super.getRetryDelayMsFor(loadErrorInfo)
  }

  private val headphones = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
      if (headphonesLostAt == 0L || addedDevices.none { it.type in HEADPHONE_TYPES }) return
      val away = SystemClock.elapsedRealtime() - headphonesLostAt
      headphonesLostAt = 0L
      if (away > HEADPHONES_BACK_MS) return
      // Kurz warten, bis der Ton wirklich über die Kopfhörer läuft.
      handler.postDelayed({
        mediaSession?.player?.let { p ->
          if (!p.playWhenReady && p.mediaItemCount > 0) {
            reload(p)
            p.play()
            note("Kopfhörer wieder da, weitergespielt")
          }
        }
      }, 1_000)
    }
  }

  companion object {
    /** Klangstufe: 0 = aus, 1 = natürlich, 2 = kräftig. */
    @Volatile var soundLevel: Int = 2
    /** Laufende Instanz, damit die App die Klangstufe live ändern kann. */
    @Volatile var instance: PlaybackService? = null

    fun changeSoundLevel(level: Int) {
      soundLevel = level
      instance?.applySound()
    }

    /** Aktueller Songtitel aus den ICY-Metadaten des Streams. */
    @Volatile var icyTitle: String = ""
    /** Letzter Wiedergabefehler (leer, wenn alles läuft). */
    @Volatile var lastError: String = ""

    /**
     * Live-Sender (beim Start ohne feste Länge) statt DJ-Set. Muss beim Start gemerkt
     * werden: Endet die Verbindung, meldet der Player plötzlich eine Länge.
     */
    @Volatile var isLive = false

    /** Die App selbst hat Pause gedrückt (nicht Kopfhörer oder Benachrichtigung). */
    @Volatile var pausedInApp = false

    private const val MAX_RETRIES = 150               // rund 12 Minuten ohne Netz
    private const val HEADPHONES_BACK_MS = 5 * 60_000L
    private val HEADPHONE_TYPES = setOf(
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_USB_HEADSET,
      26 // AudioDeviceInfo.TYPE_BLE_HEADSET, ab Android 12
    )
    private const val PREFS = "player"
    private const val KEY_LAST_EVENT = "last_event"

    /** Warum die Wiedergabe zuletzt gestoppt oder neu gestartet wurde. */
    fun lastEvent(context: Context): String =
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_LAST_EVENT, "") ?: ""
  }

  private fun note(event: String) {
    val time = SimpleDateFormat("dd.MM. HH:mm", Locale.GERMANY).format(Date())
    getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_LAST_EVENT, "$time $event").apply()
  }

  override fun onCreate() {
    super.onCreate()

    val httpFactory = DefaultHttpDataSource.Factory()
      .setUserAgent("VanillaCremeRadio/1.0")
      // Viele Sender leiten von http auf https um (oder umgekehrt).
      .setAllowCrossProtocolRedirects(true)
      .setConnectTimeoutMs(15_000)
      .setReadTimeoutMs(10_000)

    val player = ExoPlayer.Builder(this)
      .setMediaSourceFactory(
        DefaultMediaSourceFactory(DefaultDataSource.Factory(this, httpFactory))
          .setLoadErrorHandlingPolicy(keepTrying)
      )
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(C.USAGE_MEDIA)
          .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
          .build(),
        /* handleAudioFocus = */ true
      )
      .setHandleAudioBecomingNoisy(true)
      // Hält WLAN und CPU wach, solange gestreamt wird.
      .setWakeMode(C.WAKE_MODE_NETWORK)
      .build()

    player.addListener(object : Player.Listener {
      override fun onMetadata(metadata: Metadata) {
        for (i in 0 until metadata.length()) {
          val entry = metadata.get(i)
          if (entry is IcyInfo) icyTitle = entry.title ?: ""
        }
      }

      override fun onPlayerError(error: PlaybackException) {
        if (hasPlayed && player.playWhenReady && restartLive(player)) return
        lastError = error.errorCodeName
        note("Sender abgebrochen: ${error.errorCodeName}")
      }

      override fun onIsPlayingChanged(isPlaying: Boolean) {
        if (isPlaying && !hasPlayed) {
          isLive = player.duration == C.TIME_UNSET
          hasPlayed = true
        }
      }

      override fun onPlaybackStateChanged(playbackState: Int) {
        // Server hat die Verbindung beendet. Ein DJ-Set ist dagegen wirklich zu Ende.
        if (playbackState == Player.STATE_ENDED && hasPlayed && player.playWhenReady && isLive) {
          restartLive(player)
        }
      }

      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        headphonesLostAt = 0L
        if (!playWhenReady) {
          when (reason) {
            Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY -> {
              headphonesLostAt = SystemClock.elapsedRealtime()
              note("Kopfhörer getrennt")
            }
            Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS -> note("Andere App hat den Ton übernommen")
            Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST,
            Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE ->
              note(if (pausedInApp) "In der App pausiert" else "Pause von Kopfhörer oder Benachrichtigung")
          }
        }
        pausedInApp = false
      }

      override fun onAudioSessionIdChanged(audioSessionId: Int) {
        this@PlaybackService.audioSessionId = audioSessionId
        applySound()
      }

      override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
        // Beim Neuverbinden kommt derselbe Sender noch einmal.
        val uri = mediaItem?.localConfiguration?.uri?.toString() ?: ""
        if (uri == currentUri) return
        currentUri = uri
        icyTitle = ""
        lastError = ""
        hasPlayed = false
      }
    })

    (getSystemService(Context.AUDIO_SERVICE) as AudioManager).registerAudioDeviceCallback(headphones, handler)

    mediaSession = MediaSession.Builder(this, player)
      .setCallback(object : MediaSession.Callback {
        // Die App übergibt die Stream-Adresse zusätzlich in requestMetadata.
        // Daraus wird hier das abspielbare MediaItem gebaut.
        override fun onAddMediaItems(
          mediaSession: MediaSession,
          controller: MediaSession.ControllerInfo,
          mediaItems: MutableList<MediaItem>
        ): ListenableFuture<MutableList<MediaItem>> {
          val resolved = mediaItems.map { item ->
            val uri = item.requestMetadata.mediaUri
            if (item.localConfiguration == null && uri != null) item.buildUpon().setUri(uri).build() else item
          }.toMutableList()
          return Futures.immediateFuture(resolved)
        }
      })
      .build()

    instance = this
    audioSessionId = player.audioSessionId
    applySound()
  }

  /** Baut die Live-Verbindung neu auf. Beim zweiten Abbruch kurz hintereinander mit Pause. */
  private fun restartLive(player: Player): Boolean {
    val now = SystemClock.elapsedRealtime()
    val wait = if (now - lastRestartAt < 10_000) 3_000L else 0L
    lastRestartAt = now
    note("Verbindung abgerissen, neu verbunden")
    val again = {
      if (player.playWhenReady && player.mediaItemCount > 0 && mediaSession != null) {
        reload(player)
      }
    }
    if (wait == 0L) again() else handler.postDelayed({ again() }, wait)
    return true
  }

  /** Lädt den Sender frisch. Ein Sprung an den Anfang genügt nicht, der bleibt im alten Puffer hängen. */
  private fun reload(player: Player) {
    player.currentMediaItem?.let { player.setMediaItem(it) }
    player.prepare()
  }

  fun applySound() {
    enhancer.apply(audioSessionId, soundLevel)
  }

  override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = mediaSession

  override fun onDestroy() {
    instance = null
    handler.removeCallbacksAndMessages(null)
    (getSystemService(Context.AUDIO_SERVICE) as AudioManager).unregisterAudioDeviceCallback(headphones)
    enhancer.release()
    mediaSession?.run {
      player.release()
      release()
    }
    mediaSession = null
    super.onDestroy()
  }
}
