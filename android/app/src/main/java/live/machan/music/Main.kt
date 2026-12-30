package live.machan.music

import android.Manifest
import android.app.*
import android.content.pm.PackageManager
import android.content.*
import android.content.res.Configuration
import android.net.Uri
import android.os.*
import android.view.*
import android.webkit.*
import android.widget.*
import androidx.webkit.*
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference
import java.util.concurrent.Executors

const val HOST = "https://music.machan.live"
val disk = Executors.newSingleThreadExecutor()
fun Context.song(id:String) = File(filesDir,"track-$id")
fun valid(id:String) = id.matches(Regex("[a-zA-Z0-9_-]{11}"))

object Journal {
    private val lines = ArrayDeque<String>()
    @Synchronized fun add(event:String) {
        if(lines.size>=600) lines.removeFirst()
        lines.addLast("${System.currentTimeMillis()} $event")
    }
    @Synchronized fun export() = lines.joinToString("\n")
}

class Main: Activity() {
    companion object {
        var visible = WeakReference<Main>(null)
        var retained:WebView?=null
        fun publish(value:JSONObject) {
            val target=visible.get()?.page ?: retained ?: return
            target.evaluateJavascript("window.dispatchEvent(new CustomEvent('musike-native',{detail:$value}))",null)
        }
        fun bridge(j:JSONObject) {
            val activity=visible.get()
            if(activity!=null) activity.receive(j)
            else if(j.optString("op") in setOf("stop","queue","load","toggle","seek","settings")) Playback.live?.command(j)
        }
    }
    private val deviceLabel by lazy {
        fun clean(value: String?) = value.orEmpty().replace(Regex("[^\\p{L}\\p{N} ._-]"), "").trim().take(40)
        clean(runCatching {
            android.provider.Settings.Global.getString(contentResolver, android.provider.Settings.Global.DEVICE_NAME)
        }.getOrNull()).ifEmpty { clean(Build.MODEL) }.ifEmpty { "Android" }
    }
    private lateinit var page:WebView
    private lateinit var surface:TextureView
    private lateinit var root:FrameLayout
    private var rect:JSONObject? = null
    private var front = false
    private val pending = ArrayDeque<JSONObject>()
    private val exportCode = 114
    private val notificationCode = 115
    private var lastInsets:android.graphics.Insets? = null

    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            setContentView(TextView(this).apply { text="Update Android System WebView and reopen Musike." })
            return
        }
        visible=WeakReference(this)
        root=FrameLayout(this)
        val restored=retained
        retained=null
        page=restored ?: WebView(MutableContextWrapper(this))
        (page.context as? MutableContextWrapper)?.baseContext=this
        surface=TextureView(this).apply { visibility=View.INVISIBLE }
        root.addView(page)
        root.addView(surface)
        // API 31+ throughout. Give the WebView and video the same safe viewport.
        window.setDecorFitsSystemWindows(false)
        root.setOnApplyWindowInsetsListener { v,i ->
            val bars = WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
            val safe = if (isInPictureInPictureMode) i.getInsets(bars)
                else i.getInsetsIgnoringVisibility(bars)
            val ime = i.getInsets(WindowInsets.Type.ime())
            val b = android.graphics.Insets.max(safe, ime)
            if (lastInsets != b) {
                lastInsets = b
                v.setPadding(b.left,b.top,b.right,b.bottom)
                Journal.add("insets=${b.top},${b.bottom},${b.left},${b.right}")
            }
            WindowInsets.CONSUMED
        }
        setContentView(root)
        root.requestApplyInsets()
        if(restored!=null){
            page.onResume()
            page.evaluateJavascript("window.dispatchEvent(new Event('musike-attach'))",null)
            Playback.live?.attach(this)
            return
        }
        page.settings.apply {
            javaScriptEnabled=true
            domStorageEnabled=true
            allowFileAccess=false
            allowContentAccess=false
            mixedContentMode=WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture=false
        }
        page.webViewClient=LocalClient(applicationContext)
        install(page)
        page.loadUrl("$HOST/")
    }
    override fun onConfigurationChanged(newConfig:Configuration) {
        super.onConfigurationChanged(newConfig)
        if (::root.isInitialized) root.requestApplyInsets()
    }

    private fun requestNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33 || !front || !hasWindowFocus() || isInPictureInPictureMode) return
        val permission = Manifest.permission.POST_NOTIFICATIONS
        val prefs = getPreferences(MODE_PRIVATE)
        if (prefs.getBoolean("notificationsAsked", false)) return
        prefs.edit().putBoolean("notificationsAsked", true).apply()
        if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED &&
            !shouldShowRequestPermissionRationale(permission)) {
            requestPermissions(arrayOf(permission), notificationCode)
        }
    }

    private class LocalClient(val app:Context):WebViewClient(){
            override fun shouldOverrideUrlLoading(v:WebView,r:WebResourceRequest):Boolean {
                if(!r.isForMainFrame) return true
                if(r.url.toString().startsWith("$HOST/") && !r.url.path.orEmpty().startsWith("/api/")) return false
                if(r.url.scheme=="https") runCatching { visible.get()?.startActivity(Intent(Intent.ACTION_VIEW,r.url)) }
                return true
            }
            override fun shouldInterceptRequest(v:WebView,r:WebResourceRequest):WebResourceResponse? {
                val path=r.url.path.orEmpty()
                if(!r.url.toString().startsWith("$HOST/") || path.startsWith("/api/")) {
                    if(!r.isForMainFrame) return null
                    return WebResourceResponse("text/plain","UTF-8",null)
                }
                val file=if(r.isForMainFrame) "index.html" else path.removePrefix("/")
                if(file.contains("..") || file.contains('\\')) return WebResourceResponse("text/plain","UTF-8",null)
                val mime=when(file.substringAfterLast('.')){
                    "js","mjs" -> "application/javascript"
                    "css" -> "text/css"
                    "html" -> "text/html"
                    "woff2" -> "font/woff2"
                    "svg" -> "image/svg+xml"
                    else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.substringAfterLast('.')) ?: "application/octet-stream"
                }
                return try {
                    WebResourceResponse(mime,null,app.assets.open(file)).apply {
                        responseHeaders=mapOf("Cache-Control" to "no-store","Content-Security-Policy" to "script-src 'self' blob: 'sha256-yBBUrfmFeKKl2dG/4MEg3tSNZ7wkrjfAbUxTuEJglsA='; object-src 'none'; frame-src 'none'; base-uri 'none'")
                    }
                } catch(_:Exception){ WebResourceResponse("text/plain","UTF-8",null) }
            }
        }
    private fun install(page:WebView){
        WebViewCompat.addWebMessageListener(page,"MusikeAndroid",setOf(HOST)) { _,message,_,main,_ ->
            if(main) runCatching { bridge(JSONObject(message.data ?: return@addWebMessageListener)) }
                .onFailure { Journal.add("bridge-error") }
        }
    }
    private fun receive(j:JSONObject) {
        when(j.optString("op")){
            "export" -> startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).setType("text/plain")
                .putExtra(Intent.EXTRA_TITLE,"Musike-log.txt"),exportCode)
            "rect" -> { rect=j; layoutVideo() }
            "pip" -> if(surface.isShown) enterPictureInPictureMode(PictureInPictureParams.Builder().build())
            "device" -> emit(JSONObject().put("device", deviceLabel))
            "space" -> emit(JSONObject().put("free",filesDir.usableSpace))
            "chunk","delete","clear" -> writeAudio(j)
            "attach" -> { Playback.live?.attach(this); emit(JSONObject().put("free",filesDir.usableSpace)) }
            else -> {
                val service=Playback.live
                val starting = (j.optString("op") == "load" && j.optBoolean("play")) ||
                    (j.optString("op") == "toggle" && service?.player?.playWhenReady == false)
                if(service!=null) service.command(j)
                else if(j.optString("op")=="load" || pending.isNotEmpty()){
                    pending.add(j)
                    if(pending.size==1) startService(Intent(this,Playback::class.java))
                }
                if (starting) requestNotificationsOnce()
            }
        }
    }
    private fun writeAudio(j:JSONObject) {
        val id=j.optString("id")
        val dir=filesDir
        disk.execute {
            runCatching {
                if(j.optString("op")=="clear"){
                    dir.listFiles()?.filter { it.name.startsWith("track-") && !File(dir,"keep-"+it.name.removePrefix("track-")).exists() }?.forEach { it.delete() }
                    return@execute
                }
                if(!valid(id)) return@execute
                val target=song(id)
                val pin=File(dir,"keep-$id")
                val tmp=File(dir,"part-$id")
                if(j.optString("op")=="delete"){
                    tmp.delete(); target.delete(); pin.delete()
                    return@execute
                }
                if(j.optBoolean("first")) tmp.delete()
                if(tmp.length()>67108864 || dir.usableSpace<j.optLong("reserve")) { tmp.delete(); return@execute }
                tmp.appendBytes(android.util.Base64.decode(j.getString("data"),0))
                if(j.optBoolean("last")){
                    if(tmp.length()==j.getLong("size") && tmp.renameTo(target)){
                        if(j.optBoolean("keep")) pin.createNewFile()
                        runOnUiThread { Playback.live?.localReady(id) }
                    } else tmp.delete()
                }
            }.onFailure { Journal.add("cache-write-failed") }
        }
    }
    fun connected(s:Playback){
        s.attach(this)
        while(pending.isNotEmpty()) s.command(pending.removeFirst())
    }
    fun emit(value:JSONObject){
        if(!isDestroyed && ::page.isInitialized)
            page.evaluateJavascript("window.dispatchEvent(new CustomEvent('musike-native',{detail:$value}))",null)
    }
    fun layoutVideo(){
        val box=rect ?: return
        val p=Playback.live?.player ?: return
        val pip=isInPictureInPictureMode
        val show=front && p.currentMediaItem?.localConfiguration?.uri?.path?.endsWith("/video")==true &&
            (pip || box.optInt("w")>0)
        if(!show){ surface.visibility=View.INVISIBLE; p.clearVideoTextureView(surface); return }
        val scale=resources.displayMetrics.density
        fun px(k:String)=(box.optDouble(k,0.0)*scale).toInt()
        surface.layoutParams=if(pip) FrameLayout.LayoutParams(-1,-1) else
            FrameLayout.LayoutParams(px("w"),px("h")).apply { leftMargin=px("x");topMargin=px("y") }
        surface.visibility=View.VISIBLE
        p.setVideoTextureView(surface)
    }
    override fun onPictureInPictureModeChanged(pip:Boolean,c:Configuration){
        super.onPictureInPictureModeChanged(pip,c)
        if (::root.isInitialized) root.requestApplyInsets()
        layoutVideo()
    }
    override fun onStart(){super.onStart();front=true;layoutVideo()}
    override fun onStop(){front=false;layoutVideo();super.onStop()}
    @Deprecated("Legacy back")
    override fun onBackPressed(){ if(::page.isInitialized && page.canGoBack()) page.goBack() else moveTaskToBack(true) }
    override fun onActivityResult(code:Int,result:Int,data:Intent?){
        super.onActivityResult(code,result,data)
        if(code==exportCode && result==RESULT_OK) data?.data?.let { uri ->
            runCatching { contentResolver.openOutputStream(uri)?.use { it.write(Journal.export().toByteArray()) } }
        }
    }
    override fun onDestroy(){
        if(visible.get()===this) visible.clear()
        if(::page.isInitialized){ Playback.live?.player?.clearVideoTextureView(surface); root.removeView(page)
            if(Playback.live?.player?.playWhenReady==true) {
                (page.context as? MutableContextWrapper)?.baseContext=applicationContext
                retained=page
            } else page.destroy() }
        super.onDestroy()
    }
}
