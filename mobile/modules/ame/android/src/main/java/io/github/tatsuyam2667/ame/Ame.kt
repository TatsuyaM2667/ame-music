package io.github.tatsuyam2667.ame

import android.annotation.SuppressLint
import android.app.Activity
import android.app.SearchManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.webkit.UserAgentMetadata
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File

private const val APPLE = "https://music.apple.com"

/**
 * The two pages behind the app: AME Music's site, and Apple Music's web player for songs we do not own. They belong to
 * the process and not to the window, so music goes on without one and a widget can start it.
 * Everything here runs on the main thread.
 */
@SuppressLint("StaticFieldLeak") // the pages hold the application, and the activity only while it shows them
object Ame {
  val main = Handler(Looper.getMainLooper())
  private lateinit var app: Context
  private lateinit var home: String
  private var site: WebView? = null
  private var apple: WebView? = null
  private var view: AmeView? = null
  private var sheet: LinearLayout? = null
  private var ready = false
  private var failed = false // the site could not be reached
  private val held = mutableListOf<Pair<String, String>>() // what widgets asked for before the page was ready
  private var report = "" // the last word from Apple Music's page
  private var files: ValueCallback<Array<Uri>>? = null

  fun init(context: Context) {
    if (::app.isInitialized) return
    app = context.applicationContext
    home = app.getString(R.string.ame_site)
    State.load(app)
    val usual = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      runCatching { File(app.filesDir, "crash.txt").writeText(Log.getStackTraceString(error).take(6000)) }
      usual?.uncaughtException(thread, error)
    }
  }

  // ---- A record of what went wrong, for the user to copy --------------------

  private val notes = ArrayDeque<String>()

  /** Addresses lose what follows "?": it can name an account or carry a token. */
  private fun note(text: String) {
    if (notes.size == 60) notes.removeFirst()
    notes += text.replace(Regex("[?#]\\S*"), "").take(300)
  }

  private fun copyNotes() {
    val crash = File(app.filesDir, "crash.txt").takeIf { it.exists() }?.readText() ?: ""
    val about = "AME Music ${app.packageManager.getPackageInfo(app.packageName, 0).versionName}, Android ${Build.VERSION.RELEASE}, " +
      "${Build.MODEL}, WebView ${WebViewCompat.getCurrentWebViewPackage(app)?.versionName}"
    val text = listOf(about, notes.joinToString("\n"), crash).filter { it.isNotEmpty() }.joinToString("\n\n")
    app.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("AME Music", text))
    Toast.makeText(app, R.string.ame_copied, Toast.LENGTH_SHORT).show()
  }

  // ---- The window ---------------------------------------------------------

  fun attach(to: AmeView) {
    init(to.context)
    view?.let(::detach)
    view = to
    show(sitePage(), to.frame)
    apple?.let { hideApple() }
  }

  fun detach(from: AmeView) {
    if (view !== from) return
    closeSheet()
    for (page in listOfNotNull(site, apple)) leave(page)
    view = null
    CookieManager.getInstance().flush()
  }

  private fun leave(page: WebView) {
    (page.parent as? ViewGroup)?.removeView(page)
    (page.context as MutableContextWrapper).baseContext = app
  }

  private fun show(page: WebView, parent: ViewGroup) {
    leave(page)
    view?.activity?.let { (page.context as MutableContextWrapper).baseContext = it } // for menus and dialogs
    parent.addView(page, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
  }

  /** The back button. Answers false when there is nothing to go back to. */
  fun back(done: (Boolean) -> Unit) = main.post {
    if (sheet != null) {
      hideApple()
      return@post done(true)
    }
    val page = site ?: return@post done(false)
    page.evaluateJavascript("Boolean(globalThis.ameBack?.())") { closed ->
      if (closed != "true" && page.canGoBack()) page.goBack() else return@evaluateJavascript done(closed == "true")
      done(true)
    }
  }

  // ---- AME Music ----------------------------------------------------------

  private fun sitePage() = site ?: page(home, "ame-phone.js").also {
    site = it
    it.webChromeClient = SiteChrome()
    load()
  }

  private fun load() {
    ready = false
    failed = false
    site?.loadUrl(home)
  }

  /** Has the page do something, see DO in public/phone.js. Starts the page when nothing runs yet. */
  fun ask(name: String, value: String = "") {
    val page = sitePage()
    if (failed) load()
    if (!ready) {
      held.removeAll { it.first == name }
      held += name to value
      return
    }
    page.evaluateJavascript("ameDo(${JSONObject.quote(name)}, ${JSONObject.quote(value)})", null)
  }

  private fun fromSite(message: String) {
    val kind = message.substringBefore(' ')
    val rest = message.substringAfter(' ', "")
    when (kind) {
      "hello" -> { // the page starts, maybe again
        ready = false
        tellReport()
      }
      "web" -> if (apple != null || rest.startsWith("Open ")) command(rest)
      "apple" -> showApple()
      "log" -> copyNotes()
      "outside" -> playOutside(JSONObject(rest))
      "ready" -> {
        ready = true
        for ((name, value) in held.toList()) ask(name, value)
        held.clear()
      }
      "now", "lyrics", "picks", "chart" -> {
        State.save(app, kind, rest)
        if (kind == "now" || kind == "lyrics") AmeService.changed(app)
        Widgets.update(app, kind)
      }
    }
  }

  /** Hands a song to Spotify's or Apple Music's own app. Without the app its web page opens. */
  private fun playOutside(song: JSONObject) {
    val title = song.getString("title")
    val artist = song.getString("artist")
    val page = Uri.parse(song.getString("url"))
    val intents = listOf(
      if (song.getString("app") == "spotify") Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH).setPackage("com.spotify.music")
        .putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/audio").putExtra(MediaStore.EXTRA_MEDIA_TITLE, title)
        .putExtra(MediaStore.EXTRA_MEDIA_ARTIST, artist).putExtra(SearchManager.QUERY, "$title $artist")
      else Intent(Intent.ACTION_VIEW, page).setPackage("com.apple.android.music"),
      Intent(Intent.ACTION_VIEW, page),
    )
    for (intent in intents) try {
      return (view?.activity ?: app).startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (e: ActivityNotFoundException) {
      note("no app for ${intent.action} ${intent.`package`}")
    }
  }

  // ---- Apple Music --------------------------------------------------------

  private fun applePage() = apple ?: page(APPLE, "apple.js").also {
    apple = it
    CookieManager.getInstance().setAcceptThirdPartyCookies(it, true) // its login is a frame from another address
    it.settings.userAgentString = it.settings.userAgentString.replace("; wv", "").replace(Regex("Version/\\S+ "), "")
    if (WebViewFeature.isFeatureSupported(WebViewFeature.USER_AGENT_METADATA)) { // the same name in both places, or the page sees two browsers
      val now = WebSettingsCompat.getUserAgentMetadata(it.settings)
      val brands = now.brandVersionList.map { b ->
        if (b.brand != "Android WebView") b
        else UserAgentMetadata.BrandVersion.Builder().setBrand("Google Chrome").setMajorVersion(b.majorVersion).setFullVersion(b.fullVersion).build()
      }
      if (brands.isNotEmpty()) WebSettingsCompat.setUserAgentMetadata(it.settings, UserAgentMetadata.Builder(now).setBrandVersionList(brands).build())
    }
    it.webChromeClient = object : WebChromeClient() {
      override fun onConsoleMessage(message: ConsoleMessage): Boolean {
        if (message.messageLevel() >= ConsoleMessage.MessageLevel.WARNING) note("${message.messageLevel()} ${message.message()}")
        return true
      }

      override fun onPermissionRequest(request: PermissionRequest) { // the key that whole songs need
        val drm = PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID
        if (request.origin.host == "music.apple.com" && drm in request.resources) request.grant(arrayOf(drm)) else {
          note("denied ${request.origin.host} ${request.resources.joinToString()}")
          request.deny()
        }
      }
    }
    it.loadUrl("$APPLE/jp/new")
    if (view != null) hideApple()
  }

  /** "<method> <number> <text>", see extension/apple.js. */
  private fun command(text: String) =
    applePage().evaluateJavascript("postMessage({ ameCommand: ${JSONObject.quote(text)} }, location.origin)", null)

  private fun tellReport() =
    site?.evaluateJavascript("dispatchEvent(new CustomEvent('ame-web', { detail: ${JSONObject.quote(report)} }))", null)

  /** Behind the site, where it plays unseen. */
  private fun hideApple() {
    closeSheet()
    val frame = view?.frame ?: return
    val page = apple ?: return
    show(page, frame)
    page.visibility = View.INVISIBLE
    site?.bringToFront()
  }

  private fun closeSheet() {
    val open = sheet ?: return
    sheet = null
    (open.parent as? ViewGroup)?.removeView(open)
  }

  /** In front, to sign in on Apple's own page. */
  private fun showApple() {
    val frame = view?.frame ?: return
    val page = applePage()
    closeSheet()
    val density = app.resources.displayMetrics.density
    val done = TextView(frame.context).apply {
      text = context.getString(R.string.ame_back)
      textSize = 16f
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER_VERTICAL
      minHeight = (52 * density).toInt()
      setPadding((18 * density).toInt(), 0, (18 * density).toInt(), 0)
      isClickable = true
      isFocusable = true
      setOnClickListener { hideApple() }
    }
    val body = FrameLayout(frame.context)
    val open = LinearLayout(frame.context).apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundColor(0xFF212327.toInt())
      addView(done)
      addView(body, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
    }
    show(page, body)
    page.visibility = View.VISIBLE
    frame.addView(open, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    sheet = open
  }

  // ---- Both ---------------------------------------------------------------

  /** `script` is an asset that runs in the page before its own. Only pages from `address` get it and can send messages. */
  @SuppressLint("SetJavaScriptEnabled")
  private fun page(address: String, script: String): WebView {
    val origin = Uri.parse(address).let { "${it.scheme}://${it.authority}" }
    return WebView(MutableContextWrapper(app)).apply {
      setBackgroundColor(0xFF212327.toInt())
      settings.javaScriptEnabled = true
      settings.domStorageEnabled = true
      settings.mediaPlaybackRequiresUserGesture = false // the tap may have been on a widget
      settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
      setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false) // or it is stopped first while unseen
      webViewClient = Client()
      WebViewCompat.addWebMessageListener(this, "ameNative", setOf(origin)) { _, message, _, isMainFrame, _ ->
        val text = message.data
        if (isMainFrame && text != null) if (script == "apple.js") {
          report = text
          tellReport()
        } else fromSite(text)
      }
      val bridge = app.assets.open("ame-phone.js").reader().readText()
      val own = if (script == "apple.js") app.assets.open(script).reader().readText() else ""
      WebViewCompat.addDocumentStartJavaScript(this, "if (window === top) {\n$bridge\n$own\n}", setOf(origin))
    }
  }

  private class Client : WebViewClient() {
    override fun shouldOverrideUrlLoading(page: WebView, request: WebResourceRequest): Boolean {
      if (!request.isForMainFrame) return false
      val host = request.url.host ?: ""
      val inside = if (page === apple) host == "apple.com" || host.endsWith(".apple.com")
      else host == Uri.parse(home).host || (host == "github.com" && page.url != null)
      if (inside && request.url.scheme in listOf("https", "http")) return false
      if (page === apple || request.url.scheme != "https") return true // such as a link into Apple's own app
      try {
        app.startActivity(Intent(Intent.ACTION_VIEW, request.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (e: ActivityNotFoundException) {
        Log.w("Ame", "nothing opens ${request.url.host}")
      }
      return true
    }

    override fun onReceivedHttpError(page: WebView, request: WebResourceRequest, response: WebResourceResponse) =
      note("HTTP ${response.statusCode} ${request.method} ${request.url.host}${request.url.path}")

    override fun onReceivedError(page: WebView, request: WebResourceRequest, error: WebResourceError) {
      note("${error.errorCode} ${error.description} ${request.url.host}${request.url.path}")
      if (!request.isForMainFrame || page !== site) return
      ready = false
      failed = true
      val text = app.getString(R.string.ame_offline)
      val again = app.getString(R.string.ame_again)
      page.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='display:grid;place-content:center;justify-items:center;gap:20px;" +
        "height:90vh;margin:24px;background:#212327;color:#f4f4f4;font:700 17px sans-serif'>$text<a style='padding:12px 20px;background:#f4f4f4;color:#111;text-decoration:none' href='$home'>$again</a>", "text/html", "utf-8", null)
    }

    override fun onRenderProcessGone(page: WebView, detail: RenderProcessGoneDetail): Boolean {
      note("the page of ${if (page === apple) "Apple Music" else "AME Music"} ${if (detail.didCrash()) "crashed" else "was stopped for memory"}")
      leave(page)
      page.destroy()
      if (page === apple) {
        apple = null
        report = ""
        tellReport()
      } else {
        site = null
        view?.let { show(sitePage(), it.frame) }
      }
      return true
    }
  }

  private class SiteChrome : WebChromeClient() {
    private var full: View? = null

    override fun onShowFileChooser(page: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
      val activity: Activity = view?.activity ?: return false
      files?.onReceiveValue(null)
      files = callback
      val choose = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
      params.acceptTypes.filter { '/' in it }.toTypedArray().let { if (it.isNotEmpty()) choose.putExtra(Intent.EXTRA_MIME_TYPES, it) }
      return try {
        @Suppress("DEPRECATION") activity.startActivityForResult(choose, PICK_FILES)
        true
      } catch (e: ActivityNotFoundException) {
        picked(null)
        true
      }
    }

    // A video that fills the screen.
    override fun onShowCustomView(video: View, callback: CustomViewCallback) {
      val frame = view?.frame ?: return callback.onCustomViewHidden()
      full = video
      video.setBackgroundColor(Color.BLACK)
      frame.addView(video, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    }

    override fun onHideCustomView() {
      (full?.parent as? ViewGroup)?.removeView(full)
      full = null
    }
  }

  fun picked(uris: Array<Uri>?) {
    files?.onReceiveValue(uris)
    files = null
  }
}
