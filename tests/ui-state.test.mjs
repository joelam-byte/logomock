import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPrimaryAction, canCustomerExport, suggestedFilename, selectedProjectName, taskActionState } from '../web/workspace/state.mjs';
import { pageSelections, selectionForPage, togglePageCandidate, previewLayout, candidatesIntersecting, candidateAtPoint, clearPageSelection, pickerReady } from '../web/workspace/assets.mjs';
import {candidateBounds,localDimensions,fullyContained,mergeMarquee,zoomView,panView} from '../web/workspace/assets.mjs';

test('local preview keeps the cursor anchor and pans in screen pixels without moving artwork',()=>{
 const box={x:0,y:0,w:480,h:380},at={x:120,y:95};
 let view=zoomView(box,null,at,-1);
 assert.equal((at.x-view.x)/view.w,.25);
 assert.equal((at.y-view.y)/view.h,.25);
 assert.equal(zoomView(box,view,at,1),null);
 const moved=panView(view,20,-10,.5);
 assert.deepEqual(moved,{x:-16,y:39,w:384,h:304});
 const part={id:'art',box:{x:120,y:95,w:20,h:10}};
 const rect={x:moved.x+68/.5,y:moved.y+28/.5,w:10/.5,h:5/.5};
 assert.deepEqual(fullyContained([part],rect),[part]);
 for(let i=0;i<25;i++)view=zoomView(box,view,at,-1);
 assert.equal(view.w,15);
 assert.deepEqual(box,{x:0,y:0,w:480,h:380});
});

test('individual artwork requires complete enclosure on both axes, including thin strokes',()=>{
 const mark={id:'letter',box:{x:10,y:20,w:10,h:10}};
 const line={id:'line',box:{x:11,y:24,w:6,h:.2}};
 const bg={id:'bg',box:{x:0,y:0,w:400,h:200}};
 const parts=[mark,line,bg];
 assert.deepEqual(fullyContained(parts,mark.box),[mark,line]);
 for(const edge of [{x:10.01},{y:20.01},{w:9.99},{h:9.99}]){
  assert.deepEqual(fullyContained(parts,{...mark.box,...edge}),[line]);
 }
 const picked=mergeMarquee(new Set(['seal']),fullyContained(parts,mark.box));
 const clean=mergeMarquee(picked,fullyContained(parts,line.box),true);
 assert.deepEqual([...clean],['seal','letter']);
 assert.ok(picked.has('line'));
});

test('partial dimensions use original geometry and include whitespace between parts',()=>{
 for(const scale of [1,.6684,.21]){
  const piece=(x,y,w,h)=>({box:{x:x*scale,y:y*scale,w:w*scale,h:h*scale}});
  const [mark,art,caption]=[piece(0,0,15,15),piece(30,20,70,45),piece(40,75,50,5)];
  const all=candidateBounds([mark,art,caption]);
  const result=localDimensions(all,[art],'w',105);
  assert.ok(Math.abs(result.w-150)<1e-8&&Math.abs(result.h-120)<1e-8);
  const multi=localDimensions(all,[art,caption],'h',90);
  assert.ok(Math.abs(multi.w-150)<1e-8&&Math.abs(multi.partW-105)<1e-8);
  assert.equal(localDimensions(all,[],'h',20),null);
  assert.equal(localDimensions(all,[art],'w',0),null);
 }
});
import { formatVersionLabel, versionActionState } from '../web/workspace/versions.mjs';
import * as persistence from '../web/workspace/persistence.mjs';

const readyProject = () => ({
  name: '客户 A',
  inputs: {
    bag_image: 'input/bag.png',
    logo_source: 'input/source.svg',
    logo_preview: 'input/clean.png',
  },
  asset: { selected_candidate_ids: ['page-0001--candidate-1'] },
  calibration: { product_frame: { x: 0, y: 0, w: 400, h: 300 }, width_mm: 200, locked: true },
  frames: [{ id: 'front', x: 0, y: 0, w: 400, h: 300, locked: true }],
  schemes: [{
    id: 'active',
    frame_id: 'front',
    size_mm: { w: 50, h: 25 },
    offset_mm: { left: 20, bottom: 20 },
    logo_px: { x: 40, y: 210, w: 100, h: 50 },
  }],
});

test('workflow exposes only the next unmet business action', () => {
  assert.equal(nextPrimaryAction(null), 'create-task');
  assert.equal(nextPrimaryAction({ inputs: {}, schemes: [] }), 'upload-bag');
  assert.equal(nextPrimaryAction({ inputs: { bag_image: 'bag.png' }, schemes: [] }), 'upload-logo');
  assert.equal(nextPrimaryAction({ inputs: { bag_image: 'bag.png', logo_source: 'source.ai' }, schemes: [] }), 'analyze-logo');
  assert.equal(nextPrimaryAction({ ...readyProject(), calibration: { width_mm: 0 } }), 'calibrate');
  assert.equal(nextPrimaryAction({ ...readyProject(), schemes: [] }), 'place-logo');
  assert.equal(nextPrimaryAction(readyProject()), 'export-customer');
});

test('a calibrated product must be locked before moving on to Logo import', () => {
  const project = {
    inputs: { bag_image: 'input/bag.png' },
    calibration: { product_frame: { x: 20, y: 30, w: 400, h: 300 }, width_mm: 200 },
    frames: [],
    schemes: [],
  };

  assert.equal(nextPrimaryAction(project), 'lock-product');
  project.calibration.locked = true;
  assert.equal(nextPrimaryAction(project), 'upload-logo');
});

