package live.machan.music

import android.app.PendingIntent
import android.content.*
import android.net.*
import android.os.*
import android.webkit.CookieManager
import androidx.media3.common.*
import androidx.media3.datasource.*
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.*
import org.json.JSONObject
import java.io.IOException

class Playback: MediaSessionService(), Player.Listener {
    companion object { var live:Playback?=null }
    lateinit var player:ExoPlayer
    private lateinit var session:MediaSession
    private val main=Handler(Looper.getMainLooper())
    private var generation=""
    private var owner=""
    private var volume=1f
    private var normalization="standard"
    private val levels=mutableMapOf<String,Pair<Double,Double>>()
    private fun gain(){
        val level=levels[player.currentMediaItem?.mediaId]
        val target=when(normalization){ "off" -> 0; "quiet" -> -23; "loud" -> -14; else -> -18 }
        val db=when {
            target==0 -> 0.0
            level!=null -> minOf(target-level.first,-1.0-level.second,12.0)
            target == -23 -> -9.0
            target == -14 -> -3.0
            else -> -6.0
        }
        player.volume=(volume*Math.pow(10.0,db/20)).coerceIn(0.0,1.0).toFloat()
    }
    private var retries=0
    private var waiting=false
    private var failure=""
    private var serial=0
    private val connectivity by lazy { getSystemService(ConnectivityManager::class.java) }
    private val monitor=object:ConnectivityManager.NetworkCallback(){
        override fun onAvailable(network:Network){ Journal.add("network-available"); main.post { retryNetwork() } }
        override fun onLost(network:Network){ Journal.add("network-lost") }
    }
    private val poll=object:Runnable {
        override fun run(){ report();main.postDelayed(this,750) }
    }
    private val retry=Runnable { retryNetwork() }
    private fun retryNetwork(){
        if(waiting && player.playWhenReady){ waiting=false;player.prepare() }
    }
    private val shuffle=SessionCommand("shuffle",Bundle.EMPTY)
    private val repeat=SessionCommand("repeat",Bundle.EMPTY)
    private val controls=object:MediaSession.Callback {
        override fun onConnect(session:MediaSession,controller:MediaSession.ControllerInfo):MediaSession.ConnectionResult {
            val commands=MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon().add(shuffle).add(repeat).build()
            return MediaSession.ConnectionResult.AcceptedResultBuilder(session).setAvailableSessionCommands(commands).build()
        }
        override fun onCustomCommand(session:MediaSession,controller:MediaSession.ControllerInfo,customCommand:SessionCommand,args:Bundle):com.google.common.util.concurrent.ListenableFuture<SessionResult>{
            val known=customCommand==shuffle || customCommand==repeat
            if(known) Main.publish(JSONObject().put("action",customCommand.customAction))
            return com.google.common.util.concurrent.Futures.immediateFuture(SessionResult(if(known) SessionResult.RESULT_SUCCESS else -6))
        }
    }
    private fun buttons(enabled:Boolean){
        val shuffleIcon=if(enabled) CommandButton.ICON_SHUFFLE_ON else CommandButton.ICON_SHUFFLE_OFF
        val repeatIcon=when(player.repeatMode){
            Player.REPEAT_MODE_ALL -> CommandButton.ICON_REPEAT_ALL
            Player.REPEAT_MODE_ONE -> CommandButton.ICON_REPEAT_ONE
            else -> CommandButton.ICON_REPEAT_OFF
        }
        session.setCustomLayout(listOf(
            CommandButton.Builder(shuffleIcon).setDisplayName("Shuffle").setSessionCommand(shuffle).build(),
            CommandButton.Builder(repeatIcon).setDisplayName("Repeat").setSessionCommand(repeat).build()
        ))
    }
    override fun onCreate(){
        super.onCreate()
        val cookies=CookieManager.getInstance()
        val http=DefaultHttpDataSource.Factory().setConnectTimeoutMs(12000).setReadTimeoutMs(30000)
            .setTransferListener(object:TransferListener{
                override fun onTransferInitializing(s:DataSource,d:DataSpec,n:Boolean){}
                override fun onTransferEnd(s:DataSource,d:DataSpec,n:Boolean){}
                override fun onBytesTransferred(s:DataSource,d:DataSpec,n:Boolean,b:Int){}
                override fun onTransferStart(s:DataSource,d:DataSpec,n:Boolean){
                    if(s.uri?.host!="music.machan.live") return
                    val level=s.responseHeaders.entries.firstOrNull { it.key.equals("x-musike-loudness",true) }?.value?.firstOrNull()?.split(",")
                    if(level?.size==3 && level[0]=="1"){
                        val id=d.uri.pathSegments.getOrNull(2)
                        val lufs=level[1].toDoubleOrNull()
                        val peak=level[2].toDoubleOrNull()
                        if(id!=null && lufs!=null && peak!=null && lufs in -70.0..5.0 && peak in -100.0..20.0)
                            main.post { if(live===this@Playback){ if(levels.size>=200) levels.clear(); levels[id]=lufs to peak;gain() } }
                    }
                    s.responseHeaders.entries.filter { it.key.equals("set-cookie",true) }.flatMap { it.value }.forEach {
                        if(it.startsWith("__Host-musike")){ cookies.setCookie(HOST,it);Journal.add("session-renewed") }
                    }
                }
            })
        val sources=ResolvingDataSource.Factory(DefaultDataSource.Factory(this,http)) { spec ->
            val url=spec.uri.toString()
            if(!url.startsWith("$HOST/api/stream/")) throw IOException("Unexpected source")
            val id=spec.uri.pathSegments[2]
            val local=song(id)
            if(valid(id) && url.endsWith("/audio") && local.isFile) spec.withUri(Uri.fromFile(local))
            else spec.withAdditionalHeaders(mapOf("Cookie" to (cookies.getCookie(HOST) ?: "")))
        }
        player=ExoPlayer.Builder(this).setMediaSourceFactory(DefaultMediaSourceFactory(sources))
            .setAudioAttributes(AudioAttributes.DEFAULT,true).setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK).build()
        player.addListener(this)
        session=MediaSession.Builder(this,player).setCallback(controls).setSessionActivity(PendingIntent.getActivity(this,0,
            Intent(this,Main::class.java),PendingIntent.FLAG_IMMUTABLE)).build()
        // Direct service starts can play before a controller binds via onGetSession.
        addSession(session)
        live=this
        connectivity.registerDefaultNetworkCallback(monitor)
        Main.visible.get()?.connected(this)
        main.post(poll)
    }
    override fun onGetSession(controllerInfo:MediaSession.ControllerInfo)=session
    fun attach(activity:Main){ activity.layoutVideo();report() }
    fun localReady(id:String){ if(player.currentMediaItem?.mediaId==id) retryNetwork() }
    private fun item(t:JSONObject):MediaItem {
        val id=t.getString("id")
        val clip=t.optString("clip")
        require(valid(id))
        val url=if(valid(clip)) "$HOST/api/stream/$clip/video?q="+(if(t.optBoolean("hd")) "hd" else "sd")
            else "$HOST/api/stream/$id/audio"
        val meta=MediaMetadata.Builder().setTitle(t.optString("title")).setArtist(t.optString("artist"))
            .setAlbumTitle(t.optString("album"))
        val art=Uri.parse(t.optString("art"))
        if(art.scheme=="https" && listOf("ytimg.com","googleusercontent.com","ggpht.com").any { art.host?.endsWith(".$it")==true }) meta.setArtworkUri(art)
        return MediaItem.Builder().setUri(url).setMediaId(id).setMediaMetadata(meta.build()).build()
    }
    fun command(j:JSONObject){
        val op=j.optString("op")
        if(op=="stop"){
            generation="";owner="";levels.clear();cancel();player.pause();player.clearMediaItems();player.stop();stopSelf();return
        }
        if(op=="toggle" || op=="seek") Journal.add(op)
        if(op=="load" || op=="queue"){
            val list=j.getJSONArray("list")
            val items=(0 until list.length()).map { item(list.getJSONObject(it)) }
            val index=j.getInt("index")
            require(index in items.indices)
            val edit=op=="queue" && player.currentMediaItem?.mediaId==items[index].mediaId
            generation=j.getString("key")
            owner=j.getString("owner")
            cancel()
            if(edit){
                val i=player.currentMediaItemIndex
                player.replaceMediaItems(i+1,player.mediaItemCount,items.drop(index+1))
                player.replaceMediaItems(0,i,items.take(index))
            }else{
                player.setMediaItems(items,index,j.optLong("ms"))
                player.prepare()
                player.playWhenReady=j.optBoolean("play")
            }
            Journal.add("queue-loaded")
        } else if(j.optString("key")!=generation) return
        when(op){
            "toggle" -> if(player.playWhenReady && player.playbackState!=Player.STATE_ENDED) player.pause() else {
                if(player.playbackState==Player.STATE_ENDED) player.seekToDefaultPosition()
                if(player.playbackState==Player.STATE_IDLE) player.prepare()
                player.play()
            }
            "seek" -> player.seekTo(j.optLong("ms"))
            "load","queue","settings" -> {
                volume=j.optDouble("volume",1.0).toFloat().coerceIn(0f,1f)
                normalization=j.optString("normalization","standard")
                gain()
                player.repeatMode=when(j.optString("repeat")){
                    "one" -> Player.REPEAT_MODE_ONE
                    "all" -> Player.REPEAT_MODE_ALL
                    else -> Player.REPEAT_MODE_OFF
                }
                buttons(j.optBoolean("shuffle"))
            }
        }
        report()
    }
    private fun cancel(){ waiting=false;retries=0;failure="";main.removeCallbacks(retry) }
    override fun onPlayWhenReadyChanged(playWhenReady:Boolean,reason:Int){
        Journal.add("intent=$playWhenReady reason=$reason")
        if(!playWhenReady) cancel()
    }
    override fun onMediaItemTransition(mediaItem:MediaItem?,reason:Int){
        serial++;cancel();gain();Journal.add("transition=$reason")
        Main.visible.get()?.layoutVideo()
    }
    override fun onPlaybackStateChanged(state:Int){
        if(state==Player.STATE_READY) cancel()
        Journal.add("state=$state")
    }
    override fun onEvents(p:Player,events:Player.Events){report()}
    override fun onPlayerError(error:PlaybackException){
        val code=generateSequence<Throwable>(error){it.cause}.filterIsInstance<HttpDataSource.InvalidResponseCodeException>().firstOrNull()?.responseCode
        Journal.add("failure=${error.errorCode} http=${code ?: 0}")
        if(code==401){
            Main.publish(JSONObject().put("expired",true))
            command(JSONObject().put("op","stop"));return
        }
        failure=if(code==403) "Access denied. Check your connection and region or use saved music." else "Playback interrupted. Check your connection or tap Play to retry."
        val key=generation
        val seq=serial
        main.post {
            if(key!=generation || seq!=serial || !player.playWhenReady) return@post
            if(++retries>=2 || code==403){
                val next=(player.currentMediaItemIndex+1 until player.mediaItemCount).firstOrNull { song(player.getMediaItemAt(it).mediaId).exists() }
                if(next!=null){
                    Main.publish(JSONObject().put("skipped",next-player.currentMediaItemIndex))
                    player.seekToDefaultPosition(next);player.prepare();return@post
                }
            }
            waiting=true
            main.removeCallbacks(retry)
            main.postDelayed(retry,if(retries<2) 1800L else 20000L)
            report()
        }
    }
    private fun report(){
        if(Main.visible.get()==null && Main.retained==null) return
        val item=player.currentMediaItem ?: return
        if(generation.isBlank()) return
        Main.publish(JSONObject().put("key",generation).put("owner",owner).put("id",item.mediaId)
            .put("index",player.currentMediaItemIndex).put("serial",serial)
            .put("video",item.localConfiguration?.uri?.path?.endsWith("/video"))
            .put("ms",player.currentPosition).put("length",player.duration.coerceAtLeast(0))
            .put("buffer",player.bufferedPosition).put("playing",player.isPlaying)
            .put("want",player.playWhenReady).put("ended",player.playbackState==Player.STATE_ENDED)
            .put("error",failure))
    }
    override fun onDestroy(){
        live=null;connectivity.unregisterNetworkCallback(monitor)
        main.removeCallbacksAndMessages(null)
        Main.retained?.destroy();Main.retained=null
        session.release();player.release();super.onDestroy()
    }
}
