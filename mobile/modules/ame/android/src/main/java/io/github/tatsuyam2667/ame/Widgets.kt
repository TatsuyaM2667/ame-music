package io.github.tatsuyam2667.ame

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.appwidget.AppWidgetProviderInfo
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.SizeF
import android.view.View
import android.widget.RemoteViews
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.createBitmap
import java.util.concurrent.Executors

/** Every widget is a small CD: a paper strip (obi) in the colour of the playing cover, then the content. */
abstract class AmeWidget : AppWidgetProvider() {
  /** `width` and `height` in dp. Runs off the main thread, so it may load covers. */
  abstract fun draw(context: Context, width: Int, height: Int): RemoteViews
  abstract val kinds: Set<String> // which news from the page change it

  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = later(context)
  override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) = later(context)

  private fun later(context: Context) {
    Ame.init(context)
    val done = goAsync()
    Widgets.draw(context.applicationContext, this) { done.finish() }
  }
}

object Widgets {
  private val all = listOf(PlayerWidget(), MiniWidget(), LyricsWidget(), PicksWidget(), ChartWidget())
  private val painter = Executors.newSingleThreadExecutor()
  private val waiting = mutableSetOf<AmeWidget>() // several changes in a row need one drawing
  private var previewed = false

  fun update(context: Context, kind: String) {
    for (widget in all) if (kind in widget.kinds) synchronized(waiting) {
      if (waiting.add(widget)) draw(context.applicationContext, widget) {}
    }
    if (kind == "chart") preview(context.applicationContext)
  }

  fun shows(context: Context, widget: Class<out AmeWidget>) =
    AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, widget)).isNotEmpty()

  fun draw(context: Context, widget: AmeWidget, done: () -> Unit) = painter.execute {
    synchronized(waiting) { waiting.removeAll { it.javaClass == widget.javaClass } }
    try {
      val manager = AppWidgetManager.getInstance(context)
      for (id in manager.getAppWidgetIds(ComponentName(context, widget.javaClass))) {
        val options = manager.getAppWidgetOptions(id)
        @Suppress("DEPRECATION") val sizes = if (Build.VERSION.SDK_INT >= 31) options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES) else null
        val views = if (!sizes.isNullOrEmpty() && Build.VERSION.SDK_INT >= 31) RemoteViews(sizes.distinct().take(2).associateWith { widget.draw(context, it.width.toInt(), it.height.toInt()) })
        else widget.draw(context, options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250), options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110))
        manager.updateAppWidget(id, views)
      }
    } catch (e: RuntimeException) { // the music must not stop because of a widget
      Log.e("Ame", "could not draw ${widget.javaClass.simpleName}", e)
    } finally {
      done()
    }
  }

  /** Android 15 and later show the member's own covers in the list of widgets. */
  private fun preview(context: Context) {
    if (Build.VERSION.SDK_INT < 35 || previewed) return
    previewed = true
    painter.execute {
      val manager = AppWidgetManager.getInstance(context)
      for (widget in all) {
        val (width, height) = if (widget is MiniWidget) 150 to 150 else if (widget is PlayerWidget || widget is LyricsWidget) 300 to 130 else 300 to 230
        try {
          manager.setWidgetPreview(ComponentName(context, widget.javaClass), AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN, widget.draw(context, width, height))
        } catch (e: RuntimeException) {
          Log.e("Ame", "no preview for ${widget.javaClass.simpleName}", e)
        }
      }
    }
  }
}

// ---- Shared pieces ---------------------------------------------------------

/** The site's colours, see :root in public/style.css. */
private class Look(now: State.Now?) {
  private val hue = now?.hue ?: 212f
  private val chroma = now?.chroma ?: 1f
  private fun hsl(saturation: Float, lightness: Float) = ColorUtils.HSLToColor(floatArrayOf(hue, saturation * chroma, lightness))
  val obi = hsl(.58f, .72f)
  val ink = hsl(.45f, .11f)
  val base = hsl(.07f, .14f)
}

private fun Context.px(dp: Int) = (dp * resources.displayMetrics.density).toInt()

