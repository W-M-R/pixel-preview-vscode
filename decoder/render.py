#!/usr/bin/env python3
"""One read-only decode per process. Run with python -I; never write to the source."""
import io
import json
import os
import sys
import warnings
from pathlib import Path

RAW = frozenset('dng arw cr2 cr3 crw nef nrw raf raw orf rw2 pef srw sr2 srf rwl ang erf mos mrw x3f 3fr iiq'.split())
HEIF = frozenset(('heic', 'heif', 'hif'))
INPUT_PIXELS = 110_000_000
DETAIL_PIXELS = 64_000_000
DETAIL_EDGE = 12_000
DRAFT_EDGE = 2048
# A useful 960×540 camera preview beats demosaicing a 38 MP DNG on every open.
MIN_EMBEDDED_EDGE = 800


def constrain_process():
    # Protect the extension host without constraining unrelated VS Code processes.
    if sys.platform.startswith('linux'):
        import resource
        for kind, limit in ((resource.RLIMIT_AS, 1536 * 1024**2),
                            (resource.RLIMIT_FSIZE, 160 * 1024**2)):
            _, hard = resource.getrlimit(kind)
            resource.setrlimit(kind, (min(hard, limit) if hard >= 0 else limit, hard))


def check_size(size, detail=False):
    width, height = size
    if min(width, height) < 1 or width * height > INPUT_PIXELS:
        raise ValueError('Image exceeds the 110-megapixel decode limit.')
    if detail and (width * height > DETAIL_PIXELS or max(size) > DETAIL_EDGE):
        raise ValueError('Original exceeds the 64-megapixel / 12,000-pixel edge limit. Use Quick Preview.')


def oriented_size(im):
    return im.size[::-1] if im.getexif().get(274) in (5, 6, 7, 8) else im.size


def prepare(im, detail=False, aspect=None, raw_flip=0):
    from PIL import Image, ImageCms, ImageOps
    profile = im.info.get('icc_profile')
    exif_orientation = im.getexif().get(274)
    if not detail:
        im.draft('RGB', (DRAFT_EDGE, DRAFT_EDGE))
        im.thumbnail((DRAFT_EDGE, DRAFT_EDGE), Image.Resampling.LANCZOS, reducing_gap=2.0)
    # Transpose only the final-sized image. A RAW thumbnail sometimes omits EXIF.
    ImageOps.exif_transpose(im, in_place=True)
    if not exif_orientation and raw_flip:
        turns = {3: Image.Transpose.ROTATE_180, 5: Image.Transpose.ROTATE_90, 6: Image.Transpose.ROTATE_270}
        if raw_flip == 3 or (aspect and (im.width >= im.height) != (aspect[0] >= aspect[1])):
            if raw_flip in turns:
                im = im.transpose(turns[raw_flip])
    alpha = im.getchannel('A') if 'A' in im.getbands() else None
    if alpha is None and 'transparency' in im.info:
        alpha = im.convert('RGBA').getchannel('A')
    if profile:
        try:
            work = im if im.mode in ('RGB', 'CMYK', 'L', 'LAB') else im.convert('RGB')
            im = ImageCms.profileToProfile(work, io.BytesIO(profile), ImageCms.createProfile('sRGB'), outputMode='RGB')
        except (ImageCms.PyCMSError, OSError, ValueError):
            im = im.convert('RGB')
    # Preserve lossless 16-bit grayscale when asking for original pixels.
    elif detail and im.mode in ('I;16', 'I;16L', 'I') and alpha is None and im.getextrema()[0] >= 0 and im.getextrema()[1] <= 65535:
        if im.mode != 'I;16':
            im = im.convert('I;16')
    elif im.mode in ('I;16', 'I;16L', 'I;16B', 'I;16N', 'I', 'F'):
        low, high = im.getextrema()
        if high > low:
            scale = 255.0 / (high - low)
            im = im.convert('F').point(lambda v: (v - low) * scale).convert('L')
        else:
            im = im.convert('L')
    elif im.mode not in ('RGB', 'L'):
        im = im.convert('RGB')
    if alpha is not None:
        im.putalpha(alpha)
    im.info.clear()  # Never transfer GPS, camera serial numbers or other source metadata.
    return im


