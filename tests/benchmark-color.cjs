// Compare v0.3.3 colour fallback with the optimized scorer. Run: node tests/benchmark-color.cjs
const C=require("../core.js");
const WIDTH=64,HEIGHT=32;
  function colorHue(r,g,b,relaxed=false){
    const max=Math.max(r,g,b),min=Math.min(r,g,b),chroma=max-min;
    if(max<70||chroma<(relaxed?44:54)||chroma/max<(relaxed?.42:.50))return -1;
    let h=max===r?(g-b)/chroma:max===g?2+(b-r)/chroma:4+(r-g)/chroma;
    h/=6;return h<0?h+1:h;
  }
  function hueDistance(a,b){const d=Math.abs(a-b);return Math.min(d,1-d);}
  function legacyColourMatcher(anchor){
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
const n=20000;
for(const kind of ["logo","dense","absent","varied","red-field"]){
 const data=new Uint8ClampedArray(64*32*4),indices=[];
 for(let y=0;y<32;y++)for(let x=0;x<64;x++){
   const i=y*64+x,hit=kind==="dense"?x>8&&x<52&&y>3&&y<28:(x>=40&&x<59&&y>=5&&y<10)||(x>=44&&x<59&&y>=10&&y<27&&Math.abs(x-(58-(y-10)*.7))<3);
   if(hit)indices.push(i);
   const v=kind==="varied"?200+i%55:246,rgb=(hit&&kind!=="absent")||kind==="red-field"?[226,20,38]:[v,v,v];
   data.set([...rgb,255],i*4);
 }
 const anchor={hue:0,indices},before=legacyColourMatcher(anchor),after=C.createColorMatcher(anchor);
 for(let i=0;i<3000;i++){before(data);after(data,.8);}
 let start=performance.now();for(let i=0;i<n;i++)before(data);const old=performance.now()-start;
 start=performance.now();for(let i=0;i<n;i++)after(data,.8);const modern=performance.now()-start;
 console.log({kind,pixels:indices.length,oldUs:(old*1000/n).toFixed(2),newUs:(modern*1000/n).toFixed(2),speedup:(old/modern).toFixed(2),decisionSame:(before(data)>=.8)===(after(data,.8)>=.8)});
}
