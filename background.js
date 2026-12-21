// Modified fork: media session broker; no external network access.
importScripts("core.js","geometry.js");
const C=AdbreakCore;
const LOCAL="adbreakConfigV3", RUN="adbreakRunV3", DRAFT="adbreakDraftV3";
const OFFSCREEN=chrome.runtime.getURL("offscreen.html"), POPUP=chrome.runtime.getURL("popup.html"), OPTIONS=chrome.runtime.getURL("options.html");
let queue=Promise.resolve(),epoch=0;
function serialize(fn){const result=queue.then(fn,fn);queue=result.catch(()=>{});return result;}
const MAX_PROFILES=50;
function audioSettings(value){const {adVolume,fadeOut,fadeIn}=C.settings(value);return {adVolume,fadeOut,fadeIn};}
function detectionSettings(value){const {threshold,absentSamples,presentSamples}=C.settings(value);return {threshold,absentSamples,presentSamples};}
function selected(cfg){return cfg.profiles.find(p=>p.id===cfg.activeProfileId)||null;}
function effectiveSettings(cfg,entry=selected(cfg)){return {...cfg.audio,...detectionSettings(entry?.detection)};}
function validId(id){return typeof id==="string"&&/^[a-zA-Z0-9_-]{1,80}$/.test(id);}
async function config(){
  const raw=(await chrome.storage.local.get(LOCAL))[LOCAL]||{};
  let profiles=[];
  if(Array.isArray(raw.profiles)){
    const seen=new Set();
    for(const entry of raw.profiles.slice(0,MAX_PROFILES)){
      if(!validId(entry?.id)||seen.has(entry.id)||!C.validateProfile(entry.profile))continue;
      seen.add(entry.id);profiles.push({id:entry.id,profile:entry.profile,detection:detectionSettings(entry.detection)});
    }
  }else if(C.validateProfile(raw.profile)){
    // Stable one-time migration of the old single calibration and its settings.
    profiles=[{id:"legacy",profile:raw.profile,detection:detectionSettings(raw.settings)}];
  }
  const activeProfileId=profiles.some(p=>p.id===raw.activeProfileId)?raw.activeProfileId:profiles[0]?.id??null;
  return {audio:audioSettings(raw.audio||raw.settings),profiles,activeProfileId};
}
async function persist(cfg){await chrome.storage.local.set({[LOCAL]:{version:4,audio:cfg.audio,profiles:cfg.profiles,activeProfileId:cfg.activeProfileId}});}
function cleanName(name,cfg,exceptId=null){
  if(typeof name!=="string"||!name.trim()||name.trim().length>80)throw Error("Enter a profile name (1–80 characters).");
  const n=name.trim();
  if(cfg.profiles.some(p=>p.id!==exceptId&&p.profile.name.toLowerCase()===n.toLowerCase()))throw Error("A profile with that name already exists.");
  return n;
}
function newName(cfg){let i=1;while(cfg.profiles.some(p=>p.profile.name.toLowerCase()===("Profile "+i).toLowerCase()))i++;return "Profile "+i;}
function profileSummary(entry){return {id:entry.id,name:entry.profile.name,mode:entry.profile.mode,anchorHue:entry.profile.template.anchor?.hue??null};}
async function applyLiveSettings(cfg){
  const r=await running();if(!r)return;
  const entry=cfg.profiles.find(p=>p.id===r.profileId)||selected(cfg);
  if(entry)await sendOffscreen("SETTINGS",{token:r.token,settings:effectiveSettings(cfg,entry)});
}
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
  const cfg=await config(),entry=selected(cfg);if(!entry)throw Error("Create or select a calibrated profile first.");
  if(await running())await clearRun("Switching monitoring session.");
  const token=crypto.randomUUID();
  const session={token,tabId:t.id,origin:website,profileId:entry.id,override:false};
  let streamId;
  try{
    // User gesture is the toolbar action or Chrome command. Target exactly one tab.
    await chrome.offscreen.createDocument({url:"offscreen.html",reasons:["USER_MEDIA"],justification:"Locally inspect the selected tab video and adjust that tab audio volume."});
    streamId=await chrome.tabCapture.getMediaStreamId({targetTabId:t.id});
    await chrome.storage.session.set({[RUN]:session});
    await sendOffscreen("START",{token,streamId,profile:entry.profile,settings:effectiveSettings(cfg,entry)});
    await chrome.action.setBadgeText({text:"ON"});
    await chrome.action.setTitle({title:"Adbreak Mute: monitoring"});
    await chrome.action.setBadgeBackgroundColor({color:"#166534"});
  }catch(error){await clearRun();throw Error("Could not start tab capture: "+error.message);}
  return {status:"Monitoring selected tab."};
}
async function toggle(t){const r=await running();return r&&r.tabId===t?.id?clearRun():start(t);}
async function calibrate(t,createNew=false){
  if(!origin(t)||!t?.active)throw Error("Select an authorized HTTP(S) video tab.");
  const cfg=await config(),entry=createNew?null:selected(cfg);
  if(!entry&&cfg.profiles.length>=MAX_PROFILES)throw Error("You have reached the 50-profile limit.");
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
  await chrome.storage.session.set({[DRAFT]:{dataUrl,geometry:before,createdAt:Date.now(),profileId:entry?.id??null,profileName:entry?.profile.name??newName(cfg)}});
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
  const entry=selected(cfg);
  return {profiles:cfg.profiles.map(profileSummary),activeProfileId:cfg.activeProfileId,profile:entry?profileSummary(entry):null,settings:effectiveSettings(cfg),monitoring:!!r&&!!telemetry,telemetry,override:!!r?.override};
}
async function handle(message,sender){
  switch(message.type){
    case "STATE":return state();
    case "CALIBRATE":return calibrate(await activeTab(),message.newProfile===true);
    case "TOGGLE":return toggle(await activeTab());
    case "STOP":return clearRun();
    case "OVERRIDE":return toggleOverride();
    case "SELECT_PROFILE":{
      const cfg=await config();
      if(!cfg.profiles.some(p=>p.id===message.profileId))throw Error("Profile no longer exists.");
      if(cfg.activeProfileId===message.profileId)return {status:"Profile already selected."};
      if(await running())await clearRun("Profile changed.");
      cfg.activeProfileId=message.profileId;await persist(cfg);
      return {status:"Profile selected. Start monitoring when ready."};
    }
    case "RENAME_PROFILE":{
      const cfg=await config(),entry=cfg.profiles.find(p=>p.id===message.profileId);
      if(!entry)throw Error("Profile no longer exists.");
      entry.profile={...entry.profile,name:cleanName(message.name,cfg,entry.id)};
      await persist(cfg);return {status:"Profile renamed."};
    }
    case "DELETE_PROFILE":{
      const cfg=await config(),entry=cfg.profiles.find(p=>p.id===message.profileId);
      if(!entry)throw Error("Profile no longer exists.");
      if((await running())?.profileId===entry.id)await clearRun("Profile deleted.");
      const oldIndex=cfg.profiles.indexOf(entry);
      cfg.profiles.splice(oldIndex,1);
      if(cfg.activeProfileId===entry.id)cfg.activeProfileId=cfg.profiles[Math.min(oldIndex,cfg.profiles.length-1)]?.id??null;
      await persist(cfg);return {status:"Profile deleted."};
    }
    case "SAVE_AUDIO":{
      const cfg=await config();cfg.audio=audioSettings(message.settings);
      await persist(cfg);await applyLiveSettings(cfg);return {status:"Global audio settings saved."};
    }
    case "SAVE_DETECTION":{
      const cfg=await config(),entry=selected(cfg);
      if(!entry||entry.id!==message.profileId)throw Error("Select a profile before saving detection settings.");
      entry.detection=detectionSettings(message.settings);
      await persist(cfg);await applyLiveSettings(cfg);return {status:"Detection settings saved for "+entry.profile.name+"."};
    }
    case "GET_DRAFT":{
      const draft=(await chrome.storage.session.get(DRAFT))[DRAFT];
      if(!draft||draft.editorId!==sender.tab?.id||Date.now()-draft.createdAt>15*60*1000)throw Error("Calibration expired. Capture a new frame.");
      return {draft};
    }
    case "SAVE_PROFILE":{
      const draft=(await chrome.storage.session.get(DRAFT))[DRAFT];
      if(!draft||draft.editorId!==sender.tab?.id||Date.now()-draft.createdAt>15*60*1000||!C.validateProfile(message.profile))throw Error("Invalid or expired calibration.");
      const cfg=await config();
      const entry=draft.profileId?cfg.profiles.find(p=>p.id===draft.profileId):null;
      if(draft.profileId&&!entry)throw Error("The profile was deleted. Capture a new calibration.");
      if(!entry&&cfg.profiles.length>=MAX_PROFILES)throw Error("You have reached the 50-profile limit.");
      const profile={...message.profile,name:cleanName(message.profile.name,cfg,entry?.id)};
      if(await running())await clearRun("Calibration changed.");
      if(entry){entry.profile=profile;cfg.activeProfileId=entry.id;}
      else{
        const id=crypto.randomUUID();
        cfg.profiles.push({id,profile,detection:detectionSettings()});cfg.activeProfileId=id;
      }
      await persist(cfg);await chrome.storage.session.remove(DRAFT);
      return {status:"Profile saved and selected. Return to the stream and start monitoring."};
    }
    case "CANCEL_DRAFT":{const draft=(await chrome.storage.session.get(DRAFT))[DRAFT];if(draft?.editorId===sender.tab?.id)await chrome.storage.session.remove(DRAFT);return {};}
    default:throw Error("Unknown request.");
  }
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(sender.id!==chrome.runtime.id||message?.target!=="background")return false;
  const popup=new Set(["STATE","CALIBRATE","TOGGLE","STOP","OVERRIDE","SELECT_PROFILE","RENAME_PROFILE","DELETE_PROFILE","SAVE_AUDIO","SAVE_DETECTION"]);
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
chrome.runtime.onInstalled.addListener(()=>serialize(async()=>{await clearRun();await chrome.storage.session.remove(DRAFT);await chrome.storage.local.remove("appState");await persist(await config());}));