/** The strip with its words from top to bottom: Japanese upright, Latin turned. */
private fun RemoteViews.obi(context: Context, words: String, look: Look) {
  val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = look.ink
    textSize = context.px(12).toFloat()
    typeface = Typeface.create("sans-serif", Typeface.BOLD)
    textAlign = Paint.Align.CENTER
  }
  val step = paint.textSize * 1.12f
  val latin = words.all { it.code < 128 }
  val length = if (latin) paint.measureText(words) else step * words.length
  val bitmap = createBitmap((paint.textSize * 1.5f).toInt(), length.toInt() + 2)
  Canvas(bitmap).apply {
    if (latin) {
      rotate(90f, 0f, 0f)
      paint.textAlign = Paint.Align.LEFT
      drawText(words, 0f, -bitmap.width / 2f + paint.textSize * .36f, paint)
    } else words.forEachIndexed { i, c -> drawText(c.toString(), bitmap.width / 2f, step * i + paint.textSize * .92f, paint) }
  }
  setInt(R.id.root, "setBackgroundColor", look.base)
  setInt(R.id.obi, "setBackgroundColor", look.obi)
  setImageViewBitmap(R.id.obi, bitmap)
  setContentDescription(R.id.obi, words)
  setOnClickPendingIntent(R.id.obi, AmeService.openApp(context))
}

private fun RemoteViews.cover(context: Context, id: Int, art: String?, side: Int) {
  val bitmap = Covers.get(context, art, side)
  if (bitmap != null) setImageViewBitmap(id, bitmap) else setImageViewResource(id, R.drawable.ame_no_cover)
}

private fun RemoteViews.button(context: Context, id: Int, name: String, value: String = "") = setOnClickPendingIntent(id, AmeService.asking(context, name, value))

private fun RemoteViews.playButton(context: Context, now: State.Now?) {
  val playing = now?.playing == true
  setImageViewResource(R.id.play, if (playing) R.drawable.ame_pause else R.drawable.ame_play)
  setContentDescription(R.id.play, context.getString(if (playing) R.string.ame_pause else R.string.ame_play))
  button(context, R.id.play, "toggle")
}

// ---- The widgets -----------------------------------------------------------

/** The song with its buttons; what comes next when there is room. */
class PlayerWidget : AmeWidget() {
  override val kinds = setOf("now")

  override fun draw(context: Context, width: Int, height: Int): RemoteViews {
    val now = State.now
    val look = Look(now)
    return RemoteViews(context.packageName, if (height < 100) R.layout.widget_player_row else R.layout.widget_player).apply {
      obi(context, if (height < 100) "AME" else "AME Music", look)
      cover(context, R.id.cover, now?.song?.art, 360)
      setTextViewText(R.id.title, now?.song?.title ?: context.getString(R.string.ame_pick_a_song))
      setTextViewText(R.id.artist, now?.song?.artist ?: "")
      playButton(context, now)
      button(context, R.id.next, "next")
      val open: PendingIntent = AmeService.openApp(context)
      setOnClickPendingIntent(R.id.cover, open)
      setOnClickPendingIntent(R.id.words, open)
      if (height < 100) return@apply
      button(context, R.id.previous, "previous")
      button(context, R.id.like, "like")
      setImageViewResource(R.id.like, if (now?.liked == true) R.drawable.ame_liked else R.drawable.ame_like)
      setInt(R.id.like, "setColorFilter", if (now?.liked == true) look.obi else 0xFFB0B2B6.toInt())
      setContentDescription(R.id.like, context.getString(if (now?.liked == true) R.string.ame_unlike else R.string.ame_like))
      setViewVisibility(R.id.like, if (now?.liked == null) View.INVISIBLE else View.VISIBLE)
      removeAllViews(R.id.list)
      val next = now?.next.orEmpty().take(((height - 130) / 48).coerceAtLeast(0))
      setViewVisibility(R.id.list, if (next.isEmpty()) View.GONE else View.VISIBLE)
      next.forEachIndexed { i, song ->
        addView(R.id.list, row(context, null, song.title, song.artist, song.art, AmeService.asking(context, "skip", "${i + 1}")))
      }
    }
  }
}

/** Only the cover, with a play button on it. */
class MiniWidget : AmeWidget() {
  override val kinds = setOf("now")

  override fun draw(context: Context, width: Int, height: Int): RemoteViews {
    val now = State.now
    return RemoteViews(context.packageName, R.layout.widget_mini).apply {
      obi(context, "AME Music", Look(now))
      cover(context, R.id.cover, now?.song?.art, 480)
      setTextViewText(R.id.title, now?.song?.title ?: context.getString(R.string.ame_pick_a_song))
      setOnClickPendingIntent(R.id.cover, AmeService.openApp(context))
      playButton(context, now)
    }
  }
}

