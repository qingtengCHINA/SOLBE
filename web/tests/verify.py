"""Checks files written by the codec tests with independent decoders. Usage: verify.py <samples dir>"""
import io, sys
import numpy as np, tifffile, OpenEXR, imagecodecs
from PIL import Image, ImageCms
d = sys.argv[1] + '/'
W, H = 53, 37
u16 = np.fromfile(d + 'raw.u16', '<u2').reshape(H, W, 3); f32 = np.fromfile(d + 'raw.f32', '<f4').reshape(H, W, 3)
assert (imagecodecs.png_decode(open(d + 'p16.png', 'rb').read()) == u16).all()
p = Image.open(d + 'p8.png'); assert (np.asarray(p) == u16 >> 8).all()
for n, r in (('t8', u16 >> 8), ('t16', u16), ('t32', f32)): assert (tifffile.imread(d + n + '.tif') == r).all(), n
for f in ('p8.png', 'p16.png', 't8.tif'):
    im = Image.open(d + f); prof = ImageCms.ImageCmsProfile(io.BytesIO(im.info['icc_profile'])); print(f, prof.profile.profile_description, im.getexif().get(271))
x = Image.new('RGB', (1, 1), (200, 60, 90)); out = ImageCms.profileToProfile(x, prof, ImageCms.createProfile('sRGB')); print('P3 200,60,90 -> sRGB', out.getpixel((0, 0)))
for f, t in (('float.exr', 0), ('half.exr', 1e-3)):
    a = OpenEXR.File(d + f).channels()['RGB'].pixels; print(f, a.dtype, float(np.abs(a - f32).max())); assert np.abs(a - f32).max() <= np.abs(f32).max() * t
print('all files verified')
