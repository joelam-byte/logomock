from pathlib import Path
from xml.etree import ElementTree as ET
import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from pypdf import PdfWriter

from app.main import app
from app.engine.base import EngineError
from app.models import Asset, AssetObject, AssetPage, Candidate, Inputs, Rect
from app.routers import convert, project as repo
from app.services import pdf_pages
from app.services import assets, svg_document as svg
from app.services.svg_document import prepare_svg, select_svg
from app.services.assets import classify_objects, group_candidates, suggested_candidate_ids
from app.services.raster_assets import clean_raster

NS = '{http://www.w3.org/2000/svg}'


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(repo, 'PROJECTS_DIR', tmp_path / 'projects')
    with TestClient(app) as value:
        yield value


def data(response):
    body = response.json()
    assert body['ok'], body
    return body['data']


def test_page_count_reads_all_pdf_pages(tmp_path):
    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    writer.add_blank_page(width=100, height=100)
    source = tmp_path / 'two-pages.pdf'
    with source.open('wb') as stream:
        writer.write(stream)

    assert pdf_pages.page_count(source) == 2


def test_new_vector_picker_indexes_leaves_and_previews_without_saving(client,monkeypatch):
    data(client.post('/api/projects',json={'name':'sample'}))
    folder=repo.input_dir('sample')
    source=folder/'demo.svg'
    source.write_text('''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
      <defs><clipPath id="cut"><circle cx="10" cy="10" r="10"/></clipPath></defs>
      <g><rect id="paper" width="200" height="100"/><g transform="translate(10 10)">
      <path id="letter" fill-rule="evenodd" d="M0 0h20v20H0z M5 5h10v10H5z"/>
      <rect id="other" clip-path="url(#cut)" width="20" height="20"/></g></g></svg>''')
    class Engine:
        def available(self):return True
        def query_all(self,path):
            return {'page-0001--paper':(0,0,200,100),'page-0001--letter':(10,10,20,20),
                    'page-0001--other':(10,10,20,20)}
        def svg_to_png(self,src,png,*,width):
            Image.new('RGBA',(200,100)).save(png)
    monkeypatch.setattr(convert,'get_engine',Engine)
    item=repo.load('sample')
    item.inputs.logo_source='input/demo.svg'
    repo.save('sample',item)
    saved=data(client.post('/api/projects/sample/convert'))
    asset=saved['asset']
    page=asset['pages'][0]
    assert page['individual'] and len(page['candidates'])==3
    assert not asset['selected_ids'] and len(list(folder.rglob('*.png')))==1
    url='/api/projects/sample/asset/preview'
    payload={'candidate_ids':['page-0001--letter'],'asset_id':asset['id']}
    response=client.post(url,json=payload)
    assert response.headers['content-type'].startswith('image/svg+xml')
    letter,=svg.drawable_elements(ET.fromstring(response.content))
    assert letter.get('fill-rule')=='evenodd' and letter.get('d').count('M')==2
    payload['candidate_ids']=['page-0001--other']
    clipped=ET.fromstring(client.post(url,json=payload).content)
    assert clipped.find('.//'+NS+'clipPath') is not None
    assert 'url(#' in next(svg.drawable_elements(clipped)).get('clip-path')
    payload['asset_id']='stale'
    assert not client.post(url,json=payload).json()['ok']
    assert repo.load('sample').revision==saved['revision']


def test_grouped_wordmark_is_one_candidate_but_nested_background_is_separate(tmp_path):
    source = tmp_path / 'source.svg'
    source.write_text('''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
      <g id="logo"><rect id="background" width="200" height="100" fill="white"/>
        <g id="word"><path id="s" d="M20 20h10v20H20z"/><path id="t" d="M35 20h10v20H35z"/></g>
      </g><text id="dimension" x="20" y="90">50 mm</text>
    </svg>''')
    root = svg.prefix_ids(svg.prepare_svg(source), 'page-0001--')
    objects = [
        AssetObject(id='page-0001--background', label='对象 1', box={'x': 0, 'y': 0, 'w': 200, 'h': 100}, reason='background', selected=False),
        AssetObject(id='page-0001--s', label='对象 2', box={'x': 20, 'y': 20, 'w': 10, 'h': 20}, selected=True),
        AssetObject(id='page-0001--t', label='对象 3', box={'x': 35, 'y': 20, 'w': 10, 'h': 20}, selected=True),
        AssetObject(id='page-0001--dimension', label='对象 4', box={'x': 20, 'y': 82, 'w': 40, 'h': 8}, reason='dimension', selected=False),
    ]

    page = assets.group_page_candidates(root, objects, page_id='page-0001', page_number=1)
    by_members = {frozenset(candidate.object_ids) for candidate in page.candidates}

    assert frozenset({'page-0001--s', 'page-0001--t'}) in by_members
    assert frozenset({'page-0001--background'}) in by_members
    assert frozenset({'page-0001--dimension'}) in by_members


