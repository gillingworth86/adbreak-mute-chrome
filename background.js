// Modified fork: media session broker; no external network access.
importScripts("core.js","geometry.js");
const C=AdbreakCore;
const LOCAL="adbreakConfigV3", RUN="adbreakRunV3", DRAFT="adbreakDraftV3";
const OFFSCREEN=chrome.runtime.getURL("offscreen.html"), POPUP=chrome.runtime.getURL("popup.html"), OPTIONS=chrome.runtime.getURL("options.html");
let queue=Promise.resolve(),epoch=0;
function serialize(fn){const result=queue.then(fn,fn);queue=result.catch(()=>{});return result;}
async function config(){const raw=(await chrome.storage.local.get(LOCAL))[LOCAL]||{};return {settings:C.settings(raw.settings),profile:C.validateProfile(raw.profile)?raw.profile:null};}
async function running(){return (await chrome.storage.session.get(RUN))[RUN]||null;}
async function tab(id){try{return await chrome.tabs.get(id);}catch{return null;}}
function origin(t){try{const u=new URL(t?.url);return ["http:","https:"].includes(u.protocol)?u.origin:null;}catch{return null;}}
async function activeTab(){const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true});return t;}
async function geometry(id){try{const [result]=await chrome.scripting.executeScript({target:{tabId:id},func:readVideoGeometry});return result?.result||null;}catch{return null;}}
async function hasOffscreen(){return (await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[OFFSCREEN]})).length>0;}
async function sendOffscreen(type,payload={}){const result=await chrome.runtime.sendMessage({target:"offscreen",type,...payload});if(!result?.ok)throw Error(result?.error||"Media processing unavailable.");return result;}
async function clearRun(reason="Monitoring stopped."){
  const old=await running();
  await chrome.storage.session.remove(RUN);
  if(await hasOffscreen()){try{await sendOffscreen("STOP",{token:old?.token});}catch{}finally{try{await chrome.offscreen.closeDocument();}catch{}}}
  await chrome.action.setBadgeText({text:""});
  await chrome.action.setTitle({title:"Adbreak Mute"});
  return {status:reason};
}
async function start(t){
  const website=origin(t);
  if(!t?.id||!website||!t.active)throw Error("Open and select an authorized streaming tab.");
  if(t.mutedInfo?.muted)throw Error("Unmute the selected tab before starting.");
  const cfg=await config();if(!cfg.profile)throw Error("Calibrate a logo first.");
  if(await running())await clearRun("Switching monitoring session.");
  const token=crypto.randomUUID();
  const session={token,tabId:t.id,origin:website,override:false};
  let streamId;
  try{
    // User gesture is the toolbar action or Chrome command. Target exactly one tab.
    await chrome.offscreen.createDocument({url:"offscreen.html",reasons:["USER_MEDIA"],justification:"Locally inspect the selected tab video and adjust that tab audio volume."});
    streamId=await chrome.tabCapture.getMediaStreamId({targetTabId:t.id});
    await chrome.storage.session.set({[RUN]:session});
    await sendOffscreen("START",{token,streamId,profile:cfg.profile,settings:cfg.settings});
    await chrome.action.setBadgeText({text:"ON"});
    await chrome.action.setTitle({title:"Adbreak Mute: monitoring"});
    await chrome.action.setBadgeBackgroundColor({color:"#166534"});
  }catch(error){await clearRun();throw Error("Could not start tab capture: "+error.message);}
  return {status:"Monitoring selected tab."};
}
async function toggle(t){const r=await running();return r&&r.tabId===t?.id?clearRun():start(t);}
async function calibrate(t){
  if(!origin(t)||!t?.active)throw Error("Select an authorized HTTP(S) video tab.");
  if(await running())await clearRun();
  const beforeEpoch=epoch;
  const before=await geometry(t.id);
  const live=await tab(t.id);
  if(!live?.active||origin(live)!==origin(t)||epoch!==beforeEpoch)throw Error("Tab changed before capture. Try again.");
  const dataUrl=await chrome.tabs.captureVisibleTab(t.windowId,{format:"jpeg",quality:90});
  const after=await tab(t.id),afterGeometry=await geometry(t.id);
  if(!after?.active||after.windowId!==t.windowId||origin(after)!==origin(t)||epoch!==beforeEpoch)throw Error("Tab changed during capture. Try again.");
  if(before&&afterGeometry&&(before.fullscreen!==afterGeometry.fullscreen||Math.abs(before.aspect/afterGeometry.aspect-1)>.01||JSON.stringify(before.bounds)!==JSON.stringify(afterGeometry.bounds)))throw Error("Video layout changed during capture. Try again.");
  if(!dataUrl?.startsWith("data:image/jpeg;base64,"))throw Error("Invalid screenshot.");
  // Temporary, trusted extension-only session data. Never persisted or transmitted.
  await chrome.storage.session.set({[DRAFT]:{dataUrl,geometry:before,createdAt:Date.now()}});
  const editor=await chrome.tabs.create({url:OPTIONS});
  const draft=(await chrome.storage.session.get(DRAFT))[DRAFT];
  await chrome.storage.session.set({[DRAFT]:{...draft,editorId:editor.id}});
  return {status:"Calibration frame captured."};
}
async function toggleOverride(){const r=await running();if(!r)throw Error("Monitoring is not running.");
  r.override=!r.override;await sendOffscreen("OVERRIDE",{token:r.token,override:r.override});await chrome.storage.session.set({[RUN]:r});
  return {status:r.override?"Manual override: normal volume.":"Automatic audio control resumed."};}
