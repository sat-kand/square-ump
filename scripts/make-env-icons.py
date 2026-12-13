# Dev and staging app icons: the approved blue app icon with a coloured ribbon across its top-right corner
# ("DEV" orange, "STAGING" purple), so a developer can tell the installed apps apart. The logo itself is not
# changed or covered: the ribbon sits only on the tile's corner. Production keeps the plain icon.
# Run from the repo root (needs Pillow and the Inter font): python3 scripts/make-env-icons.py
from PIL import Image, ImageDraw, ImageFont
import os

FONT = '/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf'
ENVS = {'dev': ('DEV', (255, 138, 61), (26, 18, 5)), 'staging': ('STAGING', (185, 164, 255), (27, 16, 64))}
OUT = 'img/brand/env'
os.makedirs(OUT, exist_ok=True)

def ribbon(src, env, S=512):
    label, bg, fg = ENVS[env]
    base = Image.open(src).convert('RGBA').resize((S, S), Image.LANCZOS)
    band = Image.new('RGBA', (S * 2, 80), bg + (255,))
    d = ImageDraw.Draw(band)
    f = ImageFont.truetype(FONT, 46 if env == 'dev' else 34)
    d.text((S - d.textlength(label, font=f) / 2, 40), label, font=f, fill=fg, anchor='lm')
    band = band.rotate(-45, expand=True, resample=Image.BICUBIC)
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    cx, cy = int(S * 0.855), int(S * 0.145)
    layer.paste(band, (cx - band.width // 2, cy - band.height // 2), band)
    clipped = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    clipped.paste(layer, (0, 0), base.split()[3])          # only inside the tile's own shape
    base.alpha_composite(clipped)
    return base

for env in ENVS:
    big = ribbon('img/brand/app-icon-512.png', env)
    big.save(f'{OUT}/app-icon-512-{env}.png', optimize=True)
    big.resize((192, 192), Image.LANCZOS).save(f'{OUT}/app-icon-192-{env}.png', optimize=True)
    ios = ribbon('img/brand/app-icon-ios-180.png', env).resize((180, 180), Image.LANCZOS).convert('RGB')   # iOS: square, no transparency
    ios.save(f'{OUT}/app-icon-ios-180-{env}.png', optimize=True)
# Browser tab icons: too small for words, so the whole icon sits a little smaller inside an orange or purple frame
# (the logo is not covered). Sizes as the production tab icons, plus a favicon.ico for browsers that ask for it.
def framed(env, S=96):
    _, bg, _ = ENVS[env]
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(out).rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * .25), fill=bg + (255,))
    inner = int(S * .75)
    out.alpha_composite(Image.open('img/brand/tab-icon-96.png').convert('RGBA').resize((inner, inner), Image.LANCZOS), ((S - inner) // 2, (S - inner) // 2))
    return out

for env in ENVS:
    big = framed(env, 192)
    for n in (16, 32, 48, 96):
        big.resize((n, n), Image.LANCZOS).save(f'{OUT}/tab-icon-{n}-{env}.png', optimize=True)
    big.save(f'{OUT}/favicon-{env}.ico', sizes=[(16, 16), (32, 32), (48, 48)])
print('made', sorted(os.listdir(OUT)))
