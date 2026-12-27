export const copy = value => structuredClone(value);
export const positive = n => Number.isFinite(n) && n > 0;
export const validRect = r => r && Number.isFinite(r.x) && Number.isFinite(r.y) && positive(r.w) && positive(r.h);
export const ppmOf = p => validRect(p?.calibration?.product_frame) && positive(p.calibration.width_mm) ? p.calibration.product_frame.w / p.calibration.width_mm : 0;
export function projectRect(s,f,ppm) {return {x:f.x+s.offset_mm.left*ppm,y:f.y+f.h-(s.offset_mm.bottom+s.size_mm.h)*ppm,w:s.size_mm.w*ppm,h:s.size_mm.h*ppm};}
export function canonicalScheme(s,f,ppm) {const r=s.logo_px;return {...s,size_mm:{w:r.w/ppm,h:r.h/ppm},offset_mm:{left:(r.x-f.x)/ppm,bottom:(f.y+f.h-r.y-r.h)/ppm}};}
export function resizeAspect(r,w,h,aspect) {const width=Math.max(0.1,w);return {...r,w:width,h:width/aspect};}
export function resizeFromHandle(rect,handle,delta,aspect,lockAspect) {
 const original={...rect};
 const minimum=.1;
 if(!lockAspect){
  const west=handle.includes('w'),east=handle.includes('e'),north=handle.includes('n'),south=handle.includes('s');
  const w=Math.max(minimum,original.w+(west?-delta.x:east?delta.x:0));
  const h=Math.max(minimum,original.h+(north?-delta.y:south?delta.y:0));
  return {x:west?original.x+original.w-w:original.x,y:north?original.y+original.h-h:original.y,w,h};
 }
 const ratio=positive(aspect)?aspect:original.w/original.h;
 const centerX=original.x+original.w/2,centerY=original.y+original.h/2;
 if(handle==='e'||handle==='w'){
  const w=Math.max(minimum,original.w+(handle==='w'?-delta.x:delta.x)),h=w/ratio;
  return {x:handle==='w'?original.x+original.w-w:original.x,y:centerY-h/2,w,h};
 }
 if(handle==='n'||handle==='s'){
  const h=Math.max(minimum,original.h+(handle==='n'?-delta.y:delta.y)),w=h*ratio;
  return {x:centerX-w/2,y:handle==='n'?original.y+original.h-h:original.y,w,h};
 }
 const west=handle.includes('w'),north=handle.includes('n');
 const w=Math.max(minimum,original.w+(west?-delta.x:delta.x)),h=w/ratio;
 return {x:west?original.x+original.w-w:original.x,y:north?original.y+original.h-h:original.y,w,h};
}
export function placementSize(p,aspect,width=null,fitSource=false,frame=p.frames?.[0]){
 const ppm=ppmOf(p),area=validRect(frame)?frame:p.calibration?.product_frame;
 const maxW=ppm?area.w/ppm:Infinity,maxH=ppm?area.h/ppm:Infinity;
 const limit=Math.min(maxW,maxH*aspect);
 const requested=width??Math.min(50,maxW*.5,limit);
 const w=fitSource?Math.min(requested,limit):requested;
 return {w,h:w/aspect,oversized:w>limit+1e-6};
}
export function newScheme(p,frameId,id=crypto.randomUUID()) {
 const ppm=ppmOf(p),f=p.frames.find(f=>f.id===frameId);if(!ppm||!validRect(f))return null;
 const aspect=p.asset?.width/p.asset?.height || 2;
 const {w,h,oversized}=placementSize(p,aspect,p.asset?.placement_width_mm,p.asset?.fit_source,f);
 if(oversized)return null;
 const s={id,frame_id:f.id,size_mm:{w,h},offset_mm:{left:(f.w/ppm-w)/2,bottom:(f.h/ppm-h)/2},color:'original',lock_aspect:true};return {...s,logo_px:projectRect(s,f,ppm)};
}
export function reproject(p) {const q=copy(p),ppm=ppmOf(q);if(!ppm)return q;q.schemes=(q.schemes||[]).map(s=>{const f=q.frames.find(f=>f.id===s.frame_id);if(!validRect(f))return s;const canonical=s.size_mm&&s.offset_mm?s:canonicalScheme(s,f,ppm);return {...canonical,logo_px:projectRect(canonical,f,ppm)};});return q;}
export function exportReady(p) {const ppm=ppmOf(p);return Boolean(ppm&&p.asset?.selected_ids?.length&&p.inputs?.logo_preview&&p.schemes?.length&&p.schemes.every(s=>positive(s.size_mm?.w)&&positive(s.size_mm?.h)&&Number.isFinite(s.offset_mm?.left)&&Number.isFinite(s.offset_mm?.bottom)&&validRect(p.frames.find(f=>f.id===s.frame_id))&&validRect(s.logo_px)));}
export function margins(s,frame,ppm){
 const {left,bottom}=s.offset_mm;
 return {left,right:frame.w/ppm-s.size_mm.w-left,top:frame.h/ppm-s.size_mm.h-bottom,bottom};
}
export function setMargin(s,frame,ppm,edge,value){
 if(!positive(ppm)||!Number.isFinite(value))return;
 if(edge==='right')s.offset_mm.left=frame.w/ppm-s.size_mm.w-value;
 else if(edge==='top')s.offset_mm.bottom=frame.h/ppm-s.size_mm.h-value;
 else if(edge==='left'||edge==='bottom')s.offset_mm[edge]=value;
}
