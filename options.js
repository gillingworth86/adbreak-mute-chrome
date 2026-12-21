// Modified fork: selectable video and logo rectangles on a previously captured frame.
const C=AdbreakCore,$=id=>document.getElementById(id),canvas=$("image"),ctx=canvas.getContext("2d");
let draft=null,image=null,bounds=null,logo=null,mode="manual",drawing="logo",start=null,preview=null,autoBounds=null;
async function request(type,extra={}){const r=await chrome.runtime.sendMessage({target:"background",type,...extra});if(!r?.ok)throw Error(r?.error||"Request failed.");return r;}
function notice(s){$("message").textContent=s;}
function full(){return {x:0,y:0,w:1,h:1};}
function paint(r,color){if(!r)return;ctx.save();ctx.strokeStyle=color;ctx.lineWidth=Math.max(2,canvas.width/400);ctx.strokeRect(r.x*canvas.width,r.y*canvas.height,r.w*canvas.width,r.h*canvas.height);ctx.restore();}
function draw(){
 if(!image)return;ctx.drawImage(image,0,0,canvas.width,canvas.height);paint(bounds,"#00e096");paint(logo,"#ffb000");paint(preview,drawing==="video"?"#00e096":"#ffb000");
 const rel=C.relativeRect(logo,bounds);
 $("save").disabled=!rel||!$("name").value.trim()||logo.w*image.naturalWidth<8||logo.h*image.naturalHeight<8;
 $("selection").textContent=rel?"Logo selected: "+Math.round(rel.w*100)+"% × "+Math.round(rel.h*100)+"% of video.":logo?"Logo must fit within the video boundary.":"No logo selected.";
}
function point(e){const r=canvas.getBoundingClientRect();return {x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};}
function rect(a,b){return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)};}
canvas.addEventListener("pointerdown",e=>{if(!image)return;start=point(e);canvas.setPointerCapture(e.pointerId);});
canvas.addEventListener("pointermove",e=>{if(!start)return;preview=rect(start,point(e));draw();});
canvas.addEventListener("pointerup",e=>{if(!start)return;const r=rect(start,point(e));start=null;preview=null;if(C.validRect(r)&&r.w*canvas.width>=4&&r.h*canvas.height>=4){if(drawing==="video"){bounds=r;mode="manual";logo=null;drawing="logo";notice("Now drag a rectangle around the logo.");}else{logo=r;}}draw();});
canvas.addEventListener("pointercancel",()=>{start=null;preview=null;draw();});
$("auto").addEventListener("click",()=>{if(!C.validRect(autoBounds))return;bounds=autoBounds;mode="auto";logo=null;drawing="logo";notice("Detected video selected. Draw around the logo.");draw();});
$("manual").addEventListener("click",()=>{drawing="video";notice("Drag across the visible video, excluding browser controls and black bars.");});
$("whole").addEventListener("click",()=>{bounds=full();mode="manual";logo=null;drawing="logo";notice("Entire frame selected. Draw around the logo.");draw();});
$("logo").addEventListener("click",()=>{drawing="logo";notice("Draw a tight rectangle around the logo.");});
$("name").addEventListener("input",draw);
$("cancel").addEventListener("click",async()=>{try{await request("CANCEL_DRAFT");}finally{window.close();}});
$("save").addEventListener("click",async()=>{
  try{
    const roi=C.relativeRect(logo,bounds);if(!roi)throw Error("Draw a valid logo rectangle.");
    const sample=document.createElement("canvas");sample.width=C.WIDTH;sample.height=C.HEIGHT;
    const c=sample.getContext("2d",{willReadFrequently:true});
    c.drawImage(image,logo.x*image.naturalWidth,logo.y*image.naturalHeight,logo.w*image.naturalWidth,logo.h*image.naturalHeight,0,0,C.WIDTH,C.HEIGHT);
    const profile={name:$("name").value.trim(),mode,bounds,roi,aspect:image.naturalWidth/image.naturalHeight,videoAspect:bounds.w*image.naturalWidth/(bounds.h*image.naturalHeight),fullscreen:!!draft.geometry?.fullscreen,template:C.template(c.getImageData(0,0,C.WIDTH,C.HEIGHT).data)};
    if(!C.validateProfile(profile))throw Error("Invalid calibration.");
    if(mode==="manual"&&!draft.geometry)throw Error("Could not determine playback geometry. Capture again from an authorized streaming tab.");
    await request("SAVE_PROFILE",{profile});notice("Saved. Return to your stream and use Alt+Shift+M to start monitoring.");$("save").disabled=true;window.close();
  }catch(e){notice(e.message);}
});
(async()=>{try{
  draft=(await request("GET_DRAFT")).draft;$("name").value=draft.profileName||"Profile 1";document.querySelector("h1").textContent=draft.profileId?"Recalibrate profile":"Create profile";image=new Image();image.src=draft.dataUrl;await image.decode();
  const scale=Math.min(1,1600/image.naturalWidth);canvas.width=Math.round(image.naturalWidth*scale);canvas.height=Math.round(image.naturalHeight*scale);
  const thumbnail=document.createElement("canvas");thumbnail.width=192;thumbnail.height=108;const thumbCtx=thumbnail.getContext("2d",{willReadFrequently:true});thumbCtx.drawImage(image,0,0,192,108);
  autoBounds=C.resolveAutoBounds(draft.geometry,image.naturalWidth/image.naturalHeight,{data:thumbCtx.getImageData(0,0,192,108).data,width:192,height:108})?.bounds;
  const detected=C.validRect(autoBounds);
  $("auto").disabled=!detected;
  $("geometry").textContent=detected?"Detected the video viewport. It can remap across fullscreen and windowed layouts.":"Video element not accessible; draw its bounds manually.";
  bounds=detected?autoBounds:full();mode=detected?"auto":"manual";notice("Draw a tight rectangle around the broadcaster logo.");draw();
}catch(e){notice(e.message);$("auto").disabled=true;$("manual").disabled=true;$("whole").disabled=true;$("logo").disabled=true;}})();
