import {positive,ppmOf,validRect} from './geometry.mjs?v=placement-editor';

// Inkscape imports PDF-compatible AI/PDF pages in 96 units per inch.
// Native SVGs can use arbitrary viewBox units; require a physical scale.
export function svgScale(width,height,box,aspect='') {
 const mm=value=>{
  const m=/^\s*(\d+(?:\.\d*)?|\.\d+)\s*(mm|cm|in|pt|pc)\s*$/i.exec(value);
  return m?Number(m[1])*({mm:1,cm:10,in:25.4,pt:25.4/72,pc:25.4/6})[m[2].toLowerCase()]:0;
 };
 if(!validRect(box))return null;
 const x=mm(width)/box.w,y=mm(height)/box.h;
 if(!positive(x)||!positive(y))return null;
 if(/\bnone\b/.test(aspect)&&Math.abs(x-y)>1e-6)return null;
 return /\bslice\b/.test(aspect)?Math.max(x,y):Math.min(x,y);
}

export function sourceSize(project,svgUnit=null){
 const {asset,inputs}=project;
 if(asset?.kind!=='vector'||!asset.selected_ids?.length||!inputs?.logo_svg)return null;
 return selectionSize(project,{w:asset.width,h:asset.height},svgUnit);
}

export function selectionSize({asset,inputs},bounds,svgUnit){
 if(asset?.kind!=='vector'||!bounds)return null;
 const path=inputs.logo_source||'';
 const unit=/\.(ai|pdf)$/i.test(path)?25.4/96:/\.svg$/i.test(path)?svgUnit:null;
 if(!positive(unit)||!positive(bounds.w)||!positive(bounds.h))return null;
 return {w:bounds.w*unit,h:bounds.h*unit};
}

export function sourcePlacement(project,scheme,size){
 const frame=project.frames.find(f=>f.id===scheme.frame_id),ppm=ppmOf(project);
 if(!ppm||!validRect(frame)||!positive(size?.w)||!positive(size?.h))return null;
 const dx=frame.w/ppm-size.w,dy=frame.h/ppm-size.h;
 if(dx < -1e-6||dy < -1e-6)return null;
 // Keep the existing centre unless the enlarged artwork would cross an edge.
 const fit=(offset,oldLength,newLength,space)=>Math.max(0,Math.min(space,offset+(oldLength-newLength)/2));
 return {size_mm:{...size},lock_aspect:true,offset_mm:{
  left:fit(scheme.offset_mm.left,scheme.size_mm.w,size.w,dx),
  bottom:fit(scheme.offset_mm.bottom,scheme.size_mm.h,size.h,dy),
 }};
}
