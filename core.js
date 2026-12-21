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
  const FULL={x:0,y:0,w:1,h:1};
  // Fit an aspect-preserving rectangle inside a normalized rectangle in a pixel frame.
  function containRect(box,contentAspect,frameAspect) {
    if(!validRect(box)||!(contentAspect>0)||!(frameAspect>0))return null;
    const boxAspect=box.w*frameAspect/box.h;
    if(boxAspect>contentAspect){const w=box.h*contentAspect/frameAspect;return {x:box.x+(box.w-w)/2,y:box.y,w,h:box.h};}
    const h=box.w*frameAspect/contentAspect;return {x:box.x,y:box.y+(box.h-h)/2,w:box.w,h};
  }
  // Confirm letterbox/pillarbox bands, rather than assuming every oddly-shaped
  // video element contains an aspect-preserved picture.
  function darkFraction(sample,rect) {
    if(!sample?.data||!validRect(rect))return null;
    const {data,width,height}=sample;
    if(!(width>0&&height>0)||data.length!==width*height*4)return null;
    let dark=0,total=0;
    const x0=Math.max(0,Math.ceil(rect.x*width)),x1=Math.min(width,Math.floor((rect.x+rect.w)*width));
    const y0=Math.max(0,Math.ceil(rect.y*height-1e-6)),y1=Math.min(height,Math.floor((rect.y+rect.h)*height+1e-6));
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){const i=(y*width+x)*4;total++;if(Math.max(data[i],data[i+1],data[i+2])<=24)dark++;}
    return total?dark/total:null;
  }
  function hasBlackBars(outer,inner,sample) {
    if(!validRect(outer)||!validRect(inner)||!sample)return false;
    const bands=[];
    // Sample interior of each band, avoiding interpolation at the picture edge.
    const dx=inner.x-outer.x,dy=inner.y-outer.y;
    if(dx>outer.w*.02) {
      bands.push({x:outer.x+dx*.15,y:inner.y+inner.h*.12,w:dx*.65,h:inner.h*.76});
      bands.push({x:inner.x+inner.w+dx*.2,y:inner.y+inner.h*.12,w:dx*.65,h:inner.h*.76});
    } else if(dy>outer.h*.02) {
      bands.push({x:inner.x+inner.w*.12,y:outer.y+dy*.15,w:inner.w*.76,h:dy*.65});
      bands.push({x:inner.x+inner.w*.12,y:inner.y+inner.h+dy*.2,w:inner.w*.76,h:dy*.65});
    }
    if(!bands.length)return false;
    const middle={x:inner.x+inner.w*.15,y:inner.y+inner.h*.15,w:inner.w*.7,h:inner.h*.7};
    const center=darkFraction(sample,middle);
    return center!==null&&center<.75&&bands.every(b=>{const d=darkFraction(sample,b);return d!==null&&d>.88;});
  }
  // Some players hide their video element in a cross-origin iframe or report
  // a clipped oversized element. Infer a centered picture only with strong
  // two-sided black-band evidence and a known video aspect.
  function inferCenteredPicture(sample,frameAspect,pictureAspect) {
    if(!sample?.data||!(frameAspect>0)||!(pictureAspect>0))return null;
    const {data,width,height}=sample;if(data.length!==width*height*4)return null;
    const left=[],right=[];
    for(let y=Math.floor(height*.12);y<Math.floor(height*.55);y++){
      let l=-1,r=-1;
      for(let x=0;x<width;x++){const i=(y*width+x)*4;if(Math.max(data[i],data[i+1],data[i+2])>32){if(l<0)l=x;r=x;}}
      if(l>=width*.03&&r<=width*.97&&r-l>width*.25){left.push(l);right.push(r+1);}
    }
    if(left.length<height*.18)return null;
    const median=a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)];
    const x=median(left)/width,w=(median(right)-median(left))/width;
    if(Math.abs(x+w/2-.5)>.04)return null;
    const h=w*frameAspect/pictureAspect;
    if(h<.2||h>1.01)return null;
    // Locate the picture top from the central band. Require a contiguous
    // run of non-black rows; a dark header or transition must not be guessed.
    let y0=null;
    for(let y=0;y<Math.floor(height*.3);y++){
      let active=0;
      for(let k=y;k<Math.min(height,y+5);k++){
        const a=darkFraction(sample,{x:x+w*.2,y:k/height,w:w*.6,h:1/height});
        if(a!==null&&a<.65)active++;
      }
      if(active>=4){y0=y/height;break;}
    }
    if(y0===null||y0+h>1.015)return null;
    const box={x,y:y0,w,h:Math.min(h,1-y0)};
    const outer={x:0,y:box.y,w:1,h:box.h};
    return hasBlackBars(outer,box,sample)?box:null;
  }
  function resolveAutoBounds(geometry,frameAspect,sample,pictureAspect,previous=null) {
    if(!(frameAspect>0))return null;
    if(!validRect(geometry?.bounds)||!(geometry.aspect>0)){
      const inferred=inferCenteredPicture(sample,frameAspect,pictureAspect);
      return inferred?{bounds:inferred,viewport:FULL,geometryKey:"pixel-inferred"}:null;
    }
    // A tab capture can have a different aspect from Chrome's CSS viewport.
    // Detect padding on its actual pixels to map the viewport into the frame.
    let viewport=FULL;
    if(Math.abs(geometry.aspect/frameAspect-1)>.025){
      const contained=containRect(FULL,geometry.aspect,frameAspect);
      if(!sample)return null;
      if(hasBlackBars(FULL,contained,sample))viewport=contained;
      else if(previous?.viewport)viewport=previous.viewport;
    }
    const projected=mapRect(geometry.bounds,viewport);
    if(!validRect(projected))return null;
    // Compute picture aspect in CSS coordinates, then project it. This supports
    // a full-width player containing a centred 16:9 video with sidebars.
    const expected=pictureAspect||geometry.videoAspect;
    const cssPicture=containRect(geometry.bounds,expected,geometry.aspect);
    const contained=mapRect(cssPicture,viewport);
    let bounds=projected;
    if(contained&&hasBlackBars(projected,contained,sample))bounds=contained;
    else if(previous?.bounds&&previous?.geometryKey===JSON.stringify(geometry.bounds))bounds=previous.bounds;
    return {bounds,viewport,geometryKey:JSON.stringify(geometry.bounds)};
  }
  function frameBounds(profile,geometry,frameAspect,fullscreen,sample,previous) {
    if(!profile || !Number.isFinite(frameAspect))return null;
    if(profile.mode==="auto"){
      const aspect=profile.videoAspect||profile.bounds?.w*profile.aspect/profile.bounds?.h;
      return resolveAutoBounds(geometry,frameAspect,sample,aspect,previous)?.bounds||null;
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
  // Saturated colour survives a loss of luminance contrast (e.g. white text
  // against clouds). Learn a distinctive, spatially constrained colour mask
  // from the calibration image; never interpret the presence of "red" alone
  // as evidence of a logo.
  const HUE_BINS=24,MIN_ANCHOR=24,MAX_ANCHOR=Math.floor(WIDTH*HEIGHT*.65);
  function colorHue(r,g,b,relaxed=false){
    const max=Math.max(r,g,b),min=Math.min(r,g,b),chroma=max-min;
    if(max<70||chroma<(relaxed?44:54)||chroma/max<(relaxed?.42:.50))return -1;
    let h=max===r?(g-b)/chroma:max===g?2+(b-r)/chroma:4+(r-g)/chroma;
    h/=6;return h<0?h+1:h;
  }
  function hueDistance(a,b){const d=Math.abs(a-b);return Math.min(d,1-d);}
  function hueName(h){
    if(!Number.isFinite(h))return "";
    if(h<.045||h>=.94)return "red";
    if(h<.105)return "orange";if(h<.20)return "yellow";if(h<.45)return "green";if(h<.55)return "cyan";if(h<.72)return "blue";if(h<.83)return "purple";return "magenta";
  }
  function createColorAnchor(image){
    const hues=new Float64Array(WIDTH*HEIGHT),weights=new Float64Array(HUE_BINS);hues.fill(-1);
    for(let i=0,j=0;i<hues.length;i++,j+=4){
      const r=image[j],g=image[j+1],b=image[j+2],h=colorHue(r,g,b);
      if(h<0)continue;
      hues[i]=h;const chroma=Math.max(r,g,b)-Math.min(r,g,b);
      weights[Math.floor(h*HUE_BINS)%HUE_BINS]+=chroma*chroma;
    }
    // Evaluate candidates by chroma and mask area, excluding solid colour
    // fields likely to be background rather than a distinctive logo mark.
    let best=null,bestWeight=0;
    for(let bin=0;bin<HUE_BINS;bin++){
      if(weights[bin]===0)continue;
      const center=(bin+.5)/HUE_BINS,indices=[];
      let strength=0;
      for(let i=0;i<hues.length;i++){
        if(hues[i]<0||hueDistance(hues[i],center)>.055)continue;
        indices.push(i);const j=i*4,c=Math.max(image[j],image[j+1],image[j+2])-Math.min(image[j],image[j+1],image[j+2]);strength+=c*c;
      }
      if(indices.length<MIN_ANCHOR||indices.length>MAX_ANCHOR)continue;
      // Prefer strong saturation over diffuse colour covering the crop.
      strength*=1-indices.length/(WIDTH*HEIGHT);
      if(strength>bestWeight){bestWeight=strength;best={hue:center,indices};}
    }
    return best;
  }
  function validAnchor(a){
    return !!a&&Number.isFinite(a.hue)&&a.hue>=0&&a.hue<1&&Array.isArray(a.indices)&&
      a.indices.length>=MIN_ANCHOR&&a.indices.length<=MAX_ANCHOR&&
      a.indices.every((n,i)=>Number.isInteger(n)&&n>=0&&n<WIDTH*HEIGHT&&(i===0||n>a.indices[i-1]));
  }
  function createColorMatcher(anchor){
    if(!validAnchor(anchor))return null;
    const indices=Uint16Array.from(anchor.indices),mask=new Uint8Array(WIDTH*HEIGHT);
    // Tiny translation tolerance allows normal resampling jitter, while
    // comparing shape and penalizing matching colours outside the logo.
    return image=>{
      let count=0;
      for(let i=0,j=0;i<mask.length;i++,j+=4){
        const h=colorHue(image[j],image[j+1],image[j+2],true);
        const hit=h>=0&&hueDistance(h,anchor.hue)<=.07?1:0;
        mask[i]=hit;count+=hit;
      }
      if(!count||count>indices.length*2.5)return 0;
      let best=0;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        let overlap=0;
        for(const i of indices){
          const x=i%WIDTH+dx,y=Math.floor(i/WIDTH)+dy;
          if(x>=0&&x<WIDTH&&y>=0&&y<HEIGHT)overlap+=mask[y*WIDTH+x];
        }
        if(overlap>best)best=overlap;
      }
      return 2*best/(indices.length+count);
    };
  }
  function template(image) {
    const p=pixels(image);
    if(p.max<.10||p.edges.reduce((a,b)=>a+b,0)<3)throw Error("Logo region is blank or has too little visual detail.");
    const scale=Math.max(...p.edges),anchor=createColorAnchor(image);
    return {edges:p.edges.map(e=>Math.round(255*e/scale)),bright:p.bright,...(anchor?{anchor}:{})};
  }
  function validTemplate(t) {return t&&Array.isArray(t.edges)&&t.edges.length===WIDTH*HEIGHT&&t.edges.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&Number.isFinite(t.bright)&&t.bright>=0&&t.bright<=1&&(t.anchor===undefined||validAnchor(t.anchor));}
  // Validate the reference once and use reusable, contiguous scratch space.
  // Cosine similarity is invariant to scaling, so the old per-frame edge
  // array and normalization pass are unnecessary.
  function createMatcher(reference) {
    if(!validTemplate(reference))return ()=>null;
    const ref=Uint8Array.from(reference.edges),gray=new Float64Array(WIDTH*HEIGHT),colorMatch=createColorMatcher(reference.anchor);
    let referenceEnergy=0;
    for(let i=0;i<ref.length;i++)referenceEnergy+=ref[i]*ref[i];
    function match(image,threshold=.66) {
      if(!image||image.length!==gray.length*4)throw Error("Invalid image samples.");
      let maxLuma=0;
      for(let i=0,j=0;i<gray.length;i++,j+=4){
        const l=(.299*image[j]+.587*image[j+1]+.114*image[j+2])/255;
        gray[i]=l;if(l>maxLuma)maxLuma=l;
      }
      match.edgeScore=null;match.colorScore=null;match.usedColor=false;
      if(maxLuma<.10)return null;
      let dot=0,energy=0,maxSquared=0;
      for(let y=1;y<HEIGHT-1;y++){
        let i=y*WIDTH+1;
        for(let x=1;x<WIDTH-1;x++,i++){
          const dx=gray[i+1]-gray[i-1],dy=gray[i+WIDTH]-gray[i-WIDTH];
          const squared=dx*dx+dy*dy;
          if(squared>maxSquared)maxSquared=squared;
          energy+=squared;
          dot+=ref[i]*Math.sqrt(squared);
        }
      }
      const edge=maxSquared<.025*.025?0:referenceEnergy&&energy?clamp(dot/Math.sqrt(referenceEnergy*energy),0,1):0;
      match.edgeScore=edge;
      // Keep the fast path unchanged. Only attempt the colour-and-shape
      // fallback when the grayscale matcher would report an absent logo.
      if(colorMatch&&edge<threshold){
        const color=colorMatch(image);match.colorScore=color;
        if(color>=Math.max(.80,threshold)){match.usedColor=true;return Math.max(edge,color);}
      }
      return edge;
    }
    return match;
  }
  function score(image,reference){return createMatcher(reference)(image);}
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
  root.AdbreakCore={WIDTH,HEIGHT,DEFAULT_SETTINGS,settings,validRect,relativeRect,mapRect,containRect,resolveAutoBounds,frameBounds,template,score,createMatcher,hueName,validateProfile,newDecision,decide,targetGain};
  if(typeof module!=="undefined")module.exports=root.AdbreakCore;
})(globalThis);
