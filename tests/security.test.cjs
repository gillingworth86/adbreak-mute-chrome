const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const root=path.join(__dirname,".."),read=n=>fs.readFileSync(path.join(root,n),"utf8");
const C=require("../core.js"),manifest=JSON.parse(read("manifest.json"));
const rect=(x,y,w,h)=>({x,y,w,h});
const base=rect(.1,.2,.8,.6),roi=rect(.8,.05,.15,.1);
function image(kind){
  const data=new Uint8ClampedArray(C.WIDTH*C.HEIGHT*4);
  for(let y=0;y<C.HEIGHT;y++)for(let x=0;x<C.WIDTH;x++){
    let value=kind==="blank"?0:kind==="logo"?(x>12&&x<50&&y>7&&y<25?245:30):kind==="altered"?(x>12&&x<50&&y>7&&y<25?220:45):(y%8<4?220:40);
    const i=(y*C.WIDTH+x)*4;data[i]=data[i+1]=data[i+2]=value;data[i+3]=255;
  }
  return data;
}
const profile={name:"Test",mode:"auto",bounds:base,roi,aspect:16/9,fullscreen:false,template:C.template(image("logo"))};
test("least privilege and no network APIs",()=>{
 assert.deepEqual(manifest.permissions,["activeTab","storage","scripting","tabCapture","offscreen"]);
 assert.equal(manifest.host_permissions,undefined);assert.equal(manifest.content_scripts,undefined);
 assert.match(manifest.content_security_policy.extension_pages,/connect-src 'none'/);
 for(const filename of ["background.js","offscreen.js","options.js","popup.js","geometry.js","core.js"]){assert.doesNotMatch(read(filename),/\bfetch\s*\(|XMLHttpRequest|WebSocket|127\.0\.0\.1|MediaRecorder/);}
 assert.equal(manifest.minimum_chrome_version,"116");assert.equal(Object.keys(manifest.commands).length,3);
});
test("logo coordinates follow resized and fullscreen viewport",()=>{
 const absolute=C.mapRect(roi,base),relative=C.relativeRect(absolute,base);
 for(const k of ["x","y","w","h"])assert.ok(Math.abs(relative[k]-roi[k])<1e-9);
 assert.deepEqual(C.mapRect(roi,rect(0,0,1,1)),roi);
 assert.equal(C.relativeRect(rect(0,0,.1,.1),base),null);
});
test("automatic layout validates frame aspect and missing video",()=>{
 assert.deepEqual(C.frameBounds(profile,{bounds:base,aspect:16/9},16/9,false),base);
 assert.equal(C.frameBounds(profile,{bounds:base,aspect:16/9},4/3,false),null);
 assert.equal(C.frameBounds(profile,null,16/9,false),null);
});
test("manual layout rejects fullscreen or aspect changes",()=>{
 const p={...profile,mode:"manual"};
 assert.deepEqual(C.frameBounds(p,null,16/9,false),base);
 assert.equal(C.frameBounds(p,null,16/9,true),null);
 assert.equal(C.frameBounds(p,null,4/3,false),null);
});
test("edge detector matches same logo and distinguishes changed pattern",()=>{
 assert.ok(C.score(image("logo"),profile.template)>.99);
 assert.ok(C.score(image("altered"),profile.template)>.98);
 assert.ok(C.score(image("different"),profile.template)<.66);
 assert.equal(C.score(image("blank"),profile.template),null);
 assert.throws(()=>C.template(image("blank")));
});
test("decision hysteresis, pause, gain and override",()=>{
 const s=C.settings({adVolume:25,absentSamples:3,presentSamples:2});
 let d=C.newDecision();
 for(let i=0;i<2;i++)d=C.decide(d,.2,s);assert.equal(d.ad,false);
 d=C.decide(d,.2,s);assert.equal(d.ad,true);assert.equal(C.targetGain(d,s,false),.25);assert.equal(C.targetGain(d,s,true),1);
 d=C.decide(d,.9,s);assert.equal(d.ad,true);d=C.decide(d,.9,s);assert.equal(d.ad,false);
 assert.deepEqual(C.decide({...d,ad:true},null,s),C.newDecision());
 assert.equal(C.settings({adVolume:-10}).adVolume,0);assert.equal(C.settings({adVolume:120}).adVolume,100);
 assert.equal(C.settings(null).adVolume,0);assert.equal(C.validateProfile(profile),true);
});
test("automatic video geometry accounts for letterboxing",()=>{
 const video={videoWidth:1920,videoHeight:1080,clientWidth:1000,clientHeight:1000,clientLeft:0,clientTop:0,getBoundingClientRect:()=>({left:0,top:0,width:1000,height:1000})};
 const doc={querySelectorAll:s=>s==="video"?[video]:[],fullscreenElement:null,defaultView:{getComputedStyle:()=>({display:"block",visibility:"visible",objectFit:"contain",objectPosition:"50% 50%"})}};
 const ctx=vm.createContext({window:{innerWidth:1000,innerHeight:1000},screen:{height:1200},document:doc});
 vm.runInContext(read("geometry.js"),ctx);const g=vm.runInContext("readVideoGeometry()",ctx);
 assert.equal(g.bounds.x,0);assert.equal(g.bounds.w,1);assert.ok(Math.abs(g.bounds.y-.21875)<.00001);assert.equal(g.bounds.h,.5625);
});
function event(){return {addListener(fn){this.listener=fn;}};}
async function fixture(){
 let local={adbreakConfigV3:{settings:C.DEFAULT_SETTINGS,profile}},session={},offscreen=false;const calls=[];
 let selected={id:7,windowId:2,active:true,url:"https://stream.example/match",mutedInfo:{muted:false},status:"complete"};
 const store=ref=>({get:async key=>({[key]:structuredClone(ref()[key])}),set:async value=>Object.assign(ref(),structuredClone(value)),remove:async key=>{delete ref()[key];}});
 const chrome={
  runtime:{id:"test",getURL:p=>"chrome-extension://test/"+p,getContexts:async()=>offscreen?[{}]:[],sendMessage:async m=>{calls.push(m);return {ok:true,state:{status:"Monitoring",volume:100}};},onMessage:event(),onStartup:event(),onInstalled:event()},
  storage:{local:store(()=>local),session:store(()=>session)},
  tabs:{query:async()=>[selected],get:async()=>selected,captureVisibleTab:async()=>{calls.push("screenshot");return "data:image/jpeg;base64,AAAA";},create:async()=>{calls.push("editor");return {id:8};},onUpdated:event(),onActivated:event(),onRemoved:event()},
  scripting:{executeScript:async args=>{calls.push({geometry:args.target.tabId});return [{result:{bounds:base,aspect:16/9,fullscreen:true}}];}},
  tabCapture:{getMediaStreamId:async args=>{calls.push({capture:args.targetTabId});return "id";}},
  offscreen:{createDocument:async()=>{offscreen=true;},closeDocument:async()=>{offscreen=false;}},
  action:{setBadgeText:async()=>{},setBadgeBackgroundColor:async()=>{},setTitle:async()=>{}},
  commands:{onCommand:event()}
 };
 let uuid=0;const ctx=vm.createContext({chrome,URL,crypto:{randomUUID:()=>uuid++===0?"token":"token-"+uuid},console,structuredClone});
 ctx.importScripts=(...names)=>{for(const n of names)vm.runInContext(read(n),ctx);};
 vm.runInContext(read("background.js"),ctx);
 const run=s=>vm.runInContext(s,ctx);
 return {chrome,run,calls,session,get selected(){return selected;},set selected(t){selected=t;},send:(type,url="popup.html",extra={},tabId)=>new Promise(resolve=>{const accepted=chrome.runtime.onMessage.listener({target:"background",type,...extra},{id:"test",url:"chrome-extension://test/"+url,...(tabId?{tab:{id:tabId}}:{})},resolve);if(!accepted)resolve(null);})};
}
test("monitoring binds stream to selected tab and does not use screenshots",async()=>{
 const f=await fixture();const result=await f.send("TOGGLE");
 assert.equal(result.ok,true);assert.ok(f.calls.some(c=>c.capture===7));assert.ok(!f.calls.includes("screenshot"));
 assert.equal(f.session.adbreakRunV3.tabId,7);assert.equal(f.session.adbreakRunV3.origin,"https://stream.example");
 await f.send("STOP");assert.equal(f.session.adbreakRunV3,undefined);assert.ok(f.calls.some(c=>c.type==="STOP"));
});
test("calibration captures before opening editor and restricts draft to editor",async()=>{
 const f=await fixture();assert.equal((await f.send("CALIBRATE")).ok,true);
 assert.ok(f.calls.indexOf("screenshot")<f.calls.indexOf("editor"));
 assert.equal((await f.send("GET_DRAFT","options.html",{},9)).ok,false);
 const r=await f.send("GET_DRAFT","options.html",{},8);assert.equal(r.ok,true);assert.equal(r.draft.geometry.fullscreen,true);
 await f.send("CANCEL_DRAFT","options.html",{},8);assert.equal(f.session.adbreakDraftV3,undefined);
});
test("navigation or manual tab mute releases session",async()=>{
 const f=await fixture();await f.send("TOGGLE");f.chrome.tabs.onUpdated.listener(7,{status:"loading"});await f.run("queue");assert.equal(f.session.adbreakRunV3,undefined);
 await f.send("TOGGLE");f.chrome.tabs.onUpdated.listener(7,{mutedInfo:{muted:true}});await f.run("queue");assert.equal(f.session.adbreakRunV3,undefined);
});
test("cross-origin geometry and unauthorized senders fail closed",async()=>{
 const f=await fixture();await f.send("TOGGLE");
 assert.equal(await f.send("GEOMETRY","popup.html",{token:"token"}),null);
 assert.equal(await f.send("STATE","debug.html"),null);
 f.selected={...f.selected,url:"https://different.example"};
 assert.equal((await f.send("GEOMETRY","offscreen.html",{token:"token"})).ended,true);
});

test("offscreen media lifecycle, real gain commands and fail-open behavior",async()=>{
 const writes=[],tracks=[{stop(){writes.push("stop-audio");},addEventListener(){}},{stop(){writes.push("stop-video");},addEventListener(){}}];
 const stream={getTracks:()=>tracks,getAudioTracks:()=>[tracks[0]],getVideoTracks:()=>[tracks[1]]};
 const audioParam={value:1,cancelAndHoldAtTime:t=>writes.push(["hold",t]),setValueAtTime:(v,t)=>writes.push(["set",v,t]),linearRampToValueAtTime:(v,t)=>writes.push(["ramp",v,t])};
 class Audio {constructor(){this.state="suspended";this.currentTime=5;this.destination={};}createGain(){return {gain:audioParam,connect:()=>{}};}createMediaStreamSource(){return {connect:gain=>gain};}async resume(){this.state="running";}async close(){this.state="closed";writes.push("close-audio");}}
 const video={videoWidth:1920,videoHeight:1080,readyState:4,play:async()=>{},pause:()=>writes.push("pause"),srcObject:null};
 const document={getElementById:()=>video,createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({data:image("logo")})})})};
 const chrome={runtime:{id:"test",getURL:p=>"chrome-extension://test/"+p,onMessage:event(),sendMessage:async()=>({ok:true,geometry:{bounds:base,aspect:16/9,fullscreen:false}})}};
 const ctx=vm.createContext({chrome,document,AudioContext:Audio,navigator:{mediaDevices:{getUserMedia:async()=>stream}},setTimeout:()=>1,clearTimeout(){},console});
 vm.runInContext(read("core.js"),ctx);vm.runInContext(read("offscreen.js"),ctx);
 ctx.msg={token:"token",streamId:"stream",profile,settings:{adVolume:20,fadeOut:300,fadeIn:500}};
 await vm.runInContext("start(msg)",ctx);
 assert.equal(video.srcObject,stream);
 vm.runInContext("session.decision.ad=true;updateGain(session,C.targetGain(session.decision,session.settings,false))",ctx);
 assert.deepEqual(writes.at(-1),["ramp",.2,5.3]);
 vm.runInContext("session.override=true;updateGain(session,C.targetGain(session.decision,session.settings,true))",ctx);
 assert.deepEqual(writes.at(-1),["ramp",1,5.5]);
 vm.runInContext("resetDecision(session,'Invalid geometry')",ctx);
 assert.deepEqual(writes.at(-1),["set",1,5]);
 await vm.runInContext("stop('token')",ctx);
 assert.equal(video.srcObject,null);
 assert.ok(writes.includes("stop-audio")&&writes.includes("stop-video")&&writes.includes("close-audio"));
});

