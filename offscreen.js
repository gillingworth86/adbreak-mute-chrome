// Modified fork: tab-specific video matching and local audio gain, never recording media.
const C=AdbreakCore;
const video=document.getElementById("stream");
const logoCanvas=document.createElement("canvas"),frameCanvas=document.createElement("canvas"),layoutCanvas=document.createElement("canvas");
layoutCanvas.width=192;layoutCanvas.height=108;
const layoutCtx=layoutCanvas.getContext("2d",{willReadFrequently:true});
logoCanvas.width=C.WIDTH;logoCanvas.height=C.HEIGHT;frameCanvas.width=32;frameCanvas.height=18;
const logoCtx=logoCanvas.getContext("2d",{willReadFrequently:true});
const frameCtx=frameCanvas.getContext("2d",{willReadFrequently:true});
let session=null;
const worker=async(type,payload)=>chrome.runtime.sendMessage({target:"background",type,...payload});
function crop(ctx,canvas,bounds){ctx.drawImage(video,bounds.x*video.videoWidth,bounds.y*video.videoHeight,bounds.w*video.videoWidth,bounds.h*video.videoHeight,0,0,canvas.width,canvas.height);return ctx.getImageData(0,0,canvas.width,canvas.height).data;}
function blankFrame(data){
  let min=255,max=0,sum=0;
  for(let i=0;i<data.length;i+=4){const n=(data[i]+data[i+1]+data[i+2])/3;min=Math.min(min,n);max=Math.max(max,n);sum+=n;}
  return max<22||max-min<5||sum/(data.length/4)<4;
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
function resetDecision(s,status){s.decision=C.newDecision();s.score=null;s.status=status;updateGain(s,1,true);}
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
  const s={token:message.token,profile:message.profile,settings:C.settings(message.settings),decision:C.newDecision(),override:false,target:1,score:null,status:"Starting local media stream.",timer:null,stream:null,audio:null,gain:null};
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
    s.timer=setTimeout(()=>tick(s),250);
  }catch(error){await stop(s.token);throw error;}
}
async function tick(s){
  if(session!==s)return;
  try{
    const response=await timeout(worker("GEOMETRY",{token:s.token}),5000);
    if(session!==s)return;
    if(!response?.ok||response.ended){await finish(s,"Selected tab unavailable or navigated.");return;}
    if(s.audio?.state!=="running"){await finish(s,"Audio output stopped.");return;}
    const g=response.geometry;
    if(!video.videoWidth||!video.videoHeight||video.readyState<2){resetDecision(s,"Waiting for video.");return;}
    const aspect=video.videoWidth/video.videoHeight;
    const sample={data:crop(layoutCtx,layoutCanvas,{x:0,y:0,w:1,h:1}),width:layoutCanvas.width,height:layoutCanvas.height};
    const key=JSON.stringify([g?.bounds,g?.aspect,g?.fullscreen,aspect]);
    const previous=s.layoutKey===key?s.layout:null;
    let bounds;
    if(s.profile.mode==="auto"){
      const pictureAspect=s.profile.videoAspect||s.profile.bounds.w*s.profile.aspect/s.profile.bounds.h;
      const layout=C.resolveAutoBounds(g,aspect,sample,pictureAspect,previous);
      if(layout){s.layout=layout;s.layoutKey=key;bounds=layout.bounds;}
    }else bounds=C.frameBounds(s.profile,g,aspect,g?.fullscreen,sample);
    const roi=C.mapRect(s.profile.roi,bounds);
    s.layoutInfo=`Viewport ${g?.width??"?"}×${g?.height??"?"}; capture ${video.videoWidth}×${video.videoHeight}; ${bounds?"picture "+Math.round(bounds.w*100)+"% × "+Math.round(bounds.h*100)+"%":"no mapped picture"}.`;
    if(!roi){resetDecision(s,"Video layout unavailable. "+s.layoutInfo);return;}
    if(blankFrame(crop(frameCtx,frameCanvas,bounds))){resetDecision(s,"Video is blank or protected; normal volume.");return;}
    const data=crop(logoCtx,logoCanvas,roi);
    const match=C.score(data,s.profile.template)??0;
    s.score=match;s.decision=C.decide(s.decision,match,s.settings);
    s.status=s.override?"Manual override: normal volume.":s.decision.ad?"Ad break detected.":"Coverage detected.";
    updateGain(s,C.targetGain(s.decision,s.settings,s.override));
  }catch(error){if(session===s)resetDecision(s,"Capture interrupted: normal volume.");}
  finally{if(session===s)s.timer=setTimeout(()=>tick(s),700);}
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id||sender.tab||(sender.url&&sender.url!==chrome.runtime.getURL("background.js"))||message?.target!=="offscreen")return false;
  const run=async()=>{
    if(message.type==="START"){await start(message);return {};}
    if(message.type==="STOP"){await stop(message.token);return {};}
    const s=session;if(!s||s.token!==message.token)throw Error("No matching media session.");
    switch(message.type){
      case "STATE":return {state:{status:s.status,score:s.score,ad:s.decision.ad,volume:Math.round(s.target*100),layoutInfo:s.layoutInfo||null}};
      case "OVERRIDE":s.override=message.override===true;updateGain(s,C.targetGain(s.decision,s.settings,s.override));return {};
      case "SETTINGS":s.settings=C.settings(message.settings);updateGain(s,C.targetGain(s.decision,s.settings,s.override));return {};
      default:throw Error("Unknown media request.");
    }
  };
  run().then(result=>respond({ok:true,...result}),error=>respond({ok:false,error:error.message}));return true;
});
