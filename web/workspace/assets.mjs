import {placementSize} from './geometry.mjs?v=picker-size';
import {selectionSize} from './source-size.mjs?v=picker-size';
import {el,button,dialog,dialogError,closeDialog} from './ui.mjs';
import {fileURL,projectURL} from './persistence.mjs';
import {svgNode} from './editor.mjs';

export class SelectionReview {
 constructor(ids,onChange=()=>{}){this.selected=new Set(ids);this.applying=false;this.onChange=onChange;}
 update(change){if(this.applying)return false;change(this.selected);this.onChange();return true;}
 async apply(work){
  if(this.applying)throw Object.assign(new Error('清理结果正在应用，请等待完成。'),{code:'OPERATION_BUSY'});
  this.applying=true;
  try{this.onChange();return await work([...this.selected]);}finally{this.applying=false;this.onChange();}
 }
}

export function mergeCandidateIds(selected, candidateId) {
 const next=new Set(selected);
 if(next.has(candidateId))next.delete(candidateId);else next.add(candidateId);
 return next;
}

export function pageSelections(asset) {
 const selected=new Set(asset?.selected_candidate_ids||[]);
 return new Map((asset?.pages||[]).map(page=>[
  page.id,
  new Set((page.candidates||[]).filter(candidate=>selected.has(candidate.id)).map(candidate=>candidate.id)),
 ]));
}

export function selectionForPage(selections,pageId) {
 return new Set(selections.get(pageId)||[]);
}

export function togglePageCandidate(selections,pageId,candidateId) {
 const next=new Map([...selections].map(([id,selected])=>[id,new Set(selected)]));
 const selected=next.get(pageId)||new Set();
 if(selected.has(candidateId))selected.delete(candidateId);else selected.add(candidateId);
 next.set(pageId,selected);
 return next;
}

export function candidatesForPage(page,selected) {
 const order=new Map((page?.objects||[]).map((obj,i)=>[obj.id,i]));
 const items=(page?.candidates||[]).filter(candidate=>selected.has(candidate.id));
 return items.sort((a,b)=>(order.get(a.object_ids?.[0])??0)-(order.get(b.object_ids?.[0])??0));
}

export function zoomView(box,view,at,deltaY){
 const v=view||box;
 const w=Math.max(box.w/32,Math.min(box.w,v.w*(deltaY<0 ? .8 : 1.25)));
 const k=w/v.w;
 return w>=box.w?null:{x:at.x+(v.x-at.x)*k,y:at.y+(v.y-at.y)*k,w,h:v.h*k};
}
export function panView(view,dx,dy,scale){
 return {...view,x:view.x-dx/scale,y:view.y-dy/scale};
}
export function fullyContained(candidates,rect){
 const right=rect.x+rect.w,bottom=rect.y+rect.h;
 return candidates.filter(({box:b})=>b.x>=rect.x&&b.y>=rect.y&&b.x+b.w<=right&&b.y+b.h<=bottom);
}

export function mergeMarquee(selected,hits,subtract=false){
 const next=new Set(selected);
 for(const item of hits){
  if(subtract)next.delete(item.id);
  else next.add(item.id);
 }
 return next;
}

export function candidatesIntersecting(candidates,rect,objects=[]) {
 const hits=candidates.filter(candidate=>{
  const box=candidate.box;
  const w=Math.min(box.x+box.w,rect.x+rect.w)-Math.max(box.x,rect.x);
  const h=Math.min(box.y+box.h,rect.y+rect.h)-Math.max(box.y,rect.y);
  return w>=box.w*0.9&&h>=box.h*0.9;
 });
 // Keep annotations recoverable by clicking or dragging around them alone.
 // A thin stroke in a wordmark can be flagged as a dimension. Only suppress
 // those hints on drawings with a backdrop and two perpendicular guides.
 const guides=objects.filter(o=>o.reason==='dimension');
 const drawing=objects.some(o=>o.reason==='background')
   &&guides.some(o=>o.box.w>8*o.box.h)&&guides.some(o=>o.box.h>8*o.box.w);
 const hints=new Set(objects.filter(o=>o.reason==='background'||(drawing&&o.reason==='dimension')).map(o=>o.id));
 const artwork=hits.filter(c=>!c.object_ids?.every(id=>hints.has(id)));
 return artwork.length?artwork:hits;
}