def test_generated_pdf_layer_splits_distant_logos_but_keeps_each_logo_together(tmp_path):
    source = tmp_path / 'source.svg'
    source.write_text('''<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 500 200">
      <g id="layer-MC0" inkscape:label="Imported Layer">
        <rect id="top-symbol" x="17" y="21" width="98" height="58"/>
        <rect id="top-word" x="125" y="21" width="157" height="58"/>
        <rect id="lower-symbol" x="54" y="124" width="58" height="58"/>
        <rect id="lower-slash" x="114" y="124" width="38" height="57"/>
        <rect id="lower-word" x="162" y="124" width="157" height="58"/>
        <circle id="separate-dot" cx="444" cy="88" r="41"/>
      </g>
    </svg>''')
    root = svg.prefix_ids(svg.prepare_svg(source), 'page-0001--')
    boxes = {
        'top-symbol': (17, 21, 98, 58), 'top-word': (125, 21, 157, 58),
        'lower-symbol': (54, 124, 58, 58), 'lower-slash': (114, 124, 38, 57),
        'lower-word': (162, 124, 157, 58), 'separate-dot': (403, 47, 82, 82),
    }
    objects = [AssetObject(
        id=f'page-0001--{ident}', label=ident,
        box={'x': x, 'y': y, 'w': width, 'h': height}, selected=True,
    ) for ident, (x, y, width, height) in boxes.items()]

    page = assets.group_page_candidates(root, objects, page_id='page-0001', page_number=1)
    by_members = {frozenset(candidate.object_ids) for candidate in page.candidates}

    assert by_members == {
        frozenset({'page-0001--top-symbol', 'page-0001--top-word'}),
        frozenset({'page-0001--lower-symbol', 'page-0001--lower-slash', 'page-0001--lower-word'}),
        frozenset({'page-0001--separate-dot'}),
    }


def uploaded_two_page_pdf_project(client):
    data(client.post('/api/projects', json={'name': 'sample'}))
    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    writer.add_blank_page(width=100, height=100)
    source = io.BytesIO()
    writer.write(source)
    return data(client.post('/api/projects/sample/upload/logo', files={'file': ('source.pdf', source.getvalue(), 'application/pdf')}))


def test_analysis_keeps_failed_second_page_visible_and_does_not_silently_drop_it(monkeypatch, client):
    uploaded_two_page_pdf_project(client)

    class Engine:
        def available(self):
            return True

        def to_svg_page(self, _source, destination, number):
            destination.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect id="shape-{number}" width="20" height="10"/></svg>')

    def analyse_page(_path, _engine, _root, page_id, number):
        if number == 2:
            raise EngineError('CONVERT_FAILED', '页面内容损坏')
        return AssetPage(
            id=page_id, number=number, label=f'页面 {number}', source_svg='input/page.svg',
            source_preview='input/page.png', source_box={'x': 0, 'y': 0, 'w': 100, 'h': 50},
            candidates=[Candidate(id=f'{page_id}--candidate-1', label='组 1', object_ids=[f'{page_id}--mark'], box={'x': 10, 'y': 10, 'w': 40, 'h': 20})],
        )

    monkeypatch.setattr(convert, 'get_engine', lambda: Engine())
    monkeypatch.setattr(assets, 'analyse_svg_page', analyse_page)
    monkeypatch.setattr(
        convert,
        'apply_candidates',
        lambda asset, _ids, _root, _engine: (asset, 'input/clean.svg', 'input/clean.png'),
        raising=False,
    )

    result = data(client.post('/api/projects/sample/convert'))

    assert [page['number'] for page in result['asset']['pages']] == [1, 2]
    assert result['asset']['pages'][0]['error'] is None
    assert '第 2 页' in result['asset']['pages'][1]['error']


