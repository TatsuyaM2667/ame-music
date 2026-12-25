package io.github.tatsuyam2667.ame

import android.app.Activity
import android.content.Context
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView

const val PICK_FILES = 4765

class AmeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Ame")

    View(AmeView::class) {
      OnViewDestroys { view: AmeView -> Ame.detach(view) }
    }

    AsyncFunction("back") { Ame.back { if (!it) appContext.currentActivity?.moveTaskToBack(true) } }

    OnActivityResult { _, (requestCode, resultCode, data) ->
      if (requestCode == PICK_FILES) Ame.picked(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
    }
  }
}

/** Where the pages show while there is a window. They live on in [Ame] when it closes. */
class AmeView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  val frame = FrameLayout(context)
  val activity: Activity? = appContext.currentActivity

  init {
    // Keeps the pages clear of the system's bars and the keyboard; not every WebView tells a page about them.
    ViewCompat.setOnApplyWindowInsetsListener(frame) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout())
      v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    addView(frame, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    Ame.attach(this)
  }
}