function layoutSample(rects,width=192,height=108){
 const data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const v=rects.some(r=>x/width>=r.x&&x/width<r.x+r.w&&y/height>=r.y&&y/height<r.y+r.h)?145:0;
  const i=(y*width+x)*4;data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;
 }
 return {data,width,height};
}
test("full-width player with centred 16:9 broadcast maps to the actual picture",()=>{
 const aspect=2048/937,player=rect(0,0,1,674/937);
 const picture=C.containRect(player,16/9,aspect),sample=layoutSample([picture,rect(0,.74,1,.26)]);
 const result=C.resolveAutoBounds({bounds:player,aspect,videoAspect:16/9},aspect,sample,16/9);
 assert.ok(Math.abs(result.bounds.x-420/2048)<.01);
 assert.ok(Math.abs(result.bounds.w-1198/2048)<.01);
 const mapped=C.mapRect(rect(.85,.05,.1,.08),result.bounds);
 assert.ok(mapped.x<.78&&mapped.x>.68);
 // Dark frames retain the previously confirmed picture while video geometry is unchanged.
 const dark=C.resolveAutoBounds({bounds:player,aspect,videoAspect:16/9},aspect,layoutSample([]),16/9,result);
 assert.deepEqual(dark.bounds,result.bounds);
});
test("capture frame with a different aspect and black padding remaps viewport",()=>{
 const cssAspect=2048/937,frameAspect=16/9;
 const viewport=C.containRect(rect(0,0,1,1),cssAspect,frameAspect);
 const player=rect(0,0,1,674/937);
 const picture=C.containRect(player,16/9,cssAspect);
 const framePicture=C.mapRect(picture,viewport);
 const sample=layoutSample([framePicture,C.mapRect(rect(0,.74,1,.26),viewport)]);
 const r=C.resolveAutoBounds({bounds:player,aspect:cssAspect,videoAspect:16/9},frameAspect,sample,16/9);
 assert.ok(Math.abs(r.viewport.y-viewport.y)<.002);
 assert.ok(Math.abs(r.bounds.x-framePicture.x)<.002);
 assert.ok(Math.abs(r.bounds.y-framePicture.y)<.002);
});
test("inaccessible player can infer symmetrical pillarbox bounds from pixels",()=>{
 const aspect=2048/937,picture=C.containRect(rect(0,0,1,674/937),16/9,aspect);
 const r=C.resolveAutoBounds({bounds:null,aspect},aspect,layoutSample([picture,rect(0,.74,1,.26)]),16/9);
 assert.ok(r);
 assert.ok(Math.abs(r.bounds.x-picture.x)<.015);
 assert.ok(Math.abs(r.bounds.h-picture.h)<.02);
 assert.equal(C.resolveAutoBounds({bounds:null,aspect},aspect,layoutSample([rect(0,0,1,1)]),16/9),null);
});