def test_convert_keeps_multiple_candidates_for_manual_selection(monkeypatch, client):
    data(client.post('/api/projects', json={'name': 'sample'}))
    item = repo.load('sample')
    source = repo.input_dir('sample') / 'logo-source.ai'
    source.write_bytes(b'%PDF-1.7')
    item.inputs.logo_source = source.relative_to(repo.project_dir('sample')).as_posix()
    repo.save('sample', item)

    asset = Asset(
        id='asset', kind='vector', width=40, height=20,
        pages=[AssetPage(
            id='page-0001', number=1, label='页面 1',
            candidates=[
                Candidate(id='page-0001--candidate-1', label='组 1', object_ids=['page-0001--word'], box={'x': 10, 'y': 10, 'w': 40, 'h': 20}),
                Candidate(id='page-0001--candidate-2', label='组 2', object_ids=['page-0001--mark'], box={'x': 70, 'y': 10, 'w': 20, 'h': 20}),
            ],
        )],
        selected_candidate_ids=[], selected_ids=[],
    )
    monkeypatch.setattr(convert, 'analyse_source', lambda *_args: asset)

    def fail_apply(*_args):
        raise AssertionError('分析阶段不应应用空的候选列表')

    monkeypatch.setattr(convert, 'apply_candidates', fail_apply)

    result = data(client.post('/api/projects/sample/convert'))

    assert result['asset']['selected_candidate_ids'] == []
    assert result['inputs']['logo_preview'] is None


def ready_multi_candidate_project(client):
    data(client.post('/api/projects', json={'name': 'sample'}))
    item = repo.load('sample')
    first = Candidate(id='page-0001--candidate-1', label='组 1', object_ids=['page-0001--word'], box={'x': 10, 'y': 10, 'w': 40, 'h': 20})
    second = Candidate(id='page-0001--candidate-2', label='对象 1', object_ids=['page-0001--mark'], box={'x': 70, 'y': 10, 'w': 20, 'h': 20})
    page = AssetPage(id='page-0001', number=1, label='页面 1', source_svg='input/source.svg', source_preview='input/source.png', source_box={'x': 0, 'y': 0, 'w': 100, 'h': 60}, candidates=[first, second])
    item.asset = Asset(id='asset', kind='vector', pages=[page], selected_candidate_ids=[], selected_ids=[], width=40, height=20)
    item.inputs = Inputs(logo_source='input/source.pdf')
    repo.save('sample', item)
    return item.model_dump(), [first.id, second.id]


def test_select_candidates_unions_only_their_server_side_objects(client, monkeypatch):
    _project, candidate_ids = ready_multi_candidate_project(client)
    seen = {}

    def fake_apply(asset, chosen_ids, _project_root, _engine):
        seen['candidate_ids'] = chosen_ids
        asset.selected_candidate_ids = chosen_ids
        asset.selected_ids = ['page-0001--word', 'page-0001--mark']
        return asset, 'input/clean.svg', 'input/clean.png'

    monkeypatch.setattr(convert, 'apply_candidates', fake_apply)

    saved = data(client.post('/api/projects/sample/asset/select', json={'candidate_ids': candidate_ids}))

    assert saved['asset']['selected_candidate_ids'] == candidate_ids
    assert seen['candidate_ids'] == candidate_ids
    assert saved['asset']['selected_ids'] == ['page-0001--word', 'page-0001--mark']


def test_optional_selection_size_survives_before_calibration(client,monkeypatch):
    _,ids=ready_multi_candidate_project(client)
    def apply(asset,chosen,*args):
        asset.selected_candidate_ids=chosen
        return asset,'input/clean.svg','input/clean.png'
    monkeypatch.setattr(convert,'apply_candidates',apply)
    endpoint='/api/projects/sample/asset/select'
    data(client.post(endpoint,json={'candidate_ids':ids,'placement_width_mm':37.5}))
    assert repo.load('sample').asset.placement_width_mm==37.5
    assert not client.post(endpoint,json={'candidate_ids':ids,'placement_width_mm':-1}).json()['ok']
    assert repo.load('sample').asset.placement_width_mm==37.5
    data(client.post(endpoint,json={'candidate_ids':ids,'placement_width_mm':None}))
    assert repo.load('sample').asset.placement_width_mm is None


