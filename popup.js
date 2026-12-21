// Modified fork: profile selection and scoped settings.
const $=id=>document.getElementById(id);
const audioKeys=["adVolume","fadeOut","fadeIn"],detectionKeys=["threshold","absentSamples","presentSamples"];
let initialized=false,busy=false,polling=false,generation=0,activeId=null,activeName="",monitoring=false,listKey="",editingId=null;
async function request(type,extra={}){const r=await chrome.runtime.sendMessage({target:"background",type,...extra});if(!r?.ok)throw Error(r?.error||"Request failed.");return r;}
function closeEditors(){$("renameForm").hidden=true;$("deleteConfirm").hidden=true;editingId=null;}
function fill(keys,settings){for(const k of keys)$(k).value=settings[k];}
function values(keys){return Object.fromEntries(keys.map(k=>[k,Number($(k).value)]));}
function render(r,refresh=""){
  const changed=activeId!==r.activeProfileId;
  if(!initialized||refresh==="SAVE_AUDIO"){fill(audioKeys,r.settings);$("volumeValue").textContent=r.settings.adVolume+"%";}
  if(!initialized||changed||refresh==="SAVE_DETECTION")fill(detectionKeys,r.settings);
  if(changed)closeEditors();
  activeId=r.activeProfileId;activeName=r.profile?.name||"";monitoring=r.monitoring;
  const key=JSON.stringify(r.profiles.map(p=>[p.id,p.name]));
  if(key!==listKey){
    listKey=key;$("profileSelect").replaceChildren();
    if(!r.profiles.length){const o=document.createElement("option");o.textContent="No profiles";o.value="";$("profileSelect").append(o);}
    for(const p of r.profiles){const o=document.createElement("option");o.value=p.id;o.textContent=p.name;$("profileSelect").append(o);}
  }
  $("profileSelect").value=activeId||"";$("profileSelect").disabled=!r.profiles.length;
  $("new").disabled=r.profiles.length>=50;
  for(const k of ["calibrate","rename","delete","toggle"])$(k).disabled=!r.profile;
  $("profile").textContent=r.profile?(r.profile.mode==="auto"?"Automatic video bounds":"Manual video bounds")+(r.profile.anchorHue!==null?" · "+AdbreakCore.hueName(r.profile.anchorHue)+" colour anchor":" · grayscale only"):"Create a profile while the broadcaster logo is visible.";
  $("detectionSettings").hidden=!r.profile;$("detectionName").textContent=r.profile?activeName:"";
  $("audioSettings").querySelector("button").disabled=false;
  $("toggle").textContent=monitoring?"Stop monitoring":"Start monitoring";
  $("session").textContent=monitoring?"Monitoring":"Stopped";$("runtime").hidden=!monitoring;
  $("score").textContent=Number.isFinite(r.telemetry?.score)?Math.round(r.telemetry.score*100)+"%":"—";
  $("gain").textContent=(r.telemetry?.volume??100)+"%";
  $("override").textContent=r.override?"Resume automatic audio":"Manual override";
  if(r.telemetry?.status)$("status").textContent=r.telemetry.status+(r.telemetry.layoutInfo&&!r.telemetry.status.includes("Viewport")?" "+r.telemetry.layoutInfo:"");
  initialized=true;
}
async function fetchState(){if(busy||polling)return;polling=true;const g=generation;try{const r=await request("STATE");if(g===generation&&!busy)render(r);}catch(e){if(g===generation&&!busy)$("status").textContent=e.message;}finally{polling=false;}}
async function action(type,extra={}){if(busy)return false;busy=true;generation++;try{const r=await request(type,extra);render(await request("STATE"),type);if(r.status)$("status").textContent=r.status;return true;}catch(e){$("status").textContent=e.message;$("profileSelect").value=activeId||"";return false;}finally{busy=false;}}
$("profileSelect").addEventListener("change",e=>action("SELECT_PROFILE",{profileId:e.target.value}));
$("new").addEventListener("click",()=>action("CALIBRATE",{newProfile:true}));
$("calibrate").addEventListener("click",()=>action("CALIBRATE"));
$("rename").addEventListener("click",()=>{if(!activeId||busy)return;closeEditors();editingId=activeId;$("renameForm").hidden=false;$("newName").value=activeName;$("newName").focus();$("newName").select();});
$("cancelRename").addEventListener("click",closeEditors);
$("renameForm").addEventListener("submit",async e=>{e.preventDefault();if(await action("RENAME_PROFILE",{profileId:editingId,name:$("newName").value}))closeEditors();});
$("delete").addEventListener("click",()=>{if(!activeId||busy)return;closeEditors();editingId=activeId;$("deleteMessage").textContent="Delete "+activeName+" and its calibration?";$("deleteConfirm").hidden=false;});
$("cancelDelete").addEventListener("click",closeEditors);
$("confirmDelete").addEventListener("click",async()=>{if(await action("DELETE_PROFILE",{profileId:editingId}))closeEditors();});
$("toggle").addEventListener("click",()=>action(monitoring?"STOP":"TOGGLE"));
$("override").addEventListener("click",()=>action("OVERRIDE"));
$("adVolume").addEventListener("input",()=>{$("volumeValue").textContent=$("adVolume").value+"%";});
$("audioSettings").addEventListener("submit",e=>{e.preventDefault();action("SAVE_AUDIO",{settings:values(audioKeys)});});
$("detectionSettings").addEventListener("submit",e=>{e.preventDefault();action("SAVE_DETECTION",{profileId:activeId,settings:values(detectionKeys)});});
fetchState();setInterval(fetchState,1000);