function legacyScore(image,reference){
 const gray=[],edges=[];let maxLuma=0;
 for(let i=0;i<image.length;i+=4){const l=(.299*image[i]+.587*image[i+1]+.114*image[i+2])/255;gray.push(l);maxLuma=Math.max(maxLuma,l);}
 if(maxLuma<.1)return null;
 for(let y=0;y<C.HEIGHT;y++)for(let x=0;x<C.WIDTH;x++){const i=y*C.WIDTH+x;edges.push(x===0||x===C.WIDTH-1||y===0||y===C.HEIGHT-1?0:Math.hypot(gray[i+1]-gray[i-1],gray[i+C.WIDTH]-gray[i-C.WIDTH]));}
 const max=Math.max(...edges);if(max<.025)return 0;let dot=0,a=0,b=0;
 for(let i=0;i<edges.length;i++){const x=reference.edges[i]/255,y=edges[i]/max;dot+=x*y;a+=x*x;b+=y*y;}
 return a&&b?Math.min(1,Math.max(0,dot/Math.sqrt(a*b))):0;
}
test("cached matcher is numerically equivalent to the old score",()=>{
 let seed=1234;const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed>>>24;};
 const match=C.createMatcher(profile.template);
 for(let n=0;n<30;n++){
  const data=new Uint8ClampedArray(C.WIDTH*C.HEIGHT*4);for(let i=0;i<data.length;i+=4){data[i]=random();data[i+1]=random();data[i+2]=random();data[i+3]=255;}
  assert.ok(Math.abs(match(data)-legacyScore(data,profile.template))<1e-12);
 }
 assert.equal(match(image("blank")),null);
 assert.equal(C.createMatcher({edges:[]})(image("logo")),null);
});
test("fast sample loop amortizes geometry work and ignores duplicate frames",async()=>{
 let now=10000,frameNumber=1,geometryCalls=0,pixelReads=0,timers=[];
 const tracks=[{stop(){},addEventListener(){}},{stop(){},addEventListener(){}}];
 const stream={getTracks:()=>tracks,getAudioTracks:()=>[tracks[0]],getVideoTracks:()=>[tracks[1]]};
 const gainParam={value:1,cancelAndHoldAtTime(){},setValueAtTime(){},linearRampToValueAtTime(){}};
 class Audio{constructor(){this.state="suspended";this.currentTime=0;this.destination={};}createGain(){return {gain:gainParam,connect(){}};}createMediaStreamSource(){return {connect:g=>g};}async resume(){this.state="running";}async close(){this.state="closed";}}
 const video={videoWidth:1920,videoHeight:1080,readyState:4,play:async()=>{},pause(){},getVideoPlaybackQuality:()=>({totalVideoFrames:frameNumber}),addEventListener(){}};
 const document={getElementById:()=>video,createElement:()=>({getContext:()=>({drawImage(){},getImageData(x,y,w,h){
   pixelReads++;const data=new Uint8ClampedArray(w*h*4);
   if(w===C.WIDTH&&h===C.HEIGHT+18){data.set(image("different"));for(let y=C.HEIGHT;y<h;y++)for(let x=0;x<32;x++){const k=(y*w+x)*4,v=x%4?220:30;data[k]=data[k+1]=data[k+2]=v;data[k+3]=255;}}
   else data.fill(150);
   return {data};
 }})})};
 const chrome={runtime:{id:"test",getURL:p=>"chrome-extension://test/"+p,onMessage:event(),sendMessage:async()=>{geometryCalls++;return {ok:true,geometry:{bounds:base,aspect:16/9,fullscreen:false}};}}};
 const ctx=vm.createContext({chrome,document,AudioContext:Audio,navigator:{mediaDevices:{getUserMedia:async()=>stream}},Date:{now:()=>now},setTimeout:(fn,delay)=>{timers.push(delay);return timers.length;},clearTimeout(){},console});
 vm.runInContext(read("core.js"),ctx);vm.runInContext(read("offscreen.js"),ctx);
 ctx.msg={token:"token",streamId:"stream",profile,settings:{adVolume:20,absentSamples:3}};
 await vm.runInContext("start(msg)",ctx);
 await vm.runInContext("refreshLayout(session)",ctx);
 assert.equal(geometryCalls,1);
 const initialReads=pixelReads;
 vm.runInContext("tick(session)",ctx);
 const absent=vm.runInContext("session.decision.absent",ctx);
 now+=70;vm.runInContext("tick(session)",ctx);
 assert.equal(vm.runInContext("session.decision.absent",ctx),absent);
 assert.equal(pixelReads-initialReads,1);
 for(let i=0;i<9;i++){frameNumber++;now+=70;vm.runInContext("tick(session)",ctx);}
 assert.equal(geometryCalls,1);
 assert.equal(pixelReads-initialReads,10);
 assert.equal(vm.runInContext("session.target",ctx),.2);
 assert.equal(timers.at(-1),70);
 // Dimension change invalidates prior geometry and restores normal volume.
 video.videoWidth=1280;now+=70;frameNumber++;vm.runInContext("tick(session)",ctx);
 assert.equal(vm.runInContext("session.target",ctx),1);
 await vm.runInContext("stop('token')",ctx);
});