export function candidateAtPoint(candidates,point,minHitSize=0) {
 const expand=box=>{
  const width=Math.max(box.w,minHitSize),height=Math.max(box.h,minHitSize);
  return {x:box.x-(width-box.w)/2,y:box.y-(height-box.h)/2,w:width,h:height};
 };
 return candidates
  .map(candidate=>({...candidate,hitBox:expand(candidate.box)}))
  .filter(candidate=>point.x>=candidate.hitBox.x&&point.x<=candidate.hitBox.x+candidate.hitBox.w&&point.y>=candidate.hitBox.y&&point.y<=candidate.hitBox.y+candidate.hitBox.h)
  .sort((a,b)=>a.hitBox.w*a.hitBox.h-b.hitBox.w*b.hitBox.h)[0]||null;
}

export function clearPageSelection(selections,pageId) {
 const next=new Map([...selections].map(([id,selected])=>[id,new Set(selected)]));
 next.set(pageId,new Set());
 return next;
}

export function candidateBounds(candidates) {
 if(!candidates.length)return null;
 const left=Math.min(...candidates.map(candidate=>candidate.box.x));
 const top=Math.min(...candidates.map(candidate=>candidate.box.y));
 const right=Math.max(...candidates.map(candidate=>candidate.box.x+candidate.box.w));
 const bottom=Math.max(...candidates.map(candidate=>candidate.box.y+candidate.box.h));
 return {x:left,y:top,w:right-left,h:bottom-top};
}

export function localDimensions(whole,parts,key,value){
 const ref=candidateBounds(parts);
 if(!ref||!(ref[key]>0)||!Number.isFinite(value)||value<=0)return null;
 const ratio=value/ref[key];
 return {w:whole.w*ratio,h:whole.h*ratio,partW:ref.w*ratio,partH:ref.h*ratio};
}

export function previewLayout(candidates,viewport) {
 const bounds=candidateBounds(candidates);
 if(!bounds)return {bounds:null,items:[]};
 const available={w:Math.max(1,viewport.width-24),h:Math.max(1,viewport.height-24)};
 const scale=Math.min(available.w/bounds.w,available.h/bounds.h);
 const offset={x:(viewport.width-bounds.w*scale)/2,y:(viewport.height-bounds.h*scale)/2};
 return {bounds,scale,items:candidates.map(candidate=>({
  id:candidate.id,
  x:offset.x+(candidate.box.x-bounds.x)*scale,
  y:offset.y+(candidate.box.y-bounds.y)*scale,
  w:candidate.box.w*scale,
  h:candidate.box.h*scale,
 }))};
}

export function pickerReady(selected) {
 return selected.size>0;
}

