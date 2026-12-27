"""A production placement image with only factory-relevant dimension chains."""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

from app.services import customer_export, dimension, selection_png


DIM_COLOR = (166, 41, 49, 255)
EXTENSION_COLOR = (166, 41, 49, 190)


def _label(value: float) -> str:
    return f'{dimension.fmt_mm(value)} mm'


def annotation_plan(frame, scheme, *, pixels_per_mm: float) -> list[dict]:
    """Return the four dimensions drawn on a placement image.

    The two clearance measurements use the closest print-area edges. Their
    labels intentionally contain just a physical value, because the dimension
    chain itself shows which edge or seam it measures to.
    """
    if pixels_per_mm <= 0:
        raise ValueError('产品比例必须大于零')
    logo = scheme.logo_px
    left = (logo.x - frame.x) / pixels_per_mm
    right = (frame.x + frame.w - logo.x - logo.w) / pixels_per_mm
    top = (logo.y - frame.y) / pixels_per_mm
    bottom = (frame.y + frame.h - logo.y - logo.h) / pixels_per_mm
    if left <= right:
        horizontal = ('horizontal-clearance', left, (frame.x, logo.y), (logo.x, logo.y))
    else:
        horizontal = ('horizontal-clearance', right, (logo.x + logo.w, logo.y), (frame.x + frame.w, logo.y))
    if top <= bottom:
        vertical = ('vertical-clearance', top, (logo.x + logo.w, frame.y), (logo.x + logo.w, logo.y))
    else:
        vertical = ('vertical-clearance', bottom, (logo.x + logo.w, logo.y + logo.h), (logo.x + logo.w, frame.y + frame.h))
    return [
        {'kind': horizontal[0], 'label': _label(horizontal[1]), 'start': horizontal[2], 'end': horizontal[3]},
        {'kind': vertical[0], 'label': _label(vertical[1]), 'start': vertical[2], 'end': vertical[3]},
        {'kind': 'logo-width', 'label': _label(scheme.size_mm.w),
         'start': (logo.x, logo.y), 'end': (logo.x + logo.w, logo.y)},
        {'kind': 'logo-height', 'label': _label(scheme.size_mm.h),
         'start': (logo.x + logo.w, logo.y), 'end': (logo.x + logo.w, logo.y + logo.h)},
    ]


def _font(image):
    size = max(15, min(26, round(image.width * 0.019)))
    for path in (Path('C:/Windows/Fonts/seguisb.ttf'), Path('C:/Windows/Fonts/msyh.ttc')):
        if path.is_file():
            return ImageFont.truetype(str(path), size)
    return ImageFont.load_default(size=size)


def dimension_layout(image, frame, scheme, *, pixels_per_mm: float) -> list[dict]:
    plan = annotation_plan(frame, scheme, pixels_per_mm=pixels_per_mm)
    logo = scheme.logo_px
    font = _font(image)
    gap = round(font.size * 1.45)
    x, y = logo.x, logo.y
    right, bottom = x + logo.w, y + logo.h
    # Put width and horizontal clearance on one chain, away from the vertical gap.
    top_gap = plan[1]['start'][1] == frame.y
    left_gap = plan[0]['start'][0] == frame.x
    side = 1 if top_gap else -1
    edge = bottom if top_gap else y
    horizontal = edge + side * gap
    vertical = right + gap if left_gap else x - gap
    clearance = x - gap if left_gap else right + gap
    for i, item in enumerate(plan):
        along_x = i in (0, 2)
        line = horizontal if along_x else clearance if i == 1 else vertical
        base = edge if along_x else x if line < x else right
        axis = 0 if along_x else 1
        a, b = item['start'][axis], item['end'][axis]
        l, t, r, d = font.getbbox(item['label'])
        w, h = r - l + 12, d - t + 10
        mid = (a + b) / 2
        if along_x:
            cx = max(w/2 + 4, min(mid, image.width - w/2 - 4))
            cy = line + side * (h / 2 + 6)
        else:
            shift = (-1 if line < x else 1) * (w / 2 + 6)
            cx, cy = line + shift, mid
            if cx - w/2 < 0 or cx + w/2 > image.width:
                # The clearance can be labelled inward when the text fits
                # entirely above/below the logo and clear of the other chain.
                if i == 1 and (mid < y - h/2 or mid > bottom + h/2):
                    cx = line - shift
        # Short spans share an endpoint. Stagger their labels outward.
        while any(abs(cx - px) < (w + pw)/2 + 4 and abs(cy - py) < (h + ph)/2 + 4
                  for px, py, pw, ph in (other['bounds'] for other in plan[:i])):
            cy += side * (h + 5)
        item.update(axis='horizontal' if along_x else 'vertical', line=line,
                    base=base, span=(a, b), bounds=(cx, cy, w, h),
                    label_box=(round(cx-w/2), round(cy-h/2), round(cx+w/2), round(cy+h/2)),
                    text_position=(round(cx-(l+r)/2), round(cy-(t+d)/2)))
    return plan


def _draw_dimension(draw, item, font, offset):
    a, b = item['span']
    line, base = item['line'], item['base']
    direction = 1 if line > base else -1

    def point(u, v):
        x, y = (u, v) if item['axis'] == 'horizontal' else (v, u)
        return round(x) + offset[0], round(y) + offset[1]

    length = max(10, round(font.size * .65))
    half = max(2, round(length * .22))
    width = max(1, round(font.size / 14))
    draw.line((point(a, line), point(b, line)), fill=DIM_COLOR, width=width)
    for end, other in ((a, b), (b, a)):
        draw.line((point(end, base + direction*4), point(end, line + direction*4)),
                  fill=EXTENSION_COLOR, width=1)
        sign = 1 if other > end else -1
        if abs(a-b) < 2*length + 2:
            sign *= -1
        tail = end + sign * length
        draw.polygon((point(end, line), point(tail, line-half), point(tail, line+half)), fill=DIM_COLOR)


def render(bag_path, logo_path, frame, scheme, *, pixels_per_mm: float):
    image = selection_png.render(bag_path, logo_path, scheme, tint=customer_export.tint_logo)
    font = _font(image)
    plan = dimension_layout(image, frame, scheme, pixels_per_mm=pixels_per_mm)
    boxes = [item['label_box'] for item in plan]
    left = max(0, 4 - min(box[0] for box in boxes))
    top = max(0, 4 - min(box[1] for box in boxes))
    right = max(0, max(box[2] for box in boxes) + 4 - image.width)
    bottom = max(0, max(box[3] for box in boxes) + 4 - image.height)
    if max(left, top, right, bottom) > 512:
        raise ValueError('标注超出产品图范围，请检查印标区域和 Logo 位置')
    if any((left, top, right, bottom)):
        image = ImageOps.expand(image, (left, top, right, bottom), fill='white')
    overlay = Image.new('RGBA', image.size)
    draw = ImageDraw.Draw(overlay)
    for item in plan:
        _draw_dimension(draw, item, font, (left, top))
    for item in plan:
        x0, y0, x1, y1 = item['label_box']
        x, y = item['text_position']
        draw.rounded_rectangle((x0+left, y0+top, x1+left, y1+top), radius=3, fill=(255, 255, 255, 189))
        draw.text((x+left, y+top), item['label'], fill=DIM_COLOR, font=font)
    return Image.alpha_composite(image, overlay)
