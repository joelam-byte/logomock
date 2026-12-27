"""1:1 physical artwork and a separate annotated production specification."""
import base64
from io import BytesIO
from html import escape
from PIL import Image
from app.services.customer_export import tint_logo
import re
from xml.etree import ElementTree as ET

from app.services import dimension
from app.services.svg_document import DRAWABLE, SVG, embedded_logo, number, prepare_svg, serialize, tag, view_box

MARGIN=15
SPEC_FORMAT='source-page-v6'
VECTOR_COLOR = {'black': '#000000', 'white': '#ffffff', 'gray': '#404040'}
COLOR_LABEL = {'original': '原色', 'black': '黑色', 'white': '白色', 'gray': '深灰'}


def page(width,height,body):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{number(width)}mm" height="{number(height)}mm" viewBox="0 0 {number(width)} {number(height)}">{body}</svg>'


def build_artwork(logo_path,scheme):
    w,h=scheme.size_mm.w,scheme.size_mm.h
    return page(w,h,embedded_logo(logo_path,0,0,w,h))


def _style_value(style, property_name):
    match=re.search(r'(?:^|;)\s*'+re.escape(property_name)+r'\s*:\s*([^;]+)',style or '',re.I)
    return match.group(1).strip() if match else None


def _without_style_property(style, property_name):
    value=re.sub(r'(^|;)\s*'+re.escape(property_name)+r'\s*:\s*[^;]*',r'\1',style or '',flags=re.I)
    return value.strip(' ;')


def _tint_vector_artwork(root, mode):
    color=VECTOR_COLOR.get(mode)
    if color is None:
        return
    for node in root.iter():
        if tag(node) == 'image':
            for key in ('href', '{http://www.w3.org/1999/xlink}href'):
                value = node.get(key, '')
                if value.startswith('data:image/') and ';base64,' in value:
                    with Image.open(BytesIO(base64.b64decode(value.split(',', 1)[1]))) as im:
                        output = BytesIO()
                        tint_logo(im, mode).save(output, format='PNG')
                    node.set(key, 'data:image/png;base64,' + base64.b64encode(output.getvalue()).decode())
            continue
        if tag(node) not in DRAWABLE:
            continue
        style=node.get('style','')
        fill=_style_value(style,'fill') or node.get('fill')
        stroke=_style_value(style,'stroke') or node.get('stroke')
        # SVG's default for filled shapes is black; only keep fill:none shapes
        # as outlines, then recolor their explicit stroke instead.
        if fill != 'none':
            node.set('fill',color)
            style=_without_style_property(style,'fill')
        if stroke and stroke != 'none':
            node.set('stroke',color)
            style=_without_style_property(style,'stroke')
        if style:
            node.set('style',style)
        else:
            node.attrib.pop('style',None)


def build(logo_path,scheme, *, proof=False):
    w,h=scheme.size_mm.w,scheme.size_mm.h
    page_w=max(105,w+50)
    page_h=h+55
    root=prepare_svg(logo_path)
    # Imported Inkscape pages override the size sheet's expanded viewBox.
    for parent in list(root.iter()):
        for child in list(parent):
            if tag(child) == 'namedview':
                parent.remove(child)
    _tint_vector_artwork(root,scheme.color)
    source=view_box(root)
    scale_x=source.w/w
    scale_y=source.h/h
    page_x=source.x-MARGIN*scale_x
    page_y=source.y-MARGIN*scale_y
    root.set('width',number(page_w)+'mm')
    root.set('height',number(page_h)+'mm')
    root.set('data-logomock-spec',SPEC_FORMAT)
    root.set('viewBox',' '.join(number(value) for value in (
        page_x,page_y,page_w*scale_x,page_h*scale_y,
    )))
    # This is deliberately the original clean SVG page, enlarged for notes.
    # Wrapping it in one more SVG viewport makes some imported AI artwork
    # disappear during Inkscape's PDF conversion.
    root.set('preserveAspectRatio','none')
    white = scheme.color == 'white'
    if white and not proof:
        # Illustrator ignores page CSS. Keep the physical backing outside
        # the logo group and out of the PDF intermediate.
        ink = '{http://www.inkscape.org/namespaces/inkscape}'
        background = ET.Element(f'{{{SVG}}}g', {
            'id': 'PROOF_ONLY_REMOVE_BEFORE_PRINT',
            ink+'label': '校对背景-印刷前删除', ink+'groupmode': 'layer',
        })
        x, y, width, height = root.get('viewBox').split()
        ET.SubElement(background, f'{{{SVG}}}rect', x=x, y=y, width=width, height=height,
                      fill='#505357', stroke='none')
        artwork = ET.Element(f'{{{SVG}}}g', {'id': 'LOGO', ink+'label': 'Logo'})
        artwork.extend(list(root))
        root[:] = [background, artwork]
    title = '#ffffff' if white else '#1f2933'
    notes = '#e6e8eb' if white else '#36404a'
    body=f'<text x="15" y="8" fill="{title}" font-family="Arial,Microsoft YaHei" font-size="3.5">Logo 尺寸稿 · 1:1</text>'
    lines=dimension.h_dim(MARGIN,MARGIN+w,y_line=MARGIN+h+7,y_obj=MARGIN+h+2.4,label=dimension.fmt_mm(w)+' mm')
    lines+=dimension.v_dim(MARGIN,MARGIN+h,x_line=MARGIN+w+7,x_obj=MARGIN+w+2.4,label=dimension.fmt_mm(h)+' mm')
    body += lines.replace(dimension.DIM_COLOR, '#ff8585').replace(dimension.TEXT_COLOR, '#ff8585') if white else lines
    color=f' · 印色 {COLOR_LABEL.get(scheme.color, "原色")}'
    body+=f'<text x="15" y="{number(page_h-14)}" font-family="Arial,Microsoft YaHei" font-size="3.2">{escape("打印请选 100% / 实际大小"+color)}</text>'
    body+=f'<text x="15" y="{number(page_h-7)}" font-family="Arial,Microsoft YaHei" font-size="3">生产尺寸以红色尺寸标注为准</text>'
    if white:
        notice = '灰底仅供校对，不参与印刷' if proof else '校对稿 · 生产前请删除灰底和标注'
        body += f'<text x="15" y="{number(page_h-21)}" font-family="Microsoft YaHei" font-size="3">{notice}</text>'
    root.append(ET.fromstring(
        f'<g xmlns="{SVG}" fill="{notes}" transform="translate({number(page_x)} {number(page_y)}) '
        f'scale({number(scale_x)} {number(scale_y)})">{body}</g>'
    ))
    if white and not proof:
        root[-1].set("id", "DIMENSIONS")
    return serialize(root)


def is_current_size_spec(path):
    """Whether a cached production size sheet uses the current PDF-safe form."""
    try:
        return ET.parse(path).getroot().get('data-logomock-spec') == SPEC_FORMAT
    except (OSError, ET.ParseError):
        return False