export function logoPickerDialog(project,applyCandidateIds,svgUnit=null) {
 const asset=project.asset;
 if(!asset)return;
 const pages=asset.pages||[];
 const first=pages.find(page=>!page.error&&page.candidates?.length);
 if(!first)return;
 let selections=pageSelections(asset);
 let activePageId=pages.find(page=>selections.get(page.id)?.size)?.id||first.id;
 let applying=false;
 let local=null,localDrag=null;
 let drag=null;
 const root=dialog('选择 Logo 内容',{canClose:()=>!applying});
 const grid=el('div','logo-picker-grid');
 const pagesColumn=el('section','picker-pages');
 const sourceColumn=el('section','picker-source');
 const previewColumn=el('section','picker-preview');
 const pageList=el('div','picker-page-list');
 const sourceStage=el('div','picker-source-stage');
 const sourceCanvas=svgNode('svg');
 sourceCanvas.classList.add('picker-source-canvas');
 sourceCanvas.setAttribute('aria-label','当前页面 Logo 内容选择画布');
 sourceCanvas.setAttribute('tabindex','0');
 const sourceStatus=el('p','picker-source-status');
 const sourceActions=el('div','picker-source-actions');
 const clearButton=button('清空选择',()=>commitSelection(new Set()),'small-button');
 const undoButton=button('撤销',undoSelection,'small-button');
 const fitButton=button('适合画面',()=>{view=null;drawSource();},'small-button');
 const histories=new Map();
 let view=null,space=false;
 const count=el('p','muted');
 const preview=svgNode('svg',{'class':'picker-preview-canvas','aria-label':'已选图案预览'});
 const highlights=svgNode('g',{'pointer-events':'none'});
 pagesColumn.append(el('h3','','页面'),pageList);
 sourceStage.append(sourceCanvas);
 sourceActions.append(sourceStatus,fitButton,undoButton,clearButton);
 sourceColumn.append(el('h3','','页面内容'),sourceStage,sourceActions);
 const sizing=el('div','picker-sizing'),dimensions=el('div','picker-dimensions');
 const inputs={},notice=el('div','picker-size-note');
 let bounds=null,manual=null,useSource=false,size=null;
 const pageSizes=new Map();
 for(const [key,title] of [['w','宽 / mm'],['h','高 / mm']]){
  const label=el('label','field',title),input=el('input');
  input.type='number';input.min='0.01';input.step='0.01';
  input.oninput=()=>{
   const entry=input.value===''&&!input.validity.badInput?null:{key,value:input.valueAsNumber};
   if(local)local.entry=entry;
   else {useSource=false;manual=entry;}
   updateSize(key);
  };
  input.onblur=()=>updateSize();
  inputs[key]=input;label.append(input);dimensions.append(label);
 }
 const original=button('使用原稿尺寸',()=>{manual=null;useSource=true;updateSize();},'small-button');
 const heading=el('h3','','印刷尺寸 · 等比缩放');
 const measure=button('按局部尺寸换算',()=>{
  local={ids:new Set(),entry:null,result:null};
  render();
 },'full');
 sizing.append(heading,dimensions,original,notice,measure);
 const previewBox={x:0,y:0,w:480,h:380};
 const previewTitle=el('h3','picker-preview-title','已选预览');
 const resetView=button('适合画面',()=>{
  if(!local||localDrag)return;
  local.view=null;updatePreviewView();
 },'small-button');
 previewTitle.append(resetView);
 previewColumn.append(previewTitle,count,preview,sizing);
 grid.append(pagesColumn,sourceColumn,previewColumn);
 root.append(grid);
 const footer=el('div','dialog-footer');
 const submit=button('确认使用',async()=>{
  const selected=selectionForPage(selections,activePageId);
  if(applying||!pickerReady(selected)||submit.disabled)return;
  if(local){
   manual={key:'w',value:local.result.w,converted:true};useSource=false;
   exitLocal();return;
  }
  const width=manual||useSource?size.w:null;
  applying=true;render();
  try{await applyCandidateIds([...selected],width,useSource);applying=false;closeDialog();}catch(error){dialogError(root,error);}finally{applying=false;render();}
 },'primary');
 const cancel=button('取消',()=>local?exitLocal():closeDialog());
 footer.append(cancel,submit);root.append(footer);
 function exitLocal(){
  local=null;localDrag=null;preview.style.cursor='';render();
 }

 function currentPage(){return pages.find(page=>page.id===activePageId)||first;}
 function currentSelection(){return selectionForPage(selections,currentPage().id);}
 function selectedCandidates(){return candidatesForPage(currentPage(),currentSelection());}
 function updateSize(editing){
  const fmt=n=>Number(n.toFixed(2));
  measure.hidden=!!local||currentSelection().size<2;
  measure.disabled=applying;
  heading.textContent=local?'局部尺寸 · 等比换算':'印刷尺寸 · 等比缩放';
  if(local){
   original.hidden=true;
   const parts=selectedCandidates().filter(c=>local.ids.has(c.id));
   const result=localDimensions(bounds,parts,local.entry?.key,local.entry?.value);
   local.result=result;
   const invalid=!!local.entry&&(!result||result.w>10000||result.h>10000);
   const oversized=result&&placementSize(project,bounds.w/bounds.h,result.w).oversized;
   for(const [key,input] of Object.entries(inputs)){
    input.disabled=!parts.length;
    if(key!==editing)input.value=result?fmt(key==='w'?result.partW:result.partH):'';
   }
   notice.textContent=invalid?'请输入有效的局部尺寸':result?
    '整体 '+fmt(result.w)+' × '+fmt(result.h)+' mm'+(oversized?' · 超出印标区域':''):
    parts.length?'输入客户标注的宽或高':'请在上方预览点选或框选标注对应的图案';
   notice.classList.toggle('error',!!(invalid||oversized));
   submit.disabled=!result||invalid||!!oversized;
   return;
  }
  const aspect=bounds?bounds.w/bounds.h:1;
  const source=selectionSize(project,bounds,svgUnit);
  const fit=source&&placementSize(project,aspect,source.w,true);
  const reduced=source&&fit.w<source.w-1e-6;
  original.hidden=!source;original.disabled=applying;
  if(source)original.textContent=(reduced?'缩放至可印范围':'使用原稿尺寸')+' · '+fmt(source.w)+' × '+fmt(source.h)+' mm';
  const width=manual?manual.value*(manual.key==='h'?aspect:1):useSource?source?.w:null;
  size=placementSize(project,aspect,width,useSource);
  const invalid=!(size.w>0&&size.h>0&&size.w<=10000&&size.h<=10000);
  for(const [key,input] of Object.entries(inputs)){
   input.disabled=!bounds||applying;
   if(editing!==key)input.value=bounds&&!invalid?fmt(size[key]):'';
  }
  notice.textContent=!bounds?'':invalid?'请输入有效的正数':size.oversized?'超出印标区域，请调整尺寸':useSource&&reduced?'已按可印范围等比缩小':!manual&&!useSource?'默认尺寸，放置后可调整':'';
  notice.classList.toggle('error',invalid||size.oversized);
  submit.disabled=applying||!bounds||invalid||size.oversized;
 }
 function commitSelection(next){
  const before=currentSelection();
  if(before.size===next.size&&[...before].every(id=>next.has(id)))return;
  const stack=histories.get(activePageId)||[];
  stack.push({before,manual,useSource});
  if(stack.length>40)stack.shift();
  histories.set(activePageId,stack);
  selections.set(activePageId,next);
  if(manual?.converted)manual=null;
  render();
 }
 function undoSelection(){
  const last=histories.get(activePageId)?.pop();
  if(!last)return;
  selections.set(activePageId,last.before);
  manual=last.manual;useSource=last.useSource;render();
 }
 function marquee(items,rect){
  return currentPage().individual?fullyContained(items,rect):candidatesIntersecting(items,rect,currentPage().objects);
 }
 function sourcePoint(event,canvas=sourceCanvas){
  const point=canvas.createSVGPoint();
  point.x=event.clientX;point.y=event.clientY;
  return point.matrixTransform(canvas.getScreenCTM().inverse());
 }
 function sourceRect(start,end){
  return {x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),w:Math.abs(end.x-start.x),h:Math.abs(end.y-start.y)};
 }
 function candidateAt(point){
  const page=currentPage();
  return candidateAtPoint(page.candidates,point,page.individual?0:12/sourceCanvas.getScreenCTM().a);
 }
 const sourceImage=svgNode('image',{preserveAspectRatio:'none'});
 const sourceOutline=svgNode('path',{fill:'#27664c18','fill-rule':'nonzero',stroke:'#27664c','stroke-width':1.2,'vector-effect':'non-scaling-stroke'});
 const rubber=svgNode('rect',{fill:'#27664c12',stroke:'#27664c','stroke-width':1.2,'stroke-dasharray':'4 3','vector-effect':'non-scaling-stroke'});
 sourceCanvas.append(sourceImage,sourceOutline,rubber);
 function drawSource(){
  const page=currentPage(),box=page.source_box;
  if(!box)return;
  const v=view||box;
  sourceCanvas.setAttribute('viewBox',[v.x,v.y,v.w,v.h].join(' '));
  if(sourceImage.dataset.page!==page.id){
   sourceImage.dataset.page=page.id;
   for(const [k,value] of Object.entries({href:fileURL(project,page.source_preview),x:box.x,y:box.y,width:box.w,height:box.h}))sourceImage.setAttribute(k,value);
  }
  const rect=drag?.current&&!drag.pan?sourceRect(drag.start,drag.current):null;
  const selected=rect?mergeMarquee(currentSelection(),marquee(page.candidates,rect),drag.subtract):currentSelection();
  const pieces=page.candidates.filter(c=>selected.has(c.id));
  const boxes=pieces.length>25?[candidateBounds(pieces)]:pieces.map(c=>c.box);
  sourceOutline.setAttribute('d',boxes.map(b=>'M'+b.x+' '+b.y+'h'+b.w+'v'+b.h+'h-'+b.w+'Z').join(' '));
  rubber.setAttribute('visibility',rect?'visible':'hidden');
  rubber.setAttribute('stroke',drag?.subtract?'#b54335':'#27664c');
  if(rect)for(const [k,value] of Object.entries({x:rect.x,y:rect.y,width:rect.w,height:rect.h}))rubber.setAttribute(k,value);
  fitButton.disabled=!view||applying;
  sourceCanvas.style.cursor=drag?.pan?'grabbing':local?'default':space?'grab':'';
 }
 let request=null,previewKey='',previewUrl='';
 function releasePreview(){
  request?.abort();request=null;previewKey='';
  if(previewUrl)URL.revokeObjectURL(previewUrl);
  previewUrl='';
 }
 root.closest('dialog').addEventListener('close',releasePreview,{once:true});
 async function renderVector(items){
  const key=JSON.stringify(items.map(i=>i.id));
  if(key!==previewKey){
   releasePreview();
   const controller=new AbortController();
   request=controller;
   try{
    const response=await fetch(projectURL(project.name)+'/asset/preview',{
     method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
     body:JSON.stringify({asset_id:asset.id,candidate_ids:items.map(i=>i.id)})});
    if(!response.ok||!response.headers.get('content-type')?.includes('image/svg+xml'))throw new Error();
    const blob=await response.blob();
    if(request!==controller)return;
    previewUrl=URL.createObjectURL(blob);previewKey=key;
   }catch(error){
    if(request===controller)count.textContent='预览生成失败，请重新选择';
    return;
   }
  }
  const box=candidateBounds(previewItems);
  const image=svgNode('image',{href:previewUrl,x:box.x,y:box.y,width:box.w,height:box.h,preserveAspectRatio:'none'});
  image.addEventListener('error',()=>{if(image.isConnected)count.textContent='预览加载失败，请重新选择';});
  preview.insertBefore(image,highlights);
 }
 let previewItems=[];
 function updatePreviewView(){
  const box=local?.view||previewBox;
  preview.setAttribute('viewBox',[box.x,box.y,box.w,local?box.h:250].join(' '));
  resetView.hidden=!local;
  resetView.disabled=!local?.view;
  resetView.textContent=Math.round(100*previewBox.w/box.w)+'% · 适合画面';
 }
 function drawPreview(){
  const items=selectedCandidates(),viewport={width:previewBox.w,height:local?previewBox.h:250};
  const layout=previewLayout(items,viewport);
  updatePreviewView();
  preview.replaceChildren();
  previewItems=layout.items.map(({id,x,y,w,h},i)=>{
   if(items[i].preview)preview.append(svgNode('image',{href:fileURL(project,items[i].preview),x,y,width:w,height:h,preserveAspectRatio:'none'}));
   return {id,box:{x,y,w,h}};
  });
  preview.append(highlights);
  if(currentPage().individual&&items.length)renderVector(items);else releasePreview();
  drawHighlights();
 }
 function drawHighlights(rect){
  highlights.replaceChildren();
  if(!local)return;
  function outline(box,dash){
   highlights.append(svgNode('rect',{x:box.x,y:box.y,width:box.w,height:box.h,
    fill:'#22694c1a',stroke:'#176243','stroke-width':1.5,'stroke-dasharray':dash,'vector-effect':'non-scaling-stroke'}));
  }
  const parts=previewItems.filter(item=>local.ids.has(item.id));
  if(parts.length)outline(candidateBounds(parts),'none');
  if(rect)outline(rect,'4 3');
 }
 preview.addEventListener('wheel',event=>{
  if(!local)return;
  event.preventDefault();
  if(localDrag||!event.deltaY)return;
  local.view=zoomView(previewBox,local.view,sourcePoint(event,preview),event.deltaY);
  updatePreviewView();
 },{passive:false});
 preview.addEventListener('pointerdown',event=>{
  if(!local||localDrag||![0,1].includes(event.button))return;
  event.preventDefault();
  if(event.button===1){
   localDrag={id:event.pointerId,pan:local.view||previewBox,x:event.clientX,y:event.clientY};
   preview.style.cursor='grabbing';
  }else localDrag={start:sourcePoint(event,preview),id:event.pointerId};
  preview.setPointerCapture(event.pointerId);
 });
 preview.addEventListener('pointermove',event=>{
  if(localDrag?.id!==event.pointerId)return;
  if(localDrag.pan){
   local.view=panView(localDrag.pan,event.clientX-localDrag.x,event.clientY-localDrag.y,preview.getScreenCTM().a);
   updatePreviewView();
  }else drawHighlights(sourceRect(localDrag.start,sourcePoint(event,preview)));
 });
 preview.addEventListener('pointercancel',event=>{
  if(localDrag?.id!==event.pointerId)return;
  localDrag=null;preview.style.cursor='';drawHighlights();
 });
 preview.addEventListener('pointerup',event=>{
  if(!local||localDrag?.id!==event.pointerId)return;
  if(localDrag.pan){localDrag=null;preview.style.cursor='';return;}
  const end=sourcePoint(event,preview),rect=sourceRect(localDrag.start,end);
  localDrag=null;
  const pixel=1/preview.getScreenCTM().a;
  if(Math.hypot(rect.w,rect.h)>4*pixel){
   const hits=marquee(previewItems,rect);
   if(hits.length)local.ids=mergeMarquee(local.ids,hits,event.altKey);
   else local.ids.clear();
  }else{
   const hit=candidateAtPoint(previewItems,end,currentPage().individual?0:10*pixel);
   if(hit)local.ids=mergeCandidateIds(local.ids,hit.id);
   else local.ids.clear();
  }
  if(!local.ids.size)local.entry=null;
  count.textContent=local.ids.size?'已选换算范围 · 点击空白清除':'框选标注对应的图案';
  drawHighlights();updateSize();
 });
 sourceCanvas.addEventListener('wheel',event=>{
  if(applying)return;
  event.preventDefault();
  if(drag||!event.deltaY)return;
  view=zoomView(currentPage().source_box,view,sourcePoint(event),event.deltaY);
  drawSource();
 },{passive:false});
 sourceCanvas.addEventListener('pointerdown',event=>{
  if(applying||drag||![0,1].includes(event.button))return;
  if(local&&event.button!==1)return;
  event.preventDefault();sourceCanvas.focus({preventScroll:true});
  drag={id:event.pointerId,start:sourcePoint(event),client:{x:event.clientX,y:event.clientY},
   pan:space||event.button===1,subtract:event.altKey,view:view||currentPage().source_box};
  sourceCanvas.setPointerCapture(event.pointerId);
  if(drag.pan)sourceCanvas.style.cursor='grabbing';
 });
 sourceCanvas.addEventListener('pointermove',event=>{
  if(drag?.id!==event.pointerId)return;
  if(drag.pan){
   const scale=sourceCanvas.getScreenCTM().a;
   view=panView(drag.view,event.clientX-drag.client.x,event.clientY-drag.client.y,scale);
  }else drag.current=sourcePoint(event);
  drawSource();
 });
 sourceCanvas.addEventListener('pointerup',event=>{
  if(drag?.id!==event.pointerId)return;
  const active=drag,page=currentPage(),end=sourcePoint(event);
  drag=null;drawSource();
  if(active.pan||local)return;
  if(Math.hypot(event.clientX-active.client.x,event.clientY-active.client.y)>4){
   const hits=marquee(page.candidates,sourceRect(active.start,end));
   commitSelection(mergeMarquee(currentSelection(),hits,active.subtract));
  }else{
   const candidate=candidateAt(end);
   if(active.subtract){
    if(candidate)commitSelection(mergeMarquee(currentSelection(),[candidate],true));
   }else commitSelection(candidate?mergeCandidateIds(currentSelection(),candidate.id):new Set());
  }
 });
 sourceCanvas.addEventListener('pointercancel',()=>{drag=null;drawSource();});
 function setSpace(on){space=on;if(!local&&!drag)sourceCanvas.style.cursor=on?'grab':'';}
 sourceCanvas.addEventListener('blur',()=>setSpace(false));
 grid.addEventListener('keyup',event=>{if(event.code==='Space')setSpace(false);});
 grid.addEventListener('keydown',event=>{
  if(applying||local||event.target.tagName==='INPUT')return;
  if(event.code==='Space'&&event.target===sourceCanvas){event.preventDefault();setSpace(true);}
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'){event.preventDefault();undoSelection();}
 });
 function render(){
  const page=currentPage();
  pageList.replaceChildren();
  for(const item of pages){
   const label=item.error?`${item.label} · 无法读取`:item.label;
   const row=button(label,()=>{
    if(activePageId===item.id)return;
    pageSizes.set(activePageId,{manual,useSource});
    activePageId=item.id;drag=null;view=null;
    manual=pageSizes.get(item.id)?.manual??null;
    useSource=pageSizes.get(item.id)?.useSource??false;
    render();
   },`picker-page${item.id===page.id?' active':''}`);
   row.disabled=Boolean(item.error)||applying||!!local;
   pageList.append(row);
   if(item.error)pageList.append(el('p','picker-page-error',item.error));
  }
  const selected=currentSelection();
  sourceStatus.textContent=page.individual?'完整框选 · Alt 框选扣除 · 滚轮缩放 · 中键平移':'单击选择，再次单击取消；拖动框选';
  count.textContent=selected.size?'已选内容':'请选择当前页面的内容';
  undoButton.disabled=applying||!!local||!histories.get(page.id)?.length;
  grid.classList.toggle('measuring',!!local);
  if(local){
   count.textContent='点选或框选 · 滚轮缩放 · 中键平移';
   sourceStatus.textContent='原稿只读 · 滚轮缩放 · 中键平移';
  }
  cancel.textContent=local?'取消换算':'取消';
  clearButton.disabled=applying||!selected.size||!!local;
  bounds=candidateBounds(selectedCandidates());
  if(!bounds){manual=null;useSource=false;}
  updateSize();submit.textContent=local?'应用换算':applying?'正在应用…':'确认使用';
  sourceCanvas.style.pointerEvents=applying?'none':'';
  drawSource();
  drawPreview();
 }
 const pending=project.schemes?.[0]?.size_mm?.w??asset.placement_width_mm;
 if(pending&&currentSelection().size){
  useSource=!project.schemes?.length&&asset.fit_source===true;
  if(!useSource)manual={key:'w',value:pending};
 }
 render();
 if(svgUnit instanceof Promise)svgUnit.then(unit=>{svgUnit=unit;updateSize();});
}

