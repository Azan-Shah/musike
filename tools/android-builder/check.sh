#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../server"
fixture=$(mktemp ./native-XXXXXXXX.test.ts)
trap 'rm -f "$fixture"' EXIT
# Reuse the browser harness from this fork without modifying the server.
sed '/^test("/,$d' test/player-lifecycle.test.ts | sed '
s/__musikeHarness: h, window:/FileReader: class {readAsDataURL(b:any){b.arrayBuffer().then((v:any)=>{this.result="data:,"+Buffer.from(v).toString("base64");this.onload()})}}, MusikeAndroid: {postMessage: (m:string) => (h.native ??= []).push(JSON.parse(m))}, __musikeHarness: h, window:/
s/useSession={getState/useSession={subscribe:()=>{},getState/
s/class Media extends EventTarget {/class Media extends EventTarget { getBoundingClientRect(){return {left:0,top:0,width:0,height:0}}/
' > "$fixture"
cat >> "$fixture" <<'TEST'
test("native output owns the queue, transport and track transitions",async()=>{
 const f=await harness(); const p=()=>f.player.getState();
 try {
  sessionStorage.setItem("musike:user","fixture");
  p().setAutoRadio(false); p().playList([track(1),track(2)],0); await tick();
  const commands=f.h.native;
  const load=commands.find((x:any)=>x.op==="load");
  assert.deepEqual(load.list.map((x:any)=>x.id),[track(1).id,track(2).id]);
  assert.equal(f.h.plays,0); assert.equal(f.h.handlers.size,0);
  const report=(key:string,owner="fixture")=>f.browser.dispatchEvent(new CustomEvent("musike-native",{detail:{
    key,owner,id:track(2).id,index:1,serial:2,playing:true,want:true,ms:9000,length:180000,buffer:11000
  }}));
  report("obsolete"); report(load.key,"other"); assert.equal(p().index,0);
  report(load.key); assert.equal(p().position,9);assert.equal(p().index,1);assert.equal(p().status,"playing");
  p().seek(21);assert.equal(commands.at(-1).ms,21000);
  p().toggle();assert.equal(commands.at(-1).op,"toggle");
  p().suspendOutput();assert.equal(commands.at(-1).op,"stop");
 } finally { await f.cleanup(); }
});
test("Android keeps manual songs, clears recent songs and isolates account data", async()=>{
 const f=await harness();
 try {
  await import("fake-indexeddb/auto");
  const db=await import("../web/src/lib/offlineStore.ts");
  f.browser.dispatchEvent(new CustomEvent("musike-native",{detail:{free:9*1024**3}}));
  const body=new Blob(["fixture"],{type:"audio/mp4"});
  await db.offlineSettings("first",{name:"A",enabled:true});
  await db.saveOfflineAudio("first",track(1),body,1,true);
  await db.saveOfflineAudio("first",track(2),body,2,false);
  await db.purgeOfflineOwner("first");
  await db.claimDeviceDownloads("second");
  assert.equal((await db.offlineSummary("first")).entries.length,0);
  const second=await db.offlineSummary("second");
  assert.deepEqual(second.entries.map(t=>t.id),[track(1).id]);
  assert.equal(second.settings.name,"");
  await tick(); assert.ok(f.h.native.some((x:any)=>x.op==="chunk" && x.keep && x.last));
  assert.equal((await db.readOfflineAudio("second",track(1).id))?.size,body.size);
 } finally { await f.cleanup(); }
});
TEST
node --import tsx --test "$fixture"
