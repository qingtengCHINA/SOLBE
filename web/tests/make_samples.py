"""Creates import samples with independent encoders. Usage: make_samples.py <output dir>"""
import io, json, os, sys
import numpy as np, tifffile, imagecodecs, pillow_heif
from PIL import Image, ImageCms
out = sys.argv[1]; os.makedirs(out, exist_ok=True); index = []
W, H = 160, 96
a = np.zeros((H, W, 3), np.uint8); a[:48, :80] = (200, 60, 90); a[:48, 80:] = (40, 160, 220); a[48:, :80] = (128, 128, 128); a[48:, 80:] = (250, 220, 30)
im = Image.fromarray(a)
def add(name, rgb=(200, 60, 90), size=(W, H), tol=3): index.append(dict(name=name, width=size[0], height=size[1], rgb=rgb, tol=tol))
im.save(f'{out}/a.jpg', quality=98, subsampling=0); add('a.jpg')
ex = Image.Exif(); ex[274] = 6; im.save(f'{out}/turned.jpg', quality=98, subsampling=0, exif=ex); add('turned.jpg', (128, 128, 128), (H, W))
im.save(f'{out}/a.webp', lossless=True); add('a.webp')
im.save(f'{out}/a.gif'); add('a.gif')
im.save(f'{out}/a.bmp'); add('a.bmp')
im.save(f'{out}/a.png'); add('a.png')
im.convert('CMYK').save(f'{out}/cmyk.jpg', quality=98); add('cmyk.jpg', tol=40)
im.save(f'{out}/lzw.tif', compression='tiff_lzw'); add('lzw.tif')
im.save(f'{out}/a.avif', quality=98); add('a.avif', tol=6)
u = (a.astype(np.uint16) * 257)
tifffile.imwrite(f'{out}/be16.tif', u.astype('>u2'), byteorder='>', photometric='rgb'); add('be16.tif')
tifffile.imwrite(f'{out}/tiled16.tif', u, tile=(64, 64), compression='lzw', predictor=2, photometric='rgb'); add('tiled16.tif')
lin = np.where(a / 255 <= .04045, a / 255 / 12.92, ((a / 255 + .055) / 1.055) ** 2.4).astype(np.float32)
tifffile.imwrite(f'{out}/float.tif', lin, compression='zlib', predictor=3, photometric='rgb'); add('float.tif')
tifffile.imwrite(f'{out}/grey16.tif', u[..., 0], photometric='minisblack'); add('grey16.tif', (200, 200, 200))
rgba = np.dstack([u, np.full((H, W), 65535, np.uint16)]); open(f'{out}/rgba16.png', 'wb').write(imagecodecs.png_encode(rgba)); add('rgba16.png')
open(f'{out}/a.jxl', 'wb').write(imagecodecs.jpegxl_encode(a, lossless=True)); add('a.jxl')
pillow_heif.from_pillow(im).save(f'{out}/a.heic', quality=95); add('a.heic', tol=8)
# A linear 16-bit Bayer DNG: neutral grey left/right halves with an identity-like camera matrix.
g = np.full((400, 600), 4000, np.uint16); g[:, 300:] = 30000
S, R, L, B, U = 2, 10, 4, 1, 3
xyz2cam = [3.2406, -1.5372, -.4986, -.9689, 1.8758, .0415, .0557, -.2040, 1.0570]
tags = [(50706, B, 4, bytes([1, 4, 0, 0]), True), (50707, B, 4, bytes([1, 1, 0, 0]), True), (50708, S, 0, 'SOLBE Test', True), (33421, U, 2, (2, 2), True), (33422, B, 4, bytes([0, 1, 1, 2]), True),
        (50717, L, 1, 65535, True), (50721, R, 9, [x for v in xyz2cam for x in (int(round(v * 10000)), 10000)], True), (50778, U, 1, 21, True), (50728, 5, 3, (1, 1, 1, 1, 1, 1), True), (271, S, 0, 'SOLBE', True), (272, S, 0, 'Test', True)]
tifffile.imwrite(f'{out}/bayer.dng', g, photometric=32803, extratags=tags, metadata=None); add('bayer.dng', (71, 71, 71), (600, 400))  # 4000/65535 linear
json.dump(index, open(f'{out}/index.json', 'w'))
