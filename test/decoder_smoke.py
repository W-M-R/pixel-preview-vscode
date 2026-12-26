"""Generate fixtures and exercise the decoder through its isolated CLI."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from PIL import Image, ImageOps
from pillow_heif import register_heif_opener
import pillow_jxl  # Registers Pillow's JPEG XL codec.


register_heif_opener()
decoder = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]/'decoder'/'render.py'
fixtures = [('HEIF', 'heic'), ('AVIF', 'avif'), ('TIFF', 'tiff'), ('JXL', 'jxl'), ('JPEG2000', 'jp2'),
            ('PNG', 'png'), ('JPEG', 'jpg'), ('WEBP', 'webp'), ('TGA', 'tga'), ('ICO', 'ico'),
            ('PPM', 'ppm'), ('BMP', 'bmp'), ('QOI', 'qoi'), ('DDS', 'dds')]

with TemporaryDirectory() as temp:
    base = Path(temp)
    for fmt, suffix in fixtures:
        source = base / f'test.{suffix}'
        alpha = fmt in ('PNG', 'WEBP')
        im = Image.new('RGBA' if alpha else 'RGB', (64, 48), (100, 50, 150, 128) if alpha else (100, 50, 150))
        settings = {'sizes': [(32, 32)]} if fmt == 'ICO' else {}
        if fmt == 'JPEG':
            im.getexif()[274] = 6
            settings['exif'] = im.getexif()
        im.save(source, format=fmt, **settings)
        with Image.open(source) as fixture:
            expected = ImageOps.exif_transpose(fixture).size
        for mode, extension in [('draft', 'webp'), ('detail', 'png')]:
            out = base / f'out.{extension}'
            meta = json.loads(subprocess.check_output([sys.executable, '-I', decoder, source, out, mode]))
            with Image.open(out) as rendered:
                assert rendered.size == (meta['width'], meta['height']) == expected, (fmt, meta, expected)
                assert 274 not in rendered.getexif()
                assert not alpha or 'A' in rendered.getbands()
                rendered.load()
        print(f'{fmt}: draft + detail OK', flush=True)

    corrupt = base / 'corrupt.dng'
    corrupt.write_text('not an image', encoding='utf-8')
    result = subprocess.run([sys.executable, '-I', decoder, corrupt, base/'corrupt.webp', 'draft'], capture_output=True)
    assert result.returncode == 1 and result.stderr and not (base/'corrupt.webp').exists()
    print('Corrupt RAW: rejected without output')
