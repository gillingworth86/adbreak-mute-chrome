// Executed only in the user-authorized tab. Reads video geometry, not page content.
function readVideoGeometry() {
  const W=window.innerWidth,H=window.innerHeight;
  if(!W||!H)return null;
  let best=null;
  function visit(doc,ox=0,oy=0,depth=0) {
    if(depth>4)return;
    for(const video of doc.querySelectorAll("video")) {
      const r=video.getBoundingClientRect(),style=doc.defaultView.getComputedStyle(video);
      if(!video.videoWidth||!video.videoHeight||r.width<40||r.height<40||style.visibility==="hidden"||style.display==="none")continue;
      let x=ox+r.left+video.clientLeft,y=oy+r.top+video.clientTop,w=video.clientWidth,h=video.clientHeight;
      if(!w||!h)continue;
      const aspect=video.videoWidth/video.videoHeight, box=w/h;
      const fit=style.objectFit||"fill";
      if(fit==="cover"&&Math.abs(aspect/box-1)>0.05)continue;
      if(fit==="contain"||fit==="scale-down"||fit==="none"){
        const scale=fit==="none"?1:Math.min(w/video.videoWidth,h/video.videoHeight,fit==="scale-down"?1:Infinity);
        const nw=video.videoWidth*scale,nh=video.videoHeight*scale;
        const position=style.objectPosition.split(/\s+/);
        const fraction=(v)=>v?.endsWith("%")?Number.parseFloat(v)/100:v==="left"||v==="top"?0:v==="right"||v==="bottom"?1:0.5;
        if(nw>w+1||nh>h+1)continue;
        x+=(w-nw)*fraction(position[0]);y+=(h-nh)*fraction(position[1]);w=nw;h=nh;
      }
      // Do not claim stable geometry for cropped/partially hidden video.
      if(x < -2 || y < -2 || x+w>W+2 || y+h>H+2)continue;
      x=Math.max(0,x);y=Math.max(0,y);w=Math.min(w,W-x);h=Math.min(h,H-y);
      const area=w*h;
      if(!best||area>best.area)best={area,videoAspect:aspect,bounds:{x:x/W,y:y/H,w:w/W,h:h/H}};
    }
    for(const iframe of doc.querySelectorAll("iframe")) {
      try {const sub=iframe.contentDocument;if(!sub)continue;const r=iframe.getBoundingClientRect();visit(sub,ox+r.left+iframe.clientLeft,oy+r.top+iframe.clientTop,depth+1);}catch{}
    }
  }
  visit(document);
  return {bounds:best?.bounds||null,videoAspect:best?.videoAspect||null,width:W,height:H,aspect:W/H,fullscreen:Boolean(document.fullscreenElement)||Math.abs(window.innerHeight-screen.height)<3};
}
