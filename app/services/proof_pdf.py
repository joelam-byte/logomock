"""Screen-only contrast backing for white logos in the factory proof."""
from io import BytesIO

from pypdf import PdfWriter
from pypdf.generic import (
    ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, TextStringObject,
)


def add_backing(path):
    # Optional content stays separate from the logo and defaults off for print.
    writer = PdfWriter(clone_from=BytesIO(path.read_bytes()))
    writer.pdf_header = '%PDF-1.7'
    page = writer.pages[0]
    name = NameObject

    def dictionary(**items):
        return DictionaryObject({name('/' + key): value for key, value in items.items()})

    layer = writer._add_object(dictionary(
        Type=name('/OCG'), Name=TextStringObject('灰底仅供校对，不参与印刷'),
        Usage=dictionary(Print=dictionary(PrintState=name('/OFF'))),
    ))
    layers = ArrayObject([layer])
    print_rule = dictionary(Event=name('/Print'), Category=ArrayObject([name('/Print')]), OCGs=layers)
    defaults = dictionary(Order=layers, ON=layers, AS=ArrayObject([print_rule]))
    writer.root_object[name('/OCProperties')] = dictionary(OCGs=layers, D=defaults)
    resources = page['/Resources']
    if '/Properties' not in resources:
        resources[name('/Properties')] = dictionary()
    resources['/Properties'][name('/LMProof')] = layer

    box = page.mediabox
    rect = ' '.join(f'{float(v):.5f}' for v in (box.left, box.bottom, box.width, box.height))
    stream = DecodedStreamObject()
    stream.set_data(f'/OC /LMProof BDC q 0.313725 0.325490 0.341176 rg {rect} re f Q EMC\n'.encode())
    existing = page.raw_get('/Contents')
    content = page['/Contents']
    parts = list(content) if isinstance(content, ArrayObject) else [existing]
    page[name('/Contents')] = ArrayObject([writer._add_object(stream), *parts])
    writer.write(path)