def decode_raw(source, detail):
    import rawpy
    from PIL import Image
    with rawpy.imread(os.fspath(source)) as raw:
        sizes = raw.sizes
        flip = sizes.flip
        source_size = (sizes.width, sizes.height)
        if flip in (5, 6):
            source_size = source_size[::-1]
        check_size(source_size, detail)
        if not detail:
            try:
                thumb = raw.extract_thumb()
                if thumb.format == rawpy.ThumbFormat.JPEG:
                    with Image.open(io.BytesIO(thumb.data)) as im:
                        check_size(im.size)
                        if max(im.size) >= MIN_EMBEDDED_EDGE:
                            return prepare(im, aspect=source_size, raw_flip=flip), source_size, 'embedded'
                elif thumb.format == rawpy.ThumbFormat.BITMAP:
                    im = Image.fromarray(thumb.data)
                    if max(im.size) >= MIN_EMBEDDED_EDGE:
                        return prepare(im, aspect=source_size, raw_flip=flip), source_size, 'embedded'
            except (rawpy.LibRawNoThumbnailError, rawpy.LibRawUnsupportedThumbnailError, OSError, ValueError):
                pass
        rgb = raw.postprocess(half_size=not detail, use_camera_wb=True, output_bps=8,
                              output_color=rawpy.ColorSpace.sRGB,
                              demosaic_algorithm=rawpy.DemosaicAlgorithm.AHD)
    im = Image.fromarray(rgb)
    return prepare(im, detail), (im.size if detail else source_size), 'raw' if detail else 'reduced'


def decode_image(source, suffix, detail):
    from PIL import Image
    if suffix in HEIF:
        try:
            from pillow_heif import register_heif_opener
        except ImportError as exc:
            raise ValueError('HEIF support requires the pillow-heif decoder.') from exc
        register_heif_opener()
    if suffix == 'jxl':
        try:
            import pillow_jxl  # noqa: F401 - registers the Pillow decoder
        except ImportError as exc:
            raise ValueError('JPEG XL support requires the pillow-jxl-plugin decoder.') from exc
    with Image.open(source) as im:
        check_size(im.size, detail)
        size = oriented_size(im)
        note = 'first frame' if getattr(im, 'n_frames', 1) > 1 else 'image'
        return prepare(im, detail), size, note


def main():
    constrain_process()
    from PIL import Image, ImageFile
    Image.MAX_IMAGE_PIXELS = INPUT_PIXELS
    ImageFile.LOAD_TRUNCATED_IMAGES = False
    warnings.simplefilter('error', Image.DecompressionBombWarning)
    source, target, quality = sys.argv[1:]
    source = Path(source)
    suffix = source.suffix.lower().lstrip('.')
    detail = quality == 'detail'
    if quality not in ('draft', 'detail'):
        raise ValueError('Unknown preview quality.')
    if suffix in RAW:
        try:
            im, original, kind = decode_raw(source, detail)
        except ImportError as exc:
            raise ValueError('RAW support requires the rawpy decoder.') from exc
    else:
        im, original, kind = decode_image(source, suffix, detail)
    if not detail:
        im.save(target, format='WEBP', quality=88, method=1)
    elif suffix in RAW:
        im.save(target, format='JPEG', quality=96, subsampling=0)
    else:
        im.save(target, format='PNG', compress_level=3)
    print(json.dumps({'width': im.width, 'height': im.height,
                      'originalWidth': original[0], 'originalHeight': original[1], 'kind': kind}))


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        print(str(exc)[:700] or type(exc).__name__, file=sys.stderr)
        sys.exit(1)
