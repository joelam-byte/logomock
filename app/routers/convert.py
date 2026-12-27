"""Analyze sources and commit recoverable, selected clean assets."""
import uuid
import math
from fastapi import APIRouter, Response
from app.config import get_engine
from app.routers import project
from app.services.assets import analyse_source, apply_candidates, apply_selection, selection_preview
from app.services.errors import AppError, INVALID_PAYLOAD

router=APIRouter(prefix='/api/projects/{name}',tags=['assets'])


@router.post('/convert')
def convert_logo(name: str):
    item=project.load(name)
    source=item.inputs.logo_source or item.inputs.logo_svg
    if not source:
        raise AppError(INVALID_PAYLOAD,'请先上传 Logo')
    base=project.project_dir(name)
    folder=project.input_dir(name)/f'asset-{uuid.uuid4().hex}'
    try:
        engine = get_engine()
        asset=analyse_source(project.safe_file(name,source),folder,engine,base)
        if asset.selected_candidate_ids:
            asset,clean,preview=apply_candidates(asset,asset.selected_candidate_ids,base,engine)
        else:
            if item.asset and item.schemes:
                # Preserve the existing placement while the replacement is unselected.
                asset.width,asset.height=item.asset.width,item.asset.height
            # Multiple normal candidates must stay available for the picker;
            # applying an empty selection here would abort analysis before the
            # user can choose the intended Logo content.
            clean = preview = None
    except ValueError as exc:
        raise AppError(INVALID_PAYLOAD,str(exc)) from exc
    item.asset=asset
    item.inputs.logo_svg=clean
    item.inputs.logo_preview=preview
    return {'ok':True,'data':project.save(name,item).model_dump()}


@router.post('/asset/preview')
def preview_asset(name:str,payload:dict):
    item=project.load(name)
    if not item.asset or item.asset.id!=payload.get('asset_id'):
        raise AppError(INVALID_PAYLOAD,'素材已更新，请重新打开选择窗口')
    try:
        image=selection_preview(item.asset,payload.get('candidate_ids'),project.project_dir(name))
    except ValueError as exc:
        raise AppError(INVALID_PAYLOAD,str(exc)) from exc
    return Response(image,media_type='image/svg+xml',headers={
        'Cache-Control':'no-store',
        'Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
    })


@router.post('/asset/select')
def select_asset(name: str,payload: dict):
    item=project.load(name)
    if not item.asset:
        raise AppError(INVALID_PAYLOAD,'请先分析 Logo 素材')
    selected=payload.get('candidate_ids')
    width=payload.get('placement_width_mm')
    if width is not None and (type(width) not in (int,float) or not 0<width<=10000):
        raise AppError(INVALID_PAYLOAD,'请输入有效的 Logo 宽度')
    try:
        if isinstance(selected,list) and all(isinstance(value,str) for value in selected):
            asset,clean,preview=apply_candidates(item.asset,selected,project.project_dir(name),get_engine())
        else:
            # Old one-page projects stored raw object IDs. Keep their existing
            # recovery route only; newly analysed assets must use candidates.
            legacy=payload.get('object_ids')
            is_legacy=bool(item.asset.pages) and all(
                not obj.id.startswith('page-') for obj in item.asset.pages[0].objects
            )
            if not is_legacy or not isinstance(legacy,list) or any(not isinstance(value,str) for value in legacy):
                raise ValueError('请选择一个或多个有效候选内容')
            asset,clean,preview=apply_selection(item.asset,legacy,project.project_dir(name),get_engine())
    except ValueError as exc:
        raise AppError(INVALID_PAYLOAD,str(exc)) from exc
    if 'placement_width_mm' in payload:
        asset.placement_width_mm=width
        asset.fit_source=width is not None and payload.get('fit_source') is True
        if width is not None:
            height=width*asset.height/asset.width
            if not math.isfinite(height) or height>10000:
                raise AppError(INVALID_PAYLOAD,'Logo 高度超出范围')
            if len(item.schemes)==1:
                scheme=item.schemes[0]
                frame=next((f for f in item.frames if f.id==scheme.frame_id),None)
                ppm=item.calibration.px_per_mm
                if frame and ppm>0:
                    dx,dy=frame.w/ppm-width,frame.h/ppm-height
                    if min(dx,dy)<-1e-6:
                        raise AppError(INVALID_PAYLOAD,'尺寸超出印标区域，请调整宽或高')
                    offset=scheme.offset_mm
                    offset.left=max(0,min(dx,offset.left+(scheme.size_mm.w-width)/2))
                    offset.bottom=max(0,min(dy,offset.bottom+(scheme.size_mm.h-height)/2))
                scheme.size_mm.w=width
                scheme.size_mm.h=height
                scheme.lock_aspect=True
    item.asset=asset
    item.inputs.logo_svg=clean
    item.inputs.logo_preview=preview
    return {'ok':True,'data':project.save(name,item).model_dump()}
