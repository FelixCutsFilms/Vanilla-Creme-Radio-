package com.felixh.vanillacremeradio

import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer

/**
 * Klangverbesserung über die Android-eigenen Audio-Effekte:
 * Equalizer (mehr Bass und Höhen, leicht zurückgenommene Mitten) und
 * LoudnessEnhancer (gleicht die Lautstärke wieder an).
 *
 * Stufen: 0 = aus, 1 = natürlich, 2 = kräftig.
 */
class SoundEnhancer {
  private var equalizer: Equalizer? = null
  private var loudness: LoudnessEnhancer? = null

  /** Wendet die Stufe auf die Audio-Session des Players an. */
  fun apply(audioSessionId: Int, level: Int) {
    release()
    if (level <= 0 || audioSessionId <= 0) return
    val scale = if (level >= 2) 1.0 else 0.55

    try {
      val eq = Equalizer(0, audioSessionId)
      val range = eq.bandLevelRange
      val min = range[0].toInt()
      val max = range[1].toInt()
      for (band in 0 until eq.numberOfBands.toInt()) {
        val hz = eq.getCenterFreq(band.toShort()) / 1000
        // Kurve in Millibel (100 mB = 1 dB), angelehnt an die Desktop-Klangkette.
        val gain = when {
          hz < 150 -> 700    // Tiefbass
          hz < 400 -> 300    // Grundton, Wärme
          hz < 2000 -> -100  // Mitten minimal zurück, wirkt klarer
          hz < 6000 -> 200   // Präsenz
          else -> 400        // Brillanz, Luft
        }
        eq.setBandLevel(band.toShort(), (gain * scale).toInt().coerceIn(min, max).toShort())
      }
      eq.setEnabled(true)
      equalizer = eq
    } catch (e: Exception) {
      // Gerät unterstützt keinen Equalizer — Wiedergabe läuft trotzdem.
    }

    try {
      val le = LoudnessEnhancer(audioSessionId)
      // Der Equalizer senkt den Pegel ab, um nicht zu übersteuern. Das hier holt ihn
      // zurück und legt noch etwas drauf; Spitzen begrenzt der Effekt selbst.
      le.setTargetGain(if (level >= 2) 900 else 600)
      le.setEnabled(true)
      loudness = le
    } catch (e: Exception) {
      // Nicht unterstützt — ignorieren.
    }
  }

  fun release() {
    try { equalizer?.release() } catch (e: Exception) {}
    try { loudness?.release() } catch (e: Exception) {}
    equalizer = null
    loudness = null
  }
}
