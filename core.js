// Modified fork: shared geometry, matching and decision logic; no browser APIs.
(function(root) {
  "use strict";
  const WIDTH = 64, HEIGHT = 32;
  const DEFAULT_SETTINGS = Object.freeze({adVolume:0, fadeOut:250, fadeIn:350, threshold:0.66, absentSamples:3, presentSamples:2});
  const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
  function settings(value={}) {
    if(!value||typeof value!=="object")value={};
    const number=(key,min,max,integer=false)=> {
      const n=typeof value[key]==="number" && Number.isFinite(value[key]) ? value[key] : DEFAULT_SETTINGS[key];
      return integer ? Math.round(clamp(n,min,max)) : clamp(n,min,max);
    };
    return {adVolume:number("adVolume",0,100,true),fadeOut:number("fadeOut",0,3000,true),fadeIn:number("fadeIn",0,3000,true),threshold:number("threshold",0.3,0.95),absentSamples:number("absentSamples",1,15,true),presentSamples:number("presentSamples",1,15,true)};
  }
  function validRect(r) {
    return r && [r.x,r.y,r.w,r.h].every(Number.isFinite) && r.x>=0 && r.y>=0 && r.w>0 && r.h>0 && r.x+r.w<=1.000001 && r.y+r.h<=1.000001;
  }
  function relativeRect(rect,bounds) {
    if(!validRect(rect)||!validRect(bounds)) return null;
    const result={x:(rect.x-bounds.x)/bounds.w,y:(rect.y-bounds.y)/bounds.h,w:rect.w/bounds.w,h:rect.h/bounds.h};
    if(result.x < -0.000001 || result.y < -0.000001 || result.x+result.w > 1.000001 || result.y+result.h > 1.000001) return null;
    result.x=Math.max(0,result.x);result.y=Math.max(0,result.y);
    result.w=Math.min(result.w,1-result.x);result.h=Math.min(result.h,1-result.y);
    return validRect(result)?result:null;
  }
  function mapRect(roi,bounds) {
    if(!validRect(roi)||!validRect(bounds))return null;
    return {x:bounds.x+roi.x*bounds.w,y:bounds.y+roi.y*bounds.h,w:roi.w*bounds.w,h:roi.h*bounds.h};
  }
  function frameBounds(profile,geometry,frameAspect,fullscreen) {
    if(!profile || !Number.isFinite(frameAspect))return null;
    if(profile.mode==="auto") {
      if(!validRect(geometry?.bounds)||!Number.isFinite(geometry.aspect)||Math.abs(geometry.aspect/frameAspect-1)>0.08)return null;
      return geometry.bounds;
    }
    if(profile.mode!=="manual"||!validRect(profile.bounds)||!Number.isFinite(profile.aspect)||Math.abs(frameAspect/profile.aspect-1)>0.035||fullscreen!==profile.fullscreen)return null;
    return profile.bounds;
  }
  function pixels(image) {
    if(!image || image.length!==WIDTH*HEIGHT*4)throw Error("Invalid image samples.");
    const gray=[],edges=[];
    let bright=0,mean=0,max=0;
    for(let i=0;i<image.length;i+=4){const l=(.299*image[i]+.587*image[i+1]+.114*image[i+2])/255;gray.push(l);mean+=l;max=Math.max(max,l);if(l>.8)bright++;}
    for(let y=0;y<HEIGHT;y++)for(let x=0;x<WIDTH;x++){const i=y*WIDTH+x;edges.push(x===0||x===WIDTH-1||y===0||y===HEIGHT-1?0:Math.hypot(gray[i+1]-gray[i-1],gray[i+WIDTH]-gray[i-WIDTH]));}
    return {gray,edges,mean:mean/gray.length,max,bright:bright/gray.length};
  }
  function template(image) {
    const p=pixels(image);
    if(p.max<.10||p.edges.reduce((a,b)=>a+b,0)<3)throw Error("Logo region is blank or has too little visual detail.");
    const scale=Math.max(...p.edges);
    return {edges:p.edges.map(e=>Math.round(255*e/scale)),bright:p.bright};
  }
  function validTemplate(t) {return t&&Array.isArray(t.edges)&&t.edges.length===WIDTH*HEIGHT&&t.edges.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&Number.isFinite(t.bright)&&t.bright>=0&&t.bright<=1;}
  function score(image, reference) {
    if(!validTemplate(reference))return null;
    const p=pixels(image);if(p.max<.10)return null;
    const max=Math.max(...p.edges);if(max<.025)return 0;
    let dot=0,a=0,b=0;
    for(let i=0;i<p.edges.length;i++){const x=reference.edges[i]/255,y=p.edges[i]/max;dot+=x*y;a+=x*x;b+=y*y;}
    return a&&b?clamp(dot/Math.sqrt(a*b),0,1):0;
  }
  function validateProfile(p) {
    return p && typeof p.name==="string" && p.name.length>0 && p.name.length<=80 && ["auto","manual"].includes(p.mode) &&
      validRect(p.roi) && validRect(p.bounds) && Number.isFinite(p.aspect) && p.aspect>0 && typeof p.fullscreen==="boolean" && validTemplate(p.template);
  }
  function newDecision(){return {ad:false,absent:0,present:0};}
  function decide(previous,match,config) {
    if(match===null||!Number.isFinite(match))return newDecision();
    const next={...previous};
    if(match>=config.threshold){next.present++;next.absent=0;if(next.present>=config.presentSamples)next.ad=false;}
    else{next.absent++;next.present=0;if(next.absent>=config.absentSamples)next.ad=true;}
    return next;
  }
  function targetGain(decision,config,override){return !override&&decision.ad?config.adVolume/100:1;}
  root.AdbreakCore={WIDTH,HEIGHT,DEFAULT_SETTINGS,settings,validRect,relativeRect,mapRect,frameBounds,template,score,validateProfile,newDecision,decide,targetGain};
  if(typeof module!=="undefined")module.exports=root.AdbreakCore;
})(globalThis);
