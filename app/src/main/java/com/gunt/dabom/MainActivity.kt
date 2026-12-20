package com.gunt.dabom

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : Activity() {

    private lateinit var webView: WebView
    private lateinit var titleView: TextView
    private lateinit var backButton: ImageButton
    private lateinit var searchButton: ImageButton
    private lateinit var searchBar: LinearLayout
    private lateinit var searchInput: EditText
    private lateinit var searchCount: TextView

    private var currentUri: Uri? = null
    private var currentName: String = ""
    private var currentMime: String = ""
    private var openedFromOutside = false
    private var inViewer = false

    private val prefs by lazy { getSharedPreferences("dabom", Context.MODE_PRIVATE) }

    private val ink = Color.parseColor("#1F3A5F")
    private val paper = Color.parseColor("#F4F1EA")
    private val line = Color.parseColor("#DDD6C8")
    private val muted = Color.parseColor("#6B7280")

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(paper)
        }

        // Top bar
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(4), 0, dp(4), 0)
            setBackgroundColor(paper)
        }
        backButton = iconButton(R.drawable.ic_back, "뒤로") { goBack() }
        titleView = TextView(this).apply {
            setTextColor(ink)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
            setPadding(dp(12), 0, dp(8), 0)
        }
        searchButton = iconButton(R.drawable.ic_search, "글씨 찾기") { openSearch() }
        topBar.addView(backButton, LinearLayout.LayoutParams(dp(48), dp(48)))
        topBar.addView(titleView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        topBar.addView(searchButton, LinearLayout.LayoutParams(dp(48), dp(48)))
        root.addView(topBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)))

        // Search bar
        searchBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(4), dp(4), dp(8))
            setBackgroundColor(paper)
            visibility = View.GONE
        }
        searchInput = EditText(this).apply {
            hint = "찾을 글씨"
            setSingleLine()
            inputType = InputType.TYPE_CLASS_TEXT
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setTextColor(ink)
            setHintTextColor(muted)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            background = getDrawable(R.drawable.search_field)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: android.text.Editable?) {
                    removeCallbacks(liveSearch)
                    postDelayed(liveSearch, 350)
                }
            })
            setOnEditorActionListener { _, actionId, event ->
                if (actionId == EditorInfo.IME_ACTION_SEARCH ||
                    (event?.keyCode == KeyEvent.KEYCODE_ENTER && event.action == KeyEvent.ACTION_DOWN)
                ) {
                    runSearch(); true
                } else false
            }
        }
        searchCount = TextView(this).apply {
            setTextColor(muted)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setPadding(dp(10), 0, dp(4), 0)
            minWidth = dp(52)
            gravity = Gravity.CENTER
        }
        searchBar.addView(searchInput, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        searchBar.addView(searchCount)
        searchBar.addView(iconButton(R.drawable.ic_up, "이전") { webView.findNext(false) }, LinearLayout.LayoutParams(dp(44), dp(48)))
        searchBar.addView(iconButton(R.drawable.ic_down, "다음") { webView.findNext(true) }, LinearLayout.LayoutParams(dp(44), dp(48)))
        searchBar.addView(iconButton(R.drawable.ic_close, "찾기 닫기") { closeSearch() }, LinearLayout.LayoutParams(dp(44), dp(48)))
        root.addView(searchBar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        root.addView(View(this).apply { setBackgroundColor(line) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1))

        // WebView
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/doc/") { _ -> serveCurrentDocument() }
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(paper)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.builtInZoomControls = true
            settings.displayZoomControls = false
            settings.setSupportZoom(true)
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = false
            settings.textZoom = 100
            addJavascriptInterface(Bridge(), "Dabom")
            setFindListener { active, total, done ->
                if (done) searchCount.text = if (total == 0) "없음" else "${active + 1}/$total"
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    assetLoader.shouldInterceptRequest(request.url)

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    request.url.host != HOST

                override fun onPageFinished(view: WebView, url: String) {
                    if (url.contains("/home.html")) view.clearHistory()
                }

                override fun onScaleChanged(view: WebView, oldScale: Float, newScale: Float) {
                    view.evaluateJavascript("window.onZoom && window.onZoom($newScale)", null)
                }
            }
        }
        root.addView(webView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        }
        setContentView(root)
        applyInsets(root)

        if (!handleIntent(intent)) showHome()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?): Boolean {
        if (intent == null) return false
        val uri: Uri? = when (intent.action) {
            Intent.ACTION_VIEW -> intent.data
            Intent.ACTION_SEND -> if (Build.VERSION.SDK_INT >= 33)
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_STREAM)
            else -> null
        }
        if (uri == null) return false
        openedFromOutside = true
        openDocument(uri, intent.type)
        return true
    }

    private fun showHome() {
        inViewer = false
        currentUri = null
        closeSearch()
        titleView.text = getString(R.string.app_name)
        backButton.visibility = View.GONE
        searchButton.visibility = View.GONE
        titleView.setPadding(dp(16), 0, dp(8), 0)
        webView.loadUrl("https://$HOST/assets/viewer/home.html")
    }

    private fun openDocument(uri: Uri, mimeHint: String?) {
        currentUri = uri
        currentName = queryName(uri)
        currentMime = mimeHint ?: contentResolver.getType(uri) ?: ""
        inViewer = true
        searchInput.setText("")
        searchInput.removeCallbacks(liveSearch)
        closeSearch()
        titleView.text = currentName
        titleView.setPadding(dp(4), 0, dp(8), 0)
        backButton.visibility = View.VISIBLE
        searchButton.visibility = View.VISIBLE
        webView.clearMatches()
        webView.loadUrl("https://$HOST/assets/viewer/view.html?t=${System.currentTimeMillis()}")
    }

    private fun serveCurrentDocument(): WebResourceResponse {
        val uri = currentUri
        return try {
            val stream = if (uri != null) contentResolver.openInputStream(uri) else null
            if (stream == null) WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), null)
            else WebResourceResponse("application/octet-stream", null, 200, "OK", mapOf("Cache-Control" to "no-store"), stream)
        } catch (e: Exception) {
            WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), null)
        }
    }

    private fun queryName(uri: Uri): String {
        try {
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) c.getString(idx)?.let { return it }
                }
            }
        } catch (_: Exception) {
        }
        return uri.lastPathSegment?.substringAfterLast('/') ?: "문서"
    }

    // ---- Search ----
    private fun openSearch() {
        searchBar.visibility = View.VISIBLE
        searchButton.visibility = View.GONE
        searchInput.requestFocus()
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(searchInput, InputMethodManager.SHOW_IMPLICIT)
    }

    private val liveSearch = Runnable {
        val q = searchInput.text.toString().trim()
        if (q.isEmpty()) {
            webView.clearMatches()
            searchCount.text = ""
        } else {
            webView.findAllAsync(q)
        }
    }

    private fun runSearch() {
        val q = searchInput.text.toString().trim()
        if (q.isEmpty()) return
        searchInput.removeCallbacks(liveSearch)
        webView.findAllAsync(q)
        (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(searchInput.windowToken, 0)
    }

    private fun closeSearch() {
        if (!::searchBar.isInitialized) return
        if (searchBar.visibility == View.VISIBLE) {
            (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(searchInput.windowToken, 0)
        }
        searchBar.visibility = View.GONE
        searchCount.text = ""
        webView.clearMatches()
        if (inViewer) searchButton.visibility = View.VISIBLE
    }

    // ---- Navigation ----
    private fun goBack() {
        when {
            searchBar.visibility == View.VISIBLE -> closeSearch()
            inViewer && openedFromOutside -> finish()
            inViewer -> showHome()
            webView.canGoBack() -> webView.goBack()
            else -> finish()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() = goBack()

    // ---- File picker ----
    private fun launchPicker() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, PICKER_TYPES)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        @Suppress("DEPRECATION")
        startActivityForResult(intent, REQ_OPEN)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_OPEN || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
        }
        openedFromOutside = false
        openDocument(uri, null)
        addRecent(uri, currentName)
    }

    // ---- Recents ----
    private fun loadRecents(): JSONArray = try {
        JSONArray(prefs.getString("recents", "[]"))
    } catch (_: Exception) {
        JSONArray()
    }

    private fun addRecent(uri: Uri, name: String) {
        val old = loadRecents()
        val next = JSONArray()
        next.put(JSONObject().put("uri", uri.toString()).put("name", name).put("time", System.currentTimeMillis()))
        for (i in 0 until old.length()) {
            val o = old.getJSONObject(i)
            if (o.optString("uri") != uri.toString() && next.length() < 30) next.put(o)
        }
        prefs.edit().putString("recents", next.toString()).apply()
    }

    private fun removeRecent(uriString: String) {
        val old = loadRecents()
        val next = JSONArray()
        for (i in 0 until old.length()) {
            val o = old.getJSONObject(i)
            if (o.optString("uri") != uriString) next.put(o)
        }
        prefs.edit().putString("recents", next.toString()).apply()
        try {
            contentResolver.releasePersistableUriPermission(Uri.parse(uriString), Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: Exception) {
        }
    }

    inner class Bridge {
        @JavascriptInterface
        fun docInfo(): String = JSONObject()
            .put("name", currentName)
            .put("mime", currentMime)
            .put("url", "https://$HOST/doc/current?t=${System.currentTimeMillis()}")
            .toString()

        @JavascriptInterface
        fun recents(): String = loadRecents().toString()

        @JavascriptInterface
        fun pickFile() = runOnUiThread { launchPicker() }

        @JavascriptInterface
        fun openRecent(uriString: String) = runOnUiThread {
            val uri = Uri.parse(uriString)
            openedFromOutside = false
            openDocument(uri, null)
            addRecent(uri, currentName)
        }

        @JavascriptInterface
        fun forgetRecent(uriString: String) = runOnUiThread { removeRecent(uriString) }
    }

    // ---- Helpers ----
    private fun iconButton(res: Int, desc: String, onClick: () -> Unit) = ImageButton(this).apply {
        setImageResource(res)
        contentDescription = desc
        setColorFilter(ink)
        background = getDrawable(R.drawable.ripple_round)
        setOnClickListener { onClick() }
    }

    private fun applyInsets(root: View) {
        root.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val ime = insets.getInsets(WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
            }
            insets
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val HOST = "appassets.androidplatform.net"
        private const val REQ_OPEN = 7
        private val PICKER_TYPES = arrayOf(
            "application/pdf",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-excel",
            "text/csv", "text/comma-separated-values", "text/plain",
            "application/x-hwp", "application/hwp", "application/haansofthwp", "application/vnd.hancom.hwp",
            "application/x-hwpx", "application/hwp+zip", "application/haansofthwpx", "application/vnd.hancom.hwpx",
            "application/octet-stream", "application/zip",
        )
    }
}