def test_apply_candidates_rejects_a_selection_spanning_two_pages(tmp_path):
    asset = Asset(
        id='asset', kind='vector', width=10, height=10,
        pages=[
            AssetPage(id='page-0001', number=1, label='页面 1', candidates=[
                Candidate(id='page-0001--candidate-1', label='组 1', object_ids=['page-0001--a'], box={'x': 0, 'y': 0, 'w': 10, 'h': 10}),
            ]),
            AssetPage(id='page-0002', number=2, label='页面 2', candidates=[
                Candidate(id='page-0002--candidate-1', label='组 1', object_ids=['page-0002--b'], box={'x': 0, 'y': 0, 'w': 10, 'h': 10}),
            ]),
        ],
    )

    with pytest.raises(ValueError, match='一次只能从一个页面选择'):
        assets.apply_candidates(
            asset,
            ['page-0001--candidate-1', 'page-0002--candidate-1'],
            tmp_path,
            object(),
        )


def test_svg_selection_preserves_group_transforms_defs_and_nonzero_origin(tmp_path):
    source = tmp_path/'source.svg'
    source.write_text('''<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 100 60" fill="red"><defs><clipPath id="clip"><rect width="40" height="20"/></clipPath></defs><g transform="translate(20 30)"><rect id="logo" width="40" height="20" clip-path="url(#clip)"/><rect id="noise" x="70" width="10" height="10"/></g></svg>''')
    root = prepare_svg(source)
    result = select_svg(root,{'logo'},Rect(x=20,y=30,w=40,h=20))
    parsed = ET.fromstring(result)
    assert parsed.get('viewBox') == '20 30 40 20'
    assert parsed.find(NS+'svg').get('fill') == 'red'
    assert parsed.find(f'.//{NS}g').get('transform') == 'translate(20 30)'
    assert parsed.find(f'.//*[@id="noise"]').get('display') == 'none'
    assert parsed.find(f'.//*[@id="clip"]') is not None


def test_svg_rejects_active_and_external_content(tmp_path):
    for payload in ['<script/>','<image href="file:///C:/secret.png"/>','<style>@import "https://evil.test/x";</style>']:
        file = tmp_path/'bad.svg'
        file.write_text(f'<svg xmlns="http://www.w3.org/2000/svg">{payload}</svg>')
        with pytest.raises(ValueError):
            prepare_svg(file)


def test_product_drawing_separates_enclosing_path_and_label_across_guide():
    def shape(ident,x,y,w,h,straight=False):
        return dict(id=ident,box=dict(x=x,y=y,w=w,h=h),straight=straight)

    items=[shape('note',5,2,40,5),shape('bag',10,10,160,140),
           shape('seal',20,20,20,20),shape('art',60,60,60,60),
           shape('caption',70,126,40,5),shape('guide',122,50,1,80,True),
           shape('label',124,80,15,10)]
    objects=classify_objects(items,Rect(x=0,y=0,w=200,h=180))
    page=assets.group_page_candidates(ET.Element('svg'),objects,page_id='p',page_number=1)
    assert objects[1].reason=='background'
    assert objects[5].reason=='dimension'
    assert sorted(c.object_ids for c in page.candidates)==sorted([[item['id']] for item in items])


@pytest.mark.parametrize('scale',[1,.67,.32])
def test_drawing_frame_follows_outer_guides_at_smaller_scales(scale):
    def shape(name,x,y,w,h,straight=False):
        return dict(id=name,box=dict(x=x*scale,y=y*scale,w=w*scale,h=h*scale),straight=straight)
    shapes=[shape('panel',20,20,220,180),shape('seal',45,36,25,25),
            shape('mark',80,80,105,99),shape('width',21,205,219,1,True),
            shape('height',248,23,1,176,True)]
    page=Rect(w=400,h=300)
    assert classify_objects(shapes,page)[0].reason=='background'
    if scale<1:
        assert classify_objects(shapes[:-1],page)[0].reason is None


def test_preview_batch_retries_missing_png_and_cleans_temporary_files(tmp_path):
    root=ET.fromstring('<svg width="200" height="100"><path id="a"/><path id="b"/></svg>')
    jobs=[(tmp_path/f'{name}.png',{name},Rect(x=0,y=0,w=w,h=h))
          for name,w,h in [('a',200,100),('b',1,100)]]
    calls=[]
    class Engine:
        def preview_batch(self,paths):
            calls.append(len(paths))
            assert ET.parse(paths[1]).getroot().get('height')=='320'
            Image.new('RGBA',(320,160)).save(paths[0].with_suffix('.png'))
        def svg_to_png(self,src,png,*,width):
            calls.append(width)
            Image.new('RGBA',(width,320)).save(png)
    assets._vector_previews(root,jobs,Engine(),320)
    assert calls==[2,3]
    assert set(tmp_path.iterdir())=={job[0] for job in jobs}
    assert len(list(svg.drawable_elements(root)))==2