export function cleanupDialog(project,apply){
 const asset=project.asset;if(!asset)return;
 const review=new SelectionReview(asset.selected_ids||[],()=>render());
 const suggested=asset.objects.filter(o=>!o.reason).map(o=>o.id);
 const root=dialog('检查与清理 Logo',{canClose:()=>!review.applying});
 const grid=el('div','cleanup-grid'),source=el('div'),clean=el('div');
 source.append(el('p','cleanup-title','原始文件 · 点击对象切换保留'));clean.append(el('p','cleanup-title','当前已应用的干净素材'));
 const sourceBox=el('div','preview-box'),cleanBox=el('div','preview-box');
 const box=asset.source_box||{x:0,y:0,w:asset.width,h:asset.height};
 const svg=svgNode('svg',{viewBox:`${box.x} ${box.y} ${box.w} ${box.h}`});svg.style.touchAction='none';
 svg.append(svgNode('image',{href:fileURL(project,asset.source_preview||asset.source_svg),x:box.x,y:box.y,width:box.w,height:box.h}));sourceBox.append(svg);
 const cleanImage=el('img');cleanImage.src=fileURL(project,project.inputs.logo_preview);cleanImage.alt='已应用的干净 Logo';cleanBox.append(cleanImage);
 source.append(sourceBox);clean.append(cleanBox);grid.append(source,clean);
 root.append(grid,el('div','notice','自动判断仅供参考：底板、标注和轮廓文字可能识别不准。请检查原图；可多选候选合并，或框选需要保留的对象。右侧预览在“应用所选对象”后更新。'));
 const candidates=el('div','candidate-list');root.append(candidates);
 const controls=el('div','asset-actions'),list=el('div','object-list'),count=el('span','muted');
 let rectangleMode=false,start=null,drawn=null;
 const replaceSelection=ids=>review.update(selected=>{selected.clear();for(const id of ids)selected.add(id);});
 controls.append(button('全选',()=>replaceSelection(asset.objects.map(o=>o.id))),button('重置建议',()=>replaceSelection(suggested)),button('清空',()=>replaceSelection([])),button('框选对象',e=>{if(review.applying)return;rectangleMode=!rectangleMode;e.target.classList.toggle('active',rectangleMode);svg.style.cursor=rectangleMode?'crosshair':'';}),count);
 root.append(controls,list);
 const footer=el('div','dialog-footer');
 const applyButton=button('应用所选对象',async()=>{
  if(review.applying||!review.selected.size)return;
  try{await review.apply(apply);closeDialog();}catch(error){dialogError(root,error);}
 },'primary');
 footer.append(button('取消',closeDialog),applyButton);root.append(footer);

 function render(){
  const selected=review.selected;
  count.textContent=review.applying?'正在应用，请稍候…':`保留 ${selected.size} / ${asset.objects.length} 个对象`;
  list.replaceChildren();for(const old of svg.querySelectorAll('[data-object]'))old.remove();
  for(const object of asset.objects){
   const row=el('label','object-row'),check=el('input');check.type='checkbox';check.checked=selected.has(object.id);
   check.onchange=()=>review.update(ids=>{if(check.checked)ids.add(object.id);else ids.delete(object.id);});
   row.append(check,el('span','',object.label||object.id),el('small','',object.reason==='background'?'建议移除 · 底板':object.reason==='dimension'?'建议移除 · 标注':''));list.append(row);
   const b=object.box;if(!b)continue;
   const overlay=svgNode('rect',{x:b.x,y:b.y,width:b.w,height:b.h,fill:selected.has(object.id)?'#3d8b5220':'#b4684510',stroke:selected.has(object.id)?'#478e5b':'#b89a80','stroke-width':1,'vector-effect':'non-scaling-stroke','data-object':object.id});overlay.style.cursor='pointer';
   overlay.addEventListener('click',e=>{if(rectangleMode||review.applying)return;e.stopPropagation();review.update(ids=>{if(ids.has(object.id))ids.delete(object.id);else ids.add(object.id);});});svg.append(overlay);
  }
  candidates.replaceChildren();for(const candidate of asset.candidates||[]){
   const all=candidate.object_ids.every(id=>selected.has(id));
   const b=button('',()=>review.update(ids=>{for(const id of candidate.object_ids)all?ids.delete(id):ids.add(id);}),`candidate${all?' active':''}`);
   if(candidate.preview){const image=el('img');image.src=fileURL(project,candidate.preview);image.alt=candidate.label;b.append(image);}b.append(el('span','',candidate.label));candidates.append(b);
  }
  for(const control of root.querySelectorAll('button,input'))control.disabled=review.applying;
  applyButton.disabled=review.applying||!selected.size;applyButton.textContent=review.applying?'正在应用…':'应用所选对象';
  svg.style.pointerEvents=review.applying?'none':'';root.setAttribute('aria-busy',String(review.applying));
  if(review.applying&&start){start=null;drawn?.remove();drawn=null;}
 }
 const pt=e=>{const point=svg.createSVGPoint();point.x=e.clientX;point.y=e.clientY;return point.matrixTransform(svg.getScreenCTM().inverse());};
 svg.addEventListener('pointerdown',e=>{if(!rectangleMode||review.applying)return;start=pt(e);svg.setPointerCapture(e.pointerId);drawn=svgNode('rect',{fill:'#448b4920',stroke:'#448b49','stroke-width':1,'vector-effect':'non-scaling-stroke'});svg.append(drawn);});
 svg.addEventListener('pointermove',e=>{if(!start||review.applying)return;const end=pt(e),r={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(end.x-start.x),height:Math.abs(end.y-start.y)};for(const [k,v]of Object.entries(r))drawn.setAttribute(k,v);});
 svg.addEventListener('pointerup',e=>{if(!start||review.applying)return;const end=pt(e),r={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),w:Math.abs(end.x-start.x),h:Math.abs(end.y-start.y)};start=null;drawn.remove();drawn=null;review.update(ids=>{for(const object of asset.objects){const b=object.box;if(b&&b.x<r.x+r.w&&b.x+b.w>r.x&&b.y<r.y+r.h&&b.y+b.h>r.y)ids.add(object.id);}});});
 render();
}
