// Modified fork: tab-specific video matching and local audio gain, never recording media.
const C=AdbreakCore;
const video=document.getElementById("stream");
const sampleCanvas=document.createElement("canvas"),layoutCanvas=document.createElement("canvas");
layoutCanvas.width=192;layoutCanvas.height=108;
const layoutCtx=layoutCanvas.getContext("2d",{willReadFrequently:true});
sampleCanvas.width=C.WIDTH;sampleCanvas.height=C.HEIGHT+18;
const sampleCtx=sampleCanvas.getContext("2d",{willReadFrequently:true});
const SAMPLE_INTERVAL_MS=70,LAYOUT_INTERVAL_MS=1000,LAYOUT_MAX_AGE_MS=2500,FRAME_MAX_AGE_MS=1500;
let session=null;
const worker=async(type,payload)=>chrome.runtime.sendMessage({target:"background",type,...payload});
function crop(ctx,canvas,bounds){ctx.drawImage(video,bounds.x*video.videoWidth,bounds.y*video.videoHeight,bounds.w*video.videoWidth,bounds.h*video.videoHeight,0,0,canvas.width,canvas.height);return ctx.getImageData(0,0,canvas.width,canvas.height).data;}
// Pack the 64x32 logo and 32x18 blank-frame guard into one canvas readback.
function sampleFrame(bounds,roi){
  const draw=(rect,x,y,w,h)=>sampleCtx.drawImage(video,rect.x*video.videoWidth,rect.y*video.videoHeight,rect.w*video.videoWidth,rect.h*video.videoHeight,x,y,w,h);
  draw(roi,0,0,C.WIDTH,C.HEIGHT);draw(bounds,0,C.HEIGHT,32,18);
  const data=sampleCtx.getImageData(0,0,sampleCanvas.width,sampleCanvas.height).data;
  let min=255,max=0,sum=0;
  for(let y=C.HEIGHT;y<C.HEIGHT+18;y++)for(let x=0;x<32;x++){
    const i=(y*C.WIDTH+x)*4,n=(data[i]+data[i+1]+data[i+2])/3;
    min=Math.min(min,n);max=Math.max(max,n);sum+=n;
  }
  return {blank:max<22||max-min<5||sum/(32*18)<4,logo:data.subarray(0,C.WIDTH*C.HEIGHT*4)};
}
function updateGain(s,target,instant=false){
  if(!s.gain||!s.audio)return;
  if(s.target===target&&!instant)return;
  const now=s.audio.currentTime,p=s.gain.gain;
  if(typeof p.cancelAndHoldAtTime==="function")p.cancelAndHoldAtTime(now);
  else {const value=p.value;p.cancelScheduledValues(now);p.setValueAtTime(value,now);}
  const duration=instant?0:(target<s.target?s.settings.fadeOut:s.settings.fadeIn)/1000;
  if(duration===0)p.setValueAtTime(target,now);else p.linearRampToValueAtTime(target,now+duration);
  s.target=target;
}
function resetDecision(s,status){const changed=s.status!==status||s.target!==1;s.decision=C.newDecision();s.score=null;s.colorScore=null;s.edgeScore=null;s.status=status;if(changed)updateGain(s,1,true);}
async function stop(expectedToken){
  const s=session;
  if(!s||expectedToken&&s.token!==expectedToken)return;
  session=null;clearTimeout(s.timer);
  try{updateGain(s,1,true);}catch{}
  for(const track of s.stream?.getTracks()||[])track.stop();
  video.pause();video.srcObject=null;
  if(s.audio&&s.audio.state!=="closed"){try{await s.audio.close();}catch{}}
}
function timeout(p,ms){let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Media startup timed out.")),ms);})]).finally(()=>clearTimeout(timer));}
async function finish(s,reason){
  if(session!==s)return;
  await stop(s.token);
  try{await worker("ENDED",{token:s.token,reason});}catch{}
}
async function start(message){
  if(session)await stop();
  if(!C.validateProfile(message.profile))throw Error("Invalid logo profile.");
  const s={token:message.token,profile:message.profile,settings:C.settings(message.settings),matcher:C.createMatcher(message.profile.template),decision:C.newDecision(),override:false,target:1,score:null,status:"Starting local media stream.",timer:null,stream:null,audio:null,gain:null,layout:null,bounds:null,roi:null,layoutGeneration:0,lastLayoutRequest:-Infinity,lastLayoutAt:-Infinity,lastFrameAt:Date.now(),lastFrameKey:null,refreshing:false};
  session=s;
  try{
    const constraints={mandatory:{chromeMediaSource:"tab",chromeMediaSourceId:message.streamId}};
    const pending=navigator.mediaDevices.getUserMedia({audio:constraints,video:constraints});
    pending.then(stream=>{if(session!==s)for(const track of stream.getTracks())track.stop();},()=>{});
    s.stream=await timeout(pending,8000);
    if(session!==s){for(const track of s.stream.getTracks())track.stop();throw Error("Capture cancelled.");}
    if(!s.stream.getAudioTracks().length||!s.stream.getVideoTracks().length)throw Error("Selected tab audio/video unavailable.");
    for(const track of s.stream.getTracks())track.addEventListener("ended",()=>finish(s,"Capture ended."),{once:true});
    s.audio=new AudioContext();
    s.gain=s.audio.createGain();s.gain.gain.value=1;
    s.audio.createMediaStreamSource(s.stream).connect(s.gain).connect(s.audio.destination);
    await timeout(s.audio.resume(),4000);
    if(s.audio.state!=="running")throw Error("Audio playback unavailable.");
    video.srcObject=s.stream;video.muted=true;
    await timeout(video.play(),4000);
    s.status="Waiting for video frames.";
    s.timer=setTimeout(()=>tick(s),0);
  }catch(error){await stop(s.token);throw error;}
}
function dimensions(){return video.videoWidth+"x"+video.videoHeight;}
function invalidateLayout(s,status){
  s.layoutGeneration++;s.bounds=null;s.roi=null;s.layout=null;s.layoutKey=null;s.lastLayoutRequest=-Infinity;s.lastLayoutAt=-Infinity;
  s.lastFrameKey=null;resetDecision(s,status);
}
video.addEventListener?.("resize",()=>{if(session)invalidateLayout(session,"Video resized; refreshing layout.");});
function rectChanged(a,b){return !a||!b||["x","y","w","h"].some(k=>Math.abs(a[k]-b[k])>.012);}
async function refreshLayout(s){
  if(session!==s||s.refreshing)return;
  s.refreshing=true;s.lastLayoutRequest=Date.now();
  const generation=s.layoutGeneration;
  try{
    const response=await timeout(worker("GEOMETRY",{token:s.token}),2000);
    if(session!==s||generation!==s.layoutGeneration)return;
    if(!response?.ok||response.ended){await finish(s,"Selected tab unavailable or navigated.");return;}
    const g=response.geometry;
    if(!video.videoWidth||!video.videoHeight||video.readyState<2){resetDecision(s,"Waiting for video.");return;}
    const aspect=video.videoWidth/video.videoHeight;
    const sample={data:crop(layoutCtx,layoutCanvas,{x:0,y:0,w:1,h:1}),width:layoutCanvas.width,height:layoutCanvas.height};
    const key=JSON.stringify([g?.bounds,g?.aspect,g?.fullscreen,aspect]);
    const previous=s.layoutKey===key?s.layout:null;
    const previousKey=s.layoutKey;
    let bounds;
    if(s.profile.mode==="auto"){
      const pictureAspect=s.profile.videoAspect||s.profile.bounds.w*s.profile.aspect/s.profile.bounds.h;
      const layout=C.resolveAutoBounds(g,aspect,sample,pictureAspect,previous);
      if(layout){s.layout=layout;s.layoutKey=key;bounds=layout.bounds;}
    }else bounds=C.frameBounds(s.profile,g,aspect,g?.fullscreen,sample);
    // Suppress one-pixel jitter in pixel-inferred bounds.
    if(bounds&&s.bounds&&previousKey===key&&s.layout?.geometryKey==="pixel-inferred"&&!rectChanged(s.bounds,bounds))bounds=s.bounds;
    const roi=C.mapRect(s.profile.roi,bounds);
    s.layoutInfo=`Viewport ${g?.width??"?"}×${g?.height??"?"}; capture ${video.videoWidth}×${video.videoHeight}; ${bounds?"picture "+Math.round(bounds.w*100)+"% × "+Math.round(bounds.h*100)+"%":"no mapped picture"}.`;
    if(!roi){s.roi=null;s.bounds=null;resetDecision(s,"Video layout unavailable. "+s.layoutInfo);return;}
    if(rectChanged(s.bounds,bounds))resetDecision(s,"Video layout refreshed.");
    s.bounds=bounds;s.roi=roi;s.lastLayoutAt=Date.now();s.frameDimensions=dimensions();
  }catch(error){if(session===s&&generation===s.layoutGeneration){s.bounds=null;s.roi=null;resetDecision(s,"Layout refresh interrupted; normal volume.");}}
  finally{s.refreshing=false;}
}
function frameKey(){
  // Distinct presented frames only: unchanged frames must not advance hysteresis.
  const quality=video.getVideoPlaybackQuality?.();
  if(quality?.totalVideoFrames>0)return "f"+quality.totalVideoFrames;
  return Number.isFinite(video.currentTime)?"t"+video.currentTime:null;
}
function tick(s){
  if(session!==s)return;
  const began=Date.now();
  try{
    if(s.audio?.state!=="running"){void finish(s,"Audio output stopped.");return;}
    if(!video.videoWidth||!video.videoHeight||video.readyState<2){resetDecision(s,"Waiting for video.");return;}
    if(s.frameDimensions&&s.frameDimensions!==dimensions()){s.frameDimensions=null;invalidateLayout(s,"Video resized; refreshing layout.");}
    if(!s.refreshing&&began-s.lastLayoutRequest>=LAYOUT_INTERVAL_MS)void refreshLayout(s);
    if(!s.roi||!s.bounds||began-s.lastLayoutAt>LAYOUT_MAX_AGE_MS){resetDecision(s,s.layoutInfo?"Waiting for fresh video layout. "+s.layoutInfo:"Waiting for video layout.");return;}
    const key=frameKey();
    if(key!==null&&key===s.lastFrameKey){
      if(began-s.lastFrameAt>FRAME_MAX_AGE_MS)resetDecision(s,"Video frames stalled; normal volume.");
      return;
    }
    s.lastFrameKey=key;s.lastFrameAt=began;
    // Keep the blank/protected-frame guard and existing match threshold.
    const frame=sampleFrame(s.bounds,s.roi);
    if(frame.blank){resetDecision(s,"Video is blank or protected; normal volume.");return;}
    const match=s.matcher(frame.logo,s.settings.threshold)??0;
    s.edgeScore=s.matcher.edgeScore;s.colorScore=s.matcher.colorScore;
    s.score=match;s.decision=C.decide(s.decision,match,s.settings);
    s.status=s.override?"Manual override: normal volume.":s.decision.ad?"Ad break detected.":s.matcher.usedColor?"Coverage detected (colour anchor).":"Coverage detected.";
    updateGain(s,C.targetGain(s.decision,s.settings,s.override));
  }catch(error){if(session===s)resetDecision(s,"Capture interrupted: normal volume.");}
  finally{if(session===s)s.timer=setTimeout(()=>tick(s),Math.max(0,SAMPLE_INTERVAL_MS-(Date.now()-began)));}
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id||sender.tab||(sender.url&&sender.url!==chrome.runtime.getURL("background.js"))||message?.target!=="offscreen")return false;
  const run=async()=>{
    if(message.type==="START"){await start(message);return {};}
    if(message.type==="STOP"){await stop(message.token);return {};}
    const s=session;if(!s||s.token!==message.token)throw Error("No matching media session.");
    switch(message.type){
      case "STATE":return {state:{status:s.status,score:s.score,edgeScore:s.edgeScore??null,colorScore:s.colorScore??null,ad:s.decision.ad,volume:Math.round(s.target*100),layoutInfo:s.layoutInfo||null}};
      case "OVERRIDE":s.override=message.override===true;updateGain(s,C.targetGain(s.decision,s.settings,s.override));return {};
      case "SETTINGS":s.settings=C.settings(message.settings);updateGain(s,C.targetGain(s.decision,s.settings,s.override));return {};
      default:throw Error("Unknown media request.");
    }
  };
  run().then(result=>respond({ok:true,...result}),error=>respond({ok:false,error:error.message}));return true;
});