function broadcastFrame(scene,shift=0) {
  const data=new Uint8ClampedArray(C.WIDTH*C.HEIGHT*4);
  for(let y=0;y<C.HEIGHT;y++)for(let x=0;x<C.WIDTH;x++){
    const whiteLogo=x>=4&&x<37&&y>=5&&y<27&&((x%7<3)||y%10<2);
    const xx=x-shift;
    const redMark=(xx>=40&&xx<59&&y>=5&&y<10)||(xx>=44&&xx<59&&y>=10&&y<27&&Math.abs(xx-(58-(y-10)*.7))<3);
    let rgb=scene==="cloud"?[246,246,246]:[55,74,62];
    if((scene==="reference"||scene==="cloud")&&whiteLogo)rgb=[246,246,246];
    if((scene==="reference"||scene==="cloud")&&redMark)rgb=[226,20,38];
    if(scene==="red-field")rgb=[226,20,38];
    if(scene==="wrong-mark"&&x>=9&&x<24&&y>=9&&y<23)rgb=[226,20,38];
    const i=(y*C.WIDTH+x)*4;data[i]=rgb[0];data[i+1]=rgb[1];data[i+2]=rgb[2];data[i+3]=255;
  }
  return data;
}
test("colour anchor survives loss of white logo against cloud",()=>{
 const ref=C.template(broadcastFrame("reference"));
 assert.ok(ref.anchor);assert.equal(C.hueName(ref.anchor.hue),"red");
 const legacy={edges:ref.edges,bright:ref.bright};
 const cloud=broadcastFrame("cloud");
 assert.ok(C.score(cloud,legacy)<.66,"grayscale-only score must fail the cloud case");
 const matcher=C.createMatcher(ref);
 assert.ok(matcher(cloud,.66)>.9);
 assert.equal(matcher.usedColor,true);
 assert.ok(matcher.edgeScore<.66&&matcher.colorScore>.9);
 assert.ok(matcher(broadcastFrame("cloud",1),.66)>.85);
});
test("colour alone is insufficient: reject red fields, wrong shapes and absent anchor",()=>{
 const ref=C.template(broadcastFrame("reference")),matcher=C.createMatcher(ref);
 for(const scene of ["red-field","wrong-mark","no-logo"]){
   const score=matcher(broadcastFrame(scene),.66);
   assert.ok(score<.66,scene+" must not pass");
   assert.equal(matcher.usedColor,false);
 }
});
test("old grayscale templates remain valid and normal match skips colour work",()=>{
 assert.equal(C.template(image("logo")).anchor,undefined);
 assert.equal(C.validateProfile(profile),true);
 const ref=C.template(broadcastFrame("reference")),match=C.createMatcher(ref);
 assert.ok(match(broadcastFrame("reference"),.66)>.99);
 assert.equal(match.colorScore,null);
 assert.equal(match.usedColor,false);
 const invalid={...ref,anchor:{hue:0,indices:[1,1,2]}};
 assert.equal(C.validateProfile({...profile,template:invalid}),false);
});