def test_locked_scratch_svg_does_not_discard_preview(tmp_path,monkeypatch):
    import tempfile
    monkeypatch.setattr(tempfile,'tempdir',str(tmp_path))
    target=tmp_path/'project'
    target.mkdir()
    root=ET.fromstring('<svg width="20" height="20"><path id="a"/><path id="b"/></svg>')
    jobs=[(target/f'{name}.png',{name},Rect(w=10,h=10)) for name in ('a','b')]
    handles=[]
    class Engine:
        def preview_batch(self,paths):
            for path in paths:
                Image.new('RGBA',(10,10)).save(path.with_suffix('.png'))
            handles.append(paths[0].open('rb'))
    try:
        assets._vector_previews(root,jobs,Engine(),320)
        assert not Path(handles[0].name).is_relative_to(target)
        for png,_,_ in jobs:
            with Image.open(png) as im:
                im.verify()
    finally:
        for handle in handles:
            handle.close()


def test_background_and_measurement_suggestions_do_not_remove_brand_text():
    items = [dict(id='bg',label='path',box=dict(x=0,y=0,w=200,h=100),tag='rect',text=''),
             dict(id='mark',label='path',box=dict(x=20,y=30,w=40,h=30),tag='path',text=''),
             dict(id='dim',label='text',box=dict(x=20,y=70,w=40,h=8),tag='text',text='50 mm'),
             dict(id='brand',label='text',box=dict(x=70,y=30,w=40,h=10),tag='text',text='GTTK')]
    objects = classify_objects(items,Rect(x=0,y=0,w=200,h=100))
    assert {o.id:o.reason for o in objects} == {'bg':'background','mark':None,'dim':'dimension','brand':None}
    assert next(o for o in objects if o.id=='brand').selected


def test_separated_artwork_produces_candidates_while_nearby_parts_stay_together():
    items=[dict(id='a',label='a',box=dict(x=0,y=0,w=20,h=20),tag='path',text=''),
           dict(id='b',label='b',box=dict(x=21,y=0,w=5,h=20),tag='path',text=''),
           dict(id='c',label='c',box=dict(x=100,y=0,w=25,h=20),tag='path',text='')]
    objects=classify_objects(items,Rect(x=0,y=0,w=200,h=100))
    groups=group_candidates(objects)
    assert {frozenset(g.object_ids) for g in groups} == {frozenset({'a','b'}),frozenset({'c'})}


def test_visual_rows_stay_separate_and_advisory_lines_follow_logo_candidates():
    root = ET.fromstring('<svg xmlns="http://www.w3.org/2000/svg"><g id="layer-MC0"/></svg>')
    objects = [
        AssetObject(id='word-a', label='对象 1', box={'x': 0, 'y': 0, 'w': 20, 'h': 20}),
        AssetObject(id='word-b', label='对象 2', box={'x': 21, 'y': 0, 'w': 20, 'h': 20}),
        AssetObject(id='label-a', label='对象 3', box={'x': 4, 'y': 27, 'w': 6, 'h': 7}),
        AssetObject(id='label-b', label='对象 4', box={'x': 16, 'y': 27, 'w': 6, 'h': 7}),
        AssetObject(id='line-left', label='对象 5', box={'x': 0, 'y': 36, 'w': 16, 'h': 0.6}, reason='dimension', selected=False),
        AssetObject(id='line-right', label='对象 6', box={'x': 30, 'y': 36, 'w': 16, 'h': 0.6}, reason='dimension', selected=False),
    ]

    page = assets.group_page_candidates(root, objects, page_id='page-0001', page_number=1)

    assert [candidate.object_ids for candidate in page.candidates] == [
        ['word-a', 'word-b'],
        ['label-a', 'label-b'],
        ['line-left'],
        ['line-right'],
    ]


def test_initial_selection_is_empty_when_multiple_normal_candidates_exist():
    page = AssetPage(
        id='page-0001', number=1, label='页面 1',
        objects=[
            AssetObject(id='logo-a', label='对象 1', box={'x': 0, 'y': 0, 'w': 20, 'h': 20}),
            AssetObject(id='logo-b', label='对象 2', box={'x': 40, 'y': 0, 'w': 20, 'h': 20}),
            AssetObject(id='line', label='对象 3', box={'x': 0, 'y': 30, 'w': 20, 'h': 0.6}, reason='dimension', selected=False),
        ],
        candidates=[
            Candidate(id='logo-candidate', label='组 1', object_ids=['logo-a'], box={'x': 0, 'y': 0, 'w': 20, 'h': 20}),
            Candidate(id='second-candidate', label='组 2', object_ids=['logo-b'], box={'x': 40, 'y': 0, 'w': 20, 'h': 20}),
            Candidate(id='line-candidate', label='对象 1', object_ids=['line'], box={'x': 0, 'y': 30, 'w': 20, 'h': 0.6}),
        ],
    )

    assert suggested_candidate_ids(page) == []