async function state(){
  const cfg=await config(),r=await running();let telemetry=null;
  if(r){try{telemetry=(await sendOffscreen("STATE",{token:r.token})).state;}catch{await clearRun("Media session ended.");}}
  return {...cfg,monitoring:!!r&&!!telemetry,telemetry,override:!!r?.override};
}
async function handle(message,sender){
  switch(message.type){
    case "STATE":return state();
    case "CALIBRATE":return calibrate(await activeTab());
    case "TOGGLE":return toggle(await activeTab());
    case "STOP":return clearRun();
    case "OVERRIDE":return toggleOverride();
    case "SAVE_SETTINGS":{
      const cfg=await config();cfg.settings=C.settings(message.settings);
      await chrome.storage.local.set({[LOCAL]:cfg});const r=await running();
      if(r)await sendOffscreen("SETTINGS",{token:r.token,settings:cfg.settings});return state();
    }
    case "GET_DRAFT":{
      const draft=(await chrome.storage.session.get(DRAFT))[DRAFT];
      if(!draft||draft.editorId!==sender.tab?.id||Date.now()-draft.createdAt>15*60*1000)throw Error("Calibration expired. Capture a new frame.");
      return {draft};
    }
    case "SAVE_PROFILE":{
      const draft=(await chrome.storage.session.get(DRAFT))[DRAFT];
      if(!draft||draft.editorId!==sender.tab?.id||Date.now()-draft.createdAt>15*60*1000||!C.validateProfile(message.profile))throw Error("Invalid or expired calibration.");
      const cfg=await config();cfg.profile=message.profile;await chrome.storage.local.set({[LOCAL]:cfg});
      await chrome.storage.session.remove(DRAFT);return {status:"Logo saved. Return to the stream and start monitoring."};
    }
    case "CANCEL_DRAFT":{const draft=(await chrome.storage.session.get(DRAFT))[DRAFT];if(draft?.editorId===sender.tab?.id)await chrome.storage.session.remove(DRAFT);return {};}
    default:throw Error("Unknown request.");
  }
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id||message?.target!=="background")return false;
  const popup=new Set(["STATE","CALIBRATE","TOGGLE","STOP","OVERRIDE","SAVE_SETTINGS"]);
  const options=new Set(["GET_DRAFT","SAVE_PROFILE","CANCEL_DRAFT"]);
  const offscreen=new Set(["GEOMETRY","ENDED"]);
  const authorized=sender.url===POPUP&&popup.has(message.type)||sender.url===OPTIONS&&options.has(message.type)||sender.url===OFFSCREEN&&offscreen.has(message.type);
  if(!authorized)return false;
  const reply=async()=>{
    if(message.type==="GEOMETRY"){
      const r=await running();if(!r||r.token!==message.token)return {ended:true};
      const t=await tab(r.tabId);
      if(!t||origin(t)!==r.origin||t.mutedInfo?.muted||t.status==="loading")return {ended:true};
      const g=await geometry(r.tabId);const again=await tab(r.tabId);
      if(!again||origin(again)!==r.origin||again.status==="loading"||again.mutedInfo?.muted)return {ended:true};
      return {geometry:g};
    }
    if(message.type==="ENDED"){return serialize(async()=>{const r=await running();if(r?.token===message.token)await clearRun();return {};});}
    return serialize(()=>handle(message,sender));
  };
  reply().then(result=>respond({ok:true,...result}),error=>respond({ok:false,error:error.message}));
  return true;
});
chrome.commands.onCommand.addListener((command,t)=>serialize(async()=>{
  try{if(command==="calibrate")await calibrate(t||await activeTab());else if(command==="toggle-monitor")await toggle(t||await activeTab());else if(command==="toggle-override")await toggleOverride();}
  catch(error){await chrome.action.setBadgeText({text:"ERR"});await chrome.action.setTitle({title:"Adbreak Mute: "+error.message});}
}));
chrome.tabs.onActivated.addListener(()=>{epoch++;});
chrome.tabs.onUpdated.addListener((id,change)=>{
  if(change.url!==undefined||change.status==="loading"){epoch++;serialize(async()=>{const r=await running();if(r?.tabId===id)await clearRun("Navigation ended monitoring.");});}
  if(change.mutedInfo?.muted)serialize(async()=>{const r=await running();if(r?.tabId===id)await clearRun("User muted tab.");});
});
chrome.tabs.onRemoved.addListener(id=>{epoch++;serialize(async()=>{const r=await running();if(r?.tabId===id)await clearRun();const draft=(await chrome.storage.session.get(DRAFT))[DRAFT];if(draft?.editorId===id)await chrome.storage.session.remove(DRAFT);});});
chrome.runtime.onStartup.addListener(()=>serialize(async()=>{await clearRun();await chrome.storage.session.remove(DRAFT);}));
chrome.runtime.onInstalled.addListener(()=>serialize(async()=>{await clearRun();await chrome.storage.session.remove(DRAFT);await chrome.storage.local.remove("appState");}));