function legacyColourMatcher(anchor){
  const mask=new Uint8Array(64*32);
  return image=>{
    let count=0;
    for(let i=0,j=0;i<mask.length;i++,j+=4){
      const r=image[j],g=image[j+1],b=image[j+2],max=Math.max(r,g,b),min=Math.min(r,g,b),chroma=max-min;
      let hit=0;
      if(max>=70&&chroma>=44&&chroma/max>=.42){
        let hue=(max===r?(g-b)/chroma:max===g?2+(b-r)/chroma:4+(r-g)/chroma)/6;if(hue<0)hue++;
        const d=Math.abs(hue-anchor.hue);hit=Math.min(d,1-d)<=.07?1:0;
      }
      mask[i]=hit;count+=hit;
    }
    if(!count||count>anchor.indices.length*2.5)return 0;
    let best=0;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      let overlap=0;
      for(const i of anchor.indices){
        const x=i%64+dx,y=Math.floor(i/64)+dy;
        if(x>=0&&x<64&&y>=0&&y<32)overlap+=mask[y*64+x];
      }
      if(overlap>best)best=overlap;
    }
    return 2*best/(anchor.indices.length+count);
  };
}
test("optimized colour scoring is exact for all hue sectors and translations",()=>{
 let seed=1234;
 const rand=()=>{seed=(1664525*seed+1013904223)>>>0;return seed>>>24;};
 const indices=[];for(let y=3;y<25;y++)for(let x=8;x<54;x++)if((x+y)%4<2)indices.push(y*64+x);
 for(let bin=0;bin<24;bin++){
   const anchor={hue:(bin+.5)/24,indices},slow=legacyColourMatcher(anchor),fast=C.createColorMatcher(anchor);
   for(let n=0;n<24;n++){
     const data=new Uint8ClampedArray(64*32*4);for(let i=0;i<data.length;i+=4){data[i]=rand();data[i+1]=rand();data[i+2]=rand();data[i+3]=255;}
     const expected=slow(data);
     assert.equal(fast(data),expected,"exact score at hue "+bin);
     for(const gate of [.8,.9,.95]){
       const result=fast(data,gate);
       assert.equal(result>=gate,expected>=gate,"threshold decision at hue "+bin);
       if(result>=gate)assert.equal(result,expected);
     }
   }
 }
 const reference=C.template(broadcastFrame("reference")).anchor,slow=legacyColourMatcher(reference),fast=C.createColorMatcher(reference);
 for(const scene of ["reference","cloud","red-field","wrong-mark","no-logo"])for(let shift=-1;shift<=1;shift++){
   const data=broadcastFrame(scene,shift),score=slow(data);
   assert.equal(fast(data),score);
   assert.equal(fast(data,.8)>=.8,score>=.8);
 }
});