def test_initial_selection_uses_the_only_normal_candidate():
    page = AssetPage(
        id='page-0001', number=1, label='页面 1',
        objects=[
            AssetObject(id='logo', label='对象 1', box={'x': 0, 'y': 0, 'w': 20, 'h': 20}),
            AssetObject(id='line', label='对象 2', box={'x': 0, 'y': 30, 'w': 20, 'h': 0.6}, reason='dimension', selected=False),
        ],
        candidates=[
            Candidate(id='logo-candidate', label='组 1', object_ids=['logo'], box={'x': 0, 'y': 0, 'w': 20, 'h': 20}),
            Candidate(id='line-candidate', label='对象 1', object_ids=['line'], box={'x': 0, 'y': 30, 'w': 20, 'h': 0.6}),
        ],
    )

    assert suggested_candidate_ids(page) == ['logo-candidate']


def test_raster_removes_edge_background_but_keeps_white_inside_logo():
    image=Image.new('RGBA',(100,60),'white')
    draw=ImageDraw.Draw(image)
    draw.rectangle((20,10,60,50),fill='black')
    draw.rectangle((30,20,50,40),fill='white')
    cleaned, components=clean_raster(image)
    assert cleaned.getpixel((0,0))[3] == 0
    assert cleaned.getpixel((40,30)) == (255,255,255,255)
    assert cleaned.getbbox() == (20,10,61,51)
    assert len(components) == 1


@pytest.mark.parametrize('body,selection,box,size',[
    ('<rect id="original" width="20" height="20" fill="blue"/><use id="clone" href="#original" x="50" y="50"/>','clone',Rect(x=50,y=50,w=20,h=20),(20,20)),
    ('<rect id="percent" x="25%" y="25%" width="50%" height="50%" fill="blue"/>','percent',Rect(x=25,y=25,w=50,h=50),(50,50)),
    ('<g id="group"><rect width="20" height="20" fill="blue"/><rect x="20" width="20" height="20" fill="blue"/></g><use id="clone" href="#group" x="50" y="50"/>','clone',Rect(x=50,y=50,w=40,h=20),(40,20)),
])
def test_selected_svg_renders_full_art_for_references_and_percentages(tmp_path,body,selection,box,size):
    from app.config import get_engine
    engine=get_engine()
    if not engine.available():
        pytest.skip('Real Inkscape selection fidelity test')
    source=tmp_path/'source.svg'
    source.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">{body}</svg>')
    selected=tmp_path/'selected.svg'
    selected.write_text(select_svg(prepare_svg(source),{selection},box))
    engine.svg_to_png(selected,tmp_path/'selected.png')
    with Image.open(tmp_path/'selected.png') as image:
        assert image.size==size
        assert image.getbbox()==(0,0,*size)
        assert image.getpixel((size[0]-2,size[1]-2))==(0,0,255,255)


@pytest.mark.parametrize("background", ["white", (0, 0, 0, 0)])
def test_png_selection_preserves_bottom_and_right_after_removing_margins(tmp_path, background):
    source = tmp_path / 'margin.png'
    image = Image.new('RGBA', (90, 60), background)
    draw = ImageDraw.Draw(image)
    draw.rectangle((12, 12, 52, 47), fill='blue')
    draw.rectangle((62, 35, 77, 45), fill='red')
    image.save(source)
    asset = assets.analyse_source(source, tmp_path / 'analysis', None, tmp_path)
    ids = [c.id for c in asset.pages[0].candidates if c.box.x >= 12]
    _, _, preview = assets.apply_candidates(asset, ids, tmp_path, None)
    with Image.open(tmp_path / preview) as logo:
        assert logo.size == (66, 36)
        assert logo.getpixel((0, 35)) == (0, 0, 255, 255)
        assert logo.getpixel((65, 33)) == (255, 0, 0, 255)
        assert logo.getpixel((50, 0))[3] == 0
