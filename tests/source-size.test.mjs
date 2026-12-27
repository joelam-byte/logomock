import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceSize,sourcePlacement,svgScale} from '../web/workspace/source-size.mjs';
import {reproject,newScheme,placementSize} from '../web/workspace/geometry.mjs';

test('optional dimensions keep the usual default and fit tall marks on both axes',()=>{
 const p=sample();
 assert.equal(placementSize(p,2).w,50);
 p.frames[0].h=60;
 assert.deepEqual(placementSize(p,.5),{w:15,h:30,oversized:false});
 p.asset.width=100;p.asset.height=200;
 p.asset.placement_width_mm=80;
 assert.equal(newScheme(p,'f','s'),null);
 p.asset.fit_source=true;
 assert.deepEqual(newScheme(p,'f','s').size_mm,{w:15,h:30});
 p.asset.fit_source=false;p.asset.placement_width_mm=12;
 assert.deepEqual(newScheme(p,'f','s').size_mm,{w:12,h:24});
});

function sample(source='art.ai'){
 const frame={id:'f',x:0,y:0,w:440,h:360};
 return {asset:{kind:'vector',width:519.88571,height:511.935,selected_ids:['mark','caption']},
  inputs:{logo_source:source,logo_svg:'clean.svg'},
  frames:[frame],calibration:{product_frame:frame,width_mm:220},
  schemes:[{frame_id:'f',size_mm:{w:50,h:50},offset_mm:{left:85,bottom:65}}]};
}

test('AI and PDF selection uses combined artwork bounds and keeps centre',()=>{
 for(const extension of ['ai','PDF']){
  const p=sample('art.'+extension),s=p.schemes[0];
  const size=sourceSize(p);
  assert.deepEqual([size.w.toFixed(2),size.h.toFixed(2)],['137.55','135.45']);
  Object.assign(s,sourcePlacement(p,s,size));
  const next=reproject(p),r=next.schemes[0].logo_px;
  assert.equal(r.x+r.w/2,220);
  assert.equal(r.y+r.h/2,180);
  assert.deepEqual(next.schemes[0].size_mm,size);
 }
});

test('SVG needs explicit physical units, bitmap and unconfirmed selection have no size',()=>{
 const box={x:5,y:10,w:400,h:200},p=sample('art.svg');
 assert.equal(svgScale('400px','200px',box),null);
 assert.equal(svgScale('200mm','10cm',box),.5);
 assert.equal(svgScale('100mm','100mm',box,'none'),null);
 assert.equal(sourceSize(p),null);
 assert.equal(sourceSize(p,.5).w,p.asset.width*.5);
 assert.equal(sourceSize(sample('image.png')),null);
 p.asset.selected_ids=[];
 assert.equal(sourceSize(p,.5),null);
});

test('oversized source is not silently scaled down and a near-edge placement stays inside',()=>{
 const p=sample(),s=p.schemes[0];
 s.offset_mm={left:170,bottom:0};
 assert.equal(sourcePlacement(p,s,{w:80,h:181}),null);
 assert.deepEqual(sourcePlacement(p,s,{w:80,h:80}).offset_mm,{left:140,bottom:0});
});
