"""Take a screenshot of the app and point at things in it, for the wiki.

    python scripts/wiki-shot.py out.webp "New task" "Goose" "120,300,400,80" "=Home"

Each argument is one numbered arrow: the text (or content description) of a view
on the screen, found through uiautomator, or an x,y,w,h box in screen pixels.
A leading "=" asks for the exact text; "text#2" takes the second match.
--png FILE --xml FILE draw on saved captures instead of the connected device;
--save DIR keeps the raw captures; --blur "text or box" hides something (repeatable).
Needs Pillow, and adb on the PATH or in the ADB variable.
"""
import argparse
import os
import re
import subprocess
import xml.etree.ElementTree as ET
from io import BytesIO

from PIL import Image, ImageDraw, ImageFilter, ImageFont

RED = (225, 29, 72)
MARGIN = 120  # white space on both sides, where the numbers sit
SS = 3  # supersampling, for smooth lines


def adb(*args):
    env = {**os.environ, 'MSYS_NO_PATHCONV': '1'}
    return subprocess.run([os.environ.get('ADB', 'adb'), *args], capture_output=True, check=True, env=env).stdout


def capture():
    png = adb('exec-out', 'screencap', '-p')
    adb('shell', 'uiautomator', 'dump', '/sdcard/wiki-shot.xml')
    return png, adb('exec-out', 'cat', '/sdcard/wiki-shot.xml')


def views(xml):
    out = []
    for n in ET.fromstring(xml).iter('node'):
        x0, y0, x1, y1 = map(int, re.findall(r'-?\d+', n.get('bounds')))
        texts = {t.strip() for t in (n.get('text'), n.get('content-desc')) if t and t.strip()}
        if texts and x1 > x0 and y1 > y0:
            out.append((texts, (x0, y0, x1, y1), n.get('clickable') == 'true'))
    return out


def find(target, seen):
    if re.fullmatch(r'\d+,\d+,\d+,\d+', target):
        x, y, w, h = map(int, target.split(','))
        return x, y, x + w, y + h
    name, _, nth = target.partition('#')
    exact, name = name.startswith('='), name.lstrip('=')
    hits = [v for v in seen if any(t == name if exact else name.lower() in t.lower() for t in v[0])]
    # the button rather than the words inside it
    hits.sort(key=lambda v: not v[2])
    if len(hits) < int(nth or 1):
        raise SystemExit(f'not on this screen: {target!r}. Seen: ' + ' | '.join(sorted({min(v[0]) for v in seen})))
    return hits[int(nth or 1) - 1][1]


def spread(ys, low, high, gap):
    """Marker heights as close to their targets as the gap between them allows."""
    out = []
    for y in ys:
        out.append(max(y, low, out[-1] + gap if out else low))
    for i in range(len(out) - 1, -1, -1):
        out[i] = min(out[i], high if i == len(out) - 1 else out[i + 1] - gap)
    return out


def draw(img, boxes):
    w, h = img.size
    page = Image.new('RGB', (w + 2 * MARGIN, h), 'white')
    page.paste(img, (MARGIN, 0))
    page = page.resize((page.width * SS, page.height * SS), Image.LANCZOS)
    d = ImageDraw.Draw(page)
    d.rectangle([MARGIN * SS, 0, (MARGIN + w) * SS - 1, h * SS - 1], outline=(200, 200, 205), width=2 * SS)
    r = 26
    font = ImageFont.truetype('arialbd.ttf' if os.name == 'nt' else 'DejaVuSans-Bold.ttf', 30 * SS)
    sides = {'l': [], 'r': []}
    for n, b in enumerate(boxes, 1):
        # a wide box is pointed at from the side with fewer numbers so far
        centre = (b[0] + b[2]) / 2
        side = 'l' if centre < w * 0.42 else 'r' if centre > w * 0.58 else min(sides, key=lambda s: len(sides[s]))
        sides[side].append((n, b))
    for side, items in sides.items():
        items.sort(key=lambda i: i[1][1] + i[1][3])
        marks = spread([(b[1] + b[3]) / 2 for _, b in items], r + 6, h - r - 6, 2 * r + 12)
        for (n, (x0, y0, x1, y1)), my in zip(items, marks):
            x0, y0, x1, y1 = max(x0 - 5, 2), max(y0 - 5, 2), min(x1 + 5, w - 3), min(y1 + 5, h - 3)
            d.rounded_rectangle([(x0 + MARGIN) * SS, y0 * SS, (x1 + MARGIN) * SS, y1 * SS], radius=14 * SS, outline=RED, width=4 * SS)
            mx = MARGIN / 2 if side == 'l' else w + MARGIN * 1.5
            tip = (x0 + MARGIN if side == 'l' else x1 + MARGIN, min(max(my, y0 + 8), y1 - 8))
            start = (mx + (r if side == 'l' else -r), my)
            d.line([(start[0] * SS, start[1] * SS), (tip[0] * SS, tip[1] * SS)], fill=RED, width=4 * SS)
            dx, dy = tip[0] - start[0], tip[1] - start[1]
            ln = max((dx * dx + dy * dy) ** 0.5, 1)
            ux, uy = dx / ln, dy / ln
            back = (tip[0] - 16 * ux, tip[1] - 16 * uy)
            d.polygon([(tip[0] * SS, tip[1] * SS), ((back[0] - 9 * uy) * SS, (back[1] + 9 * ux) * SS),
                       ((back[0] + 9 * uy) * SS, (back[1] - 9 * ux) * SS)], fill=RED)
            d.ellipse([(mx - r) * SS, (my - r) * SS, (mx + r) * SS, (my + r) * SS], fill=RED)
            d.text((mx * SS, my * SS), str(n), font=font, fill='white', anchor='mm')
    return page.resize((page.width // SS, page.height // SS), Image.LANCZOS)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('out')
    p.add_argument('targets', nargs='*')
    p.add_argument('--png')
    p.add_argument('--xml')
    p.add_argument('--save')
    p.add_argument('--blur', action='append', default=[])
    p.add_argument('--crop', help='top,bottom in screen pixels')
    a = p.parse_intermixed_args()
    if a.png:
        png, xml = open(a.png, 'rb').read(), open(a.xml, 'rb').read() if a.xml else b'<hierarchy/>'
    else:
        png, xml = capture()
    if a.save:
        base = os.path.join(a.save, os.path.splitext(os.path.basename(a.out))[0])
        open(base + '.png', 'wb').write(png)
        open(base + '.xml', 'wb').write(xml)
    img, seen = Image.open(BytesIO(png)).convert('RGB'), views(xml)
    for b in (find(t, seen) for t in a.blur):
        img.paste(img.crop(b).filter(ImageFilter.GaussianBlur(14)), b[:2])
    top, bottom = map(int, a.crop.split(',')) if a.crop else (0, img.height)
    boxes = [(x0, y0 - top, x1, y1 - top) for x0, y0, x1, y1 in (find(t, seen) for t in a.targets)]
    img = img.crop((0, top, img.width, bottom))
    out = draw(img, boxes) if boxes else img
    out.save(a.out, 'WEBP', quality=82, method=6)
    print(a.out, out.size)


if __name__ == '__main__':
    assert spread([10, 12, 90], 0, 100, 20) == [10, 30, 90]
    assert spread([95, 97], 0, 100, 20) == [80, 100]
    main()