/** The line that is being sung, in step with the music. */
class LyricsWidget : AmeWidget() {
  override val kinds = setOf("now", "lyrics")

  override fun draw(context: Context, width: Int, height: Int): RemoteViews {
    val now = State.now
    val lines = State.lyrics
    val at = if (now == null) -1 else State.lineAt(lines, now.position + .05)
    fun words(i: Int) = lines.getOrNull(i)?.text?.ifEmpty { "● ● ●" } ?: "" // an interlude, as on the site
    return RemoteViews(context.packageName, R.layout.widget_lyrics).apply {
      obi(context, "歌詞", Look(now))
      cover(context, R.id.cover, now?.song?.art, 120)
      setTextViewText(R.id.title, listOfNotNull(now?.song?.title, now?.song?.artist?.ifEmpty { null }).joinToString("  "))
      setTextViewText(R.id.line, when {
        now == null -> context.getString(R.string.ame_pick_a_song)
        lines.isEmpty() -> context.getString(R.string.ame_no_lyrics)
        else -> words(at).ifEmpty { "♪" }
      })
      setTextViewText(R.id.then, words(at + 1))
      setTextViewText(R.id.later, words(at + 2))
      setViewVisibility(R.id.later, if (height < 150) View.GONE else View.VISIBLE)
      playButton(context, now)
      setOnClickPendingIntent(R.id.words, AmeService.openApp(context))
    }
  }
}

/** Covers that start playing at a tap: a station, liked songs, playlists, new albums. */
class PicksWidget : AmeWidget() {
  override val kinds = setOf("picks", "now")

  override fun draw(context: Context, width: Int, height: Int): RemoteViews {
    val columns = ((width - 40) / 84).coerceIn(1, 5)
    val rows = ((height - 8) / 104).coerceIn(1, 2)
    return RemoteViews(context.packageName, R.layout.widget_list).apply {
      obi(context, "すぐ聴く", Look(State.now))
      removeAllViews(R.id.list)
      setViewVisibility(R.id.empty, if (State.picks.isEmpty()) View.VISIBLE else View.GONE)
      for (picks in State.picks.take(columns * rows).chunked(columns)) {
        val row = RemoteViews(context.packageName, R.layout.widget_cells)
        for (i in 0 until columns) {
          val pick = picks.getOrNull(i)
          row.addView(R.id.cells, RemoteViews(context.packageName, R.layout.widget_cell).apply {
            if (pick == null) return@apply setViewVisibility(R.id.cell, View.INVISIBLE)
            cover(context, R.id.cover, pick.art, 220)
            setTextViewText(R.id.title, pick.title)
            setContentDescription(R.id.cell, context.getString(R.string.ame_play_this, pick.title))
            button(context, R.id.cell, "go", pick.id)
          })
        }
        addView(R.id.list, row)
      }
    }
  }
}

/** What everybody played most this week. */
class ChartWidget : AmeWidget() {
  override val kinds = setOf("chart", "now")

  override fun draw(context: Context, width: Int, height: Int): RemoteViews =
    RemoteViews(context.packageName, R.layout.widget_list).apply {
      obi(context, "ランキング", Look(State.now))
      removeAllViews(R.id.list)
      setViewVisibility(R.id.empty, if (State.chart.isEmpty()) View.VISIBLE else View.GONE)
      State.chart.take(((height - 8) / 48).coerceIn(1, 10)).forEachIndexed { i, song ->
        addView(R.id.list, row(context, i + 1, song.title, song.artist, song.art, AmeService.asking(context, "go", song.id)))
      }
    }
}

private fun row(context: Context, rank: Int?, title: String, artist: String, art: String?, tap: PendingIntent) =
  RemoteViews(context.packageName, R.layout.widget_song).apply {
    if (rank == null) setViewVisibility(R.id.rank, View.GONE) else setTextViewText(R.id.rank, "$rank")
    cover(context, R.id.cover, art, 112)
    setTextViewText(R.id.title, title)
    setTextViewText(R.id.artist, artist)
    setContentDescription(R.id.cell, context.getString(R.string.ame_play_this, title))
    setOnClickPendingIntent(R.id.cell, tap)
  }
