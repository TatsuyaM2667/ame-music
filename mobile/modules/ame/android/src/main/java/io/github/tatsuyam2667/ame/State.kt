package io.github.tatsuyam2667.ame

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.SystemClock
import android.util.LruCache
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URL
import java.security.MessageDigest

/** What public/phone.js told last. Kept on disk too, for widgets that are drawn while the app is not running. */
object State {
  class Song(val title: String, val artist: String, val art: String?)
  class Now(
    val song: Song, val album: String, val playing: Boolean, val time: Double, val duration: Double, val liked: Boolean?,
    val hue: Float, val chroma: Float, val next: List<Song>,
  ) {
    private val at = SystemClock.elapsedRealtime()
    val position get() = time + if (playing) (SystemClock.elapsedRealtime() - at) / 1000.0 else 0.0
  }
  class Line(val time: Double, val text: String)
  class Pick(val id: String, val title: String, val artist: String, val art: String?)

  @Volatile var now: Now? = null
  @Volatile var lyrics = emptyList<Line>()
  @Volatile var picks = emptyList<Pick>()
  @Volatile var chart = emptyList<Pick>()

  private fun store(context: Context) = context.getSharedPreferences("ame", Context.MODE_PRIVATE)

  fun load(context: Context) {
    for (kind in listOf("now", "lyrics", "picks", "chart")) store(context).getString(kind, null)?.let { read(kind, it) }
    now = now?.run { Now(song, album, false, time, duration, liked, hue, chroma, next) } // it stopped with the app
  }

  fun save(context: Context, kind: String, json: String) {
    read(kind, json)
    store(context).edit { putString(kind, json) }
  }

  private fun read(kind: String, json: String) {
    when (kind) {
      "now" -> now = if (json == "null") null else JSONObject(json).run {
        Now(song(this), optString("album"), getBoolean("playing"), optDouble("time", 0.0), optDouble("duration", 0.0),
          if (isNull("liked")) null else getBoolean("liked"), optDouble("hue", 212.0).toFloat(), optDouble("chroma", 1.0).toFloat(),
          getJSONArray("next").objects().map(::song))
      }
      "lyrics" -> lyrics = JSONArray(json).objects().map { Line(it.getDouble("time"), it.getString("text")) }
      "picks" -> picks = JSONArray(json).objects().map(::pick)
      "chart" -> chart = JSONArray(json).objects().map(::pick)
    }
  }

  private fun JSONArray.objects() = List(length()) { getJSONObject(it) }
  private fun JSONObject.text(name: String) = if (isNull(name)) null else getString(name)
  private fun song(o: JSONObject) = Song(o.getString("title"), o.getString("artist"), o.text("art"))
  private fun pick(o: JSONObject) = Pick(o.getString("id"), o.getString("title"), o.optString("artist"), o.text("art"))

  /** The line that is sung at `time`, or -1 before the first one. */
  fun lineAt(lines: List<Line>, time: Double) = lines.indexOfLast { it.time <= time }
}

/** Covers by address, from memory, from disk or from the web. Not for the main thread. */
object Covers {
  private val memory = object : LruCache<String, Bitmap>(16 shl 20) {
    override fun sizeOf(key: String, value: Bitmap) = value.byteCount
  }

  /** Square, `side` pixels at most. Null without a network, or without a cover. */
  fun get(context: Context, address: String?, side: Int): Bitmap? {
    if (address == null) return null
    val key = "$side $address"
    memory.get(key)?.let { return it }
    val file = File(context.cacheDir, "covers/${sha(address)}")
    val bytes = try {
      if (file.exists()) file.readBytes() else URL(address).openConnection().run {
        connectTimeout = 8000
        readTimeout = 8000
        getInputStream().use { it.readBytes() }
      }.also {
        file.parentFile?.mkdirs()
        file.writeBytes(it)
        trim(file.parentFile!!)
      }
    } catch (e: java.io.IOException) {
      return null
    }
    val whole = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
    val size = minOf(side, whole.width)
    return Bitmap.createScaledBitmap(whole, size, size * whole.height / whole.width, true).also { memory.put(key, it) }
  }

  private fun trim(folder: File) = folder.listFiles()?.sortedByDescending { it.lastModified() }?.drop(200)?.forEach { it.delete() }

  private fun sha(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
}
