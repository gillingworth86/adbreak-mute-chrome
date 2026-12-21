// Modified fork: settings and local session controls.
const $=id=>document.getElementById(id);
const keys=["adVolume","fadeOut","fadeIn","threshold","absentSamples","presentSamples"];
let initialized=false,busy=false;
async function request(type,extra={}){const r=await chrome.runtime.sendMessage({target:"background",type,...extra});if(!r?.ok)throw Error(r?.error||"Request failed.");return r;}
function render(r){
  if(!initialized){for(const k of keys)$(k).value=r.settings[k];$("volumeValue").textContent=r.settings.adVolume+"%";initialized=true;}
  $("profile").textContent=r.profile?"Logo: "+r.profile.name+" ("+r.profile.mode+")"+(r.profile.template.anchor?" · "+AdbreakCore.hueName(r.profile.template.anchor.hue)+" colour anchor":" · grayscale only"):"No logo calibrated";
  $("toggle").textContent=r.monitoring?"Stop monitoring":"Start monitoring";
  $("toggle").disabled=!r.profile;
  $("session").textContent=r.monitoring?"Monitoring":"Stopped";$("runtime").hidden=!r.monitoring;
  $("score").textContent=Number.isFinite(r.telemetry?.score)?Math.round(r.telemetry.score*100)+"%":"—";
  $("gain").textContent=(r.telemetry?.volume??100)+"%";
  $("override").textContent=r.override?"Resume automatic audio":"Manual override";
  if(r.telemetry?.status)$("status").textContent=r.telemetry.status+(r.telemetry.layoutInfo&&!r.telemetry.status.includes("Viewport")?" "+r.telemetry.layoutInfo:"");
}
async function fetchState(){if(busy)return;try{render(await request("STATE"));}catch(e){$("status").textContent=e.message;}}
async function action(type,extra={}){if(busy)return;busy=true;try{const r=await request(type,extra);if(r.status)$("status").textContent=r.status;render(await request("STATE"));}catch(e){$("status").textContent=e.message;}finally{busy=false;}}
$("calibrate").addEventListener("click",()=>action("CALIBRATE"));
$("toggle").addEventListener("click",()=>action($("session").textContent==="Monitoring"?"STOP":"TOGGLE"));
$("stop").addEventListener("click",()=>action("STOP"));$("override").addEventListener("click",()=>action("OVERRIDE"));
$("adVolume").addEventListener("input",()=>{$("volumeValue").textContent=$("adVolume").value+"%";});
$("settings").addEventListener("submit",e=>{e.preventDefault();action("SAVE_SETTINGS",{settings:Object.fromEntries(keys.map(k=>[k,Number($(k).value)]))});});
fetchState();setInterval(fetchState,1000);