test('a created print area must be locked before placing the Logo', () => {
  const project = readyProject();
  project.schemes = [];
  project.calibration.locked = true;
  project.frames[0].locked = false;

  assert.equal(nextPrimaryAction(project), 'lock-frame');
  project.frames[0].locked = true;
  assert.equal(nextPrimaryAction(project), 'place-logo');
});

test('customer export requires one calibrated active placement', () => {
  assert.equal(canCustomerExport({ calibration: { width_mm: 0 }, schemes: [] }), false);
  assert.equal(canCustomerExport(readyProject()), true);
});

test('suggested customer image uses the task name', () => {
  assert.equal(suggestedFilename(readyProject()), '客户 A_效果图.png');
});

test('task selection captures the selected name before asynchronous work starts', () => {
  const event = { currentTarget: { value: '002' } };

  assert.equal(selectedProjectName(event), '002');
});

test('copying and deleting stay unavailable until a task is selected', () => {
  assert.deepEqual(taskActionState(null), { canClone: false, canDelete: false });
  assert.deepEqual(taskActionState(readyProject()), { canClone: true, canDelete: true });
});

test('page selection stays isolated and preview keeps source positions', () => {
  const selections = pageSelections({
    pages: [
      { id: 'page-0001', candidates: [{ id: 'page-0001--candidate-1' }] },
      { id: 'page-0002', candidates: [{ id: 'page-0002--candidate-1' }, { id: 'page-0002--candidate-2' }] },
    ],
    selected_candidate_ids: ['page-0001--candidate-1'],
  });
  const changed = togglePageCandidate(selections, 'page-0002', 'page-0002--candidate-2');

  assert.deepEqual([...selectionForPage(changed, 'page-0001')], ['page-0001--candidate-1']);
  assert.deepEqual([...selectionForPage(changed, 'page-0002')], ['page-0002--candidate-2']);
  const layout = previewLayout([
    { id: 'm', box: { x: 10, y: 30, w: 20, h: 40 } },
    { id: 'e', box: { x: 70, y: 30, w: 20, h: 40 } },
  ], { width: 240, height: 120 });
  assert.equal(layout.items.find(item => item.id === 'm').x, 24);
  assert.equal(layout.items.find(item => item.id === 'e').x, 168);
  assert.equal(pickerReady(selectionForPage(changed, 'page-0002')), true);
  assert.equal(pickerReady(new Set()), false);
});

test('drag selection returns only candidates intersecting the current source rectangle', () => {
  const selected = candidatesIntersecting([
    { id: 'm', box: { x: 10, y: 10, w: 20, h: 30 } },
    { id: 'e', box: { x: 50, y: 10, w: 20, h: 30 } },
    { id: 'dot', box: { x: 150, y: 10, w: 20, h: 30 } },
  ], { x: 5, y: 5, w: 80, h: 40 });

  assert.deepEqual(selected.map(item => item.id), ['m', 'e']);
});

test('marquee excludes surrounding paper and nearby guides but retains selectable artwork',()=>{
  const part=(id,x,y,w,h,reason)=>({id,box:{x,y,w,h},object_ids:[id],reason});
  const parts=[part('bg',0,0,400,200,'background'),part('art',50,40,80,30),
    part('seal',12,12,20,20),part('vertical',132,40,1,30,'dimension'),
    part('horizontal',50,72,80,1,'dimension'),part('note',138,45,25,8)];
  const pick=(x,y,w,h)=>candidatesIntersecting(parts,{x,y,w,h},parts).map(c=>c.id);
  assert.deepEqual(pick(45,36,97,42),['art']);
  assert.deepEqual(pick(10,10,132,68),['art','seal']);
  assert.deepEqual(pick(131,38,4,35),['vertical']);
  assert.equal(candidateAtPoint(parts,{x:300,y:100}).id,'bg');
  const mark=[parts[1],parts[4]];
  assert.equal(candidatesIntersecting(mark,{x:40,y:30,w:100,h:60},mark).length,2);
});

test('thin candidates receive a usable hit area and win over larger overlapping candidates', () => {
  const hit = candidateAtPoint([
    { id: 'logo', box: { x: 0, y: 0, w: 100, h: 60 } },
    { id: 'line', box: { x: 10, y: 30, w: 40, h: 0.6 } },
  ], { x: 30, y: 31 }, 10);

  assert.equal(hit.id, 'line');
});

test('clearing an empty page selection does not affect another page', () => {
  const selections = new Map([
    ['page-0001', new Set(['page-0001--logo'])],
    ['page-0002', new Set(['page-0002--logo'])],
  ]);

  const cleared = clearPageSelection(selections, 'page-0001');

  assert.deepEqual([...selectionForPage(cleared, 'page-0001')], []);
  assert.deepEqual([...selectionForPage(cleared, 'page-0002')], ['page-0002--logo']);
});

test('version UI protects read-only legacy records and formats internal labels', () => {
  assert.equal(formatVersionLabel({ number: 2, read_only: false }), '第 2 版');
  assert.equal(versionActionState({ read_only: true }).canDelete, false);
  assert.equal(versionActionState({ read_only: true }).canRestore, true);
  assert.equal(versionActionState({ read_only: false }).canDelete, true);
});

test('production export asks for the selected frozen version', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (path, options) => {
    request = { path, options };
    return { ok: true, json: async () => ({ ok: true, data: { files: ['output/production/version-0001/印刷定位图.png'] } }) };
  };
  try {
    const result = await persistence.productionExport({ name: '客户 A' }, 'version-0001');
    assert.deepEqual(result.files, ['output/production/version-0001/印刷定位图.png']);
    assert.equal(request.path, '/api/projects/%E5%AE%A2%E6%88%B7%20A/versions/version-0001/production-export');
    assert.deepEqual(request.options, { method: 'POST' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