test("legacy profile migration persists calibration and separates settings",async()=>{
 const f=await fixture();
 await f.chrome.storage.local.set({adbreakConfigV3:{profile,settings:{...C.DEFAULT_SETTINGS,adVolume:42,fadeOut:500,threshold:.81,absentSamples:5}}});
 f.chrome.runtime.onInstalled.listener();await f.run("queue");
 const persisted=(await f.chrome.storage.local.get("adbreakConfigV3")).adbreakConfigV3;
 assert.equal(persisted.version,4);assert.equal(persisted.profiles[0].id,"legacy");
 assert.deepEqual(persisted.profiles[0].profile,profile);assert.equal(persisted.profiles[0].detection.threshold,.81);assert.equal(persisted.audio.adVolume,42);
 const state=await f.send("STATE");
 assert.equal(state.profile.name,"Test");assert.equal(state.activeProfileId,"legacy");assert.equal(state.settings.absentSamples,5);
 assert.equal(state.profile.template,undefined);assert.equal(state.profiles[0].anchorHue,null);
});
test("create, select, rename, recalibrate and delete preserve scoped settings",async()=>{
 const f=await fixture();
 assert.equal((await f.send("SAVE_AUDIO","popup.html",{settings:{adVolume:36,fadeOut:400,fadeIn:700}})).ok,true);
 assert.equal((await f.send("SAVE_DETECTION","popup.html",{profileId:"legacy",settings:{threshold:.8,absentSamples:6,presentSamples:4}})).ok,true);
 assert.equal((await f.send("CALIBRATE","popup.html",{newProfile:true})).ok,true);
 let draft=(await f.send("GET_DRAFT","options.html",{},8)).draft;
 assert.equal(draft.profileId,null);assert.equal(draft.profileName,"Profile 1");
 assert.equal((await f.send("SAVE_PROFILE","options.html",{profile:{...profile,name:"Second"}},8)).ok,true);
 let s=await f.send("STATE"),second=s.activeProfileId;
 assert.notEqual(second,"legacy");assert.equal(s.profiles.length,2);assert.equal(s.settings.threshold,C.DEFAULT_SETTINGS.threshold);assert.equal(s.settings.adVolume,36);
 assert.equal((await f.send("RENAME_PROFILE","popup.html",{profileId:second,name:" test "})).ok,false);
 assert.equal((await f.send("RENAME_PROFILE","popup.html",{profileId:second,name:"Cricket"})).ok,true);
 assert.equal((await f.send("TOGGLE")).ok,true);
 assert.equal(f.session.adbreakRunV3.profileId,second);
 assert.equal((await f.send("SELECT_PROFILE","popup.html",{profileId:"legacy"})).ok,true);
 assert.equal(f.session.adbreakRunV3,undefined);
 s=await f.send("STATE");assert.equal(s.settings.threshold,.8);assert.equal(s.settings.presentSamples,4);assert.equal(s.settings.adVolume,36);
 assert.equal((await f.send("SAVE_DETECTION","popup.html",{profileId:second,settings:{threshold:.3}})).ok,false);
 assert.equal((await f.send("CALIBRATE")).ok,true);
 draft=(await f.send("GET_DRAFT","options.html",{},8)).draft;assert.equal(draft.profileId,"legacy");assert.equal(draft.profileName,"Test");
 assert.equal((await f.send("SAVE_PROFILE","options.html",{profile:{...profile,name:"Original",roi:rect(.7,.1,.1,.1)}},8)).ok,true);
 s=await f.send("STATE");assert.equal(s.activeProfileId,"legacy");assert.equal(s.profile.name,"Original");assert.equal(s.settings.threshold,.8);assert.equal(s.profiles.length,2);
 assert.equal((await f.send("TOGGLE")).ok,true);
 const started=f.calls.filter(c=>c.type==="START").at(-1);
 assert.equal(started.profile.roi.x,.7);assert.equal(started.settings.threshold,.8);
 assert.equal((await f.send("SAVE_AUDIO","popup.html",{settings:{adVolume:22,fadeIn:500,fadeOut:300}})).ok,true);
 const live=f.calls.filter(c=>c.type==="SETTINGS").at(-1);assert.equal(live.settings.adVolume,22);assert.equal(live.settings.threshold,.8);
 assert.equal((await f.send("DELETE_PROFILE","popup.html",{profileId:"legacy"})).ok,true);
 assert.equal(f.session.adbreakRunV3,undefined);
 s=await f.send("STATE");assert.equal(s.activeProfileId,second);assert.equal(s.profile.name,"Cricket");assert.equal(s.settings.threshold,C.DEFAULT_SETTINGS.threshold);assert.equal(s.settings.adVolume,22);
 assert.equal((await f.send("DELETE_PROFILE","popup.html",{profileId:second})).ok,true);
 s=await f.send("STATE");assert.equal(s.activeProfileId,null);assert.equal(s.profile,null);assert.equal(s.profiles.length,0);assert.equal(s.settings.adVolume,22);
 assert.equal((await f.send("TOGGLE")).ok,false);
});
test("deleted calibration cannot be resurrected by a stale editor",async()=>{
 const f=await fixture();await f.send("CALIBRATE");await f.send("DELETE_PROFILE","popup.html",{profileId:"legacy"});
 assert.equal((await f.send("SAVE_PROFILE","options.html",{profile},8)).ok,false);
 assert.equal((await f.send("STATE")).profiles.length,0);
 assert.equal(await f.send("DELETE_PROFILE","options.html",{profileId:"legacy"},8),null);
 assert.equal(await f.send("SAVE_PROFILE","popup.html",{profile}),null);
});
