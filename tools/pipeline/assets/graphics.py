"""Convert game textures, atlas pages and Spine files."""
import io, json, multiprocessing as mp, os, struct
from PIL import Image
from ..source.pck import Pck

SCALE = 0.5            # global downscale for anything >= MIN_SCALE_SIDE
MIN_SCALE_SIDE = 128   # tiny icons stay 1:1
FULL_RES = ('images/atlases/card_atlas.', 'images/packed/fool/', 'animations/characters/', 'animations/character_select/')  # drawn at about source size: halving reads as blur
LOSSLESS = ('animations/characters/', 'images/packed/fool/')  # small pages on screen all combat: q75 smears their thin lines
MAX_SIDE = 2048        # WebGL-friendly page cap
FULL_MAX_SIDE = 4096   # page cap for FULL_RES textures
WEBP_Q = 75            # with method 6: ~16% smaller than q80/m4 at ~1 dB PSNR
WEBP_METHOD = 6
ATLAS_Q = {'card_atlas': 55}  # full-res painted art: q55 is visually the same as q75 at 82% of the bytes
ATLAS_PAD = 2
def decode_ctex(d):
    if d[:4] == b'GDIM':  # importer="image" (e.g. cursors): 'GDIM', u32 length + format name, then the image file
        n = struct.unpack_from('<I', d, 4)[0]; img = Image.open(io.BytesIO(d[8 + n:])); img.load(); return img
    w, h = struct.unpack_from('<II', d, 8); df = struct.unpack_from('<I', d, 36)[0]
    pw, ph = struct.unpack_from('<HH', d, 40); fmt = struct.unpack_from('<I', d, 48)[0]; p = 52
    if df in (1, 2):  # PNG / WebP
        n = struct.unpack_from('<I', d, p)[0]; blob = d[p + 4:p + 4 + n]
        if blob[:4] in (b'WEBP', b'PNG '): blob = blob[4:]
        img = Image.open(io.BytesIO(blob)); img.load(); return img
    if df == 0:
        if fmt in (17, 19, 22):
            n = {17: 1, 19: 3, 22: 7}[fmt]; bpb = 8 if n == 1 else 16; bw, bh = (pw + 3) // 4, (ph + 3) // 4
            return Image.frombytes('RGBA', (pw, ph), d[p:p + bw * bh * bpb], 'bcn', n).crop((0, 0, w, h))
        if fmt == 15:  # RGBAH
            px = bytes(max(0, min(255, int(v * 255))) for t in struct.iter_unpack('<4e', d[p:p + pw * ph * 8]) for v in t)
            return Image.frombytes('RGBA', (pw, ph), px).crop((0, 0, w, h))
        if fmt == 5: return Image.frombytes('RGBA', (pw, ph), d[p:p + pw * ph * 4]).crop((0, 0, w, h))
        if fmt == 4: return Image.frombytes('RGB', (pw, ph), d[p:p + pw * ph * 3]).crop((0, 0, w, h))
    raise ValueError(f'unsupported ctex df={df} fmt={fmt}')

def pick_scale(w, h, src=''):
    full = src.startswith(FULL_RES); cap = FULL_MAX_SIDE if full else MAX_SIDE
    s = SCALE if max(w, h) >= MIN_SCALE_SIDE and not full else 1.0
    if max(w, h) * s > cap: s = cap / max(w, h)
    return s

def out_name(src, s):
    base = os.path.splitext(src)[0]
    return f'{base}.webp' if s == 1.0 else f'{base}@{round(s, 3):g}x.webp'

def save_webp(img, path, scale, lossless=False):
    if scale != 1.0:
        img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
    if img.mode not in ('RGB', 'RGBA'): img = img.convert('RGBA')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, 'WEBP', quality=100 if lossless else WEBP_Q, method=WEBP_METHOD, lossless=lossless)
    return img.size, os.path.getsize(path)

_pck = None
def _init(pck_path):
    global _pck; _pck = Pck(pck_path)

def _tex_job(args):
    src, dest, out_root = args
    try:
        img = decode_ctex(_pck.read(dest)); s = pick_scale(*img.size, src)
        out = os.path.join(out_root, out_name(src, s)); (nw, nh), nb = save_webp(img, out, s, src.startswith(LOSSLESS))
        return dict(src=src, out=os.path.relpath(out, out_root), w=nw, h=nh, ow=img.width, oh=img.height, scale=s, bytes=nb, raw=_pck.entries[dest][1])
    except Exception as e:
        raise ValueError(f'could not convert texture {src}') from e

# ---------------------------------------------------------------- atlases
def shelf_pack(items, maxw=MAX_SIDE, maxh=MAX_SIDE, pad=ATLAS_PAD):
    """items: list of (key, w, h). Returns list of pages: (pw, ph, [(key, x, y)])."""
    items = sorted(items, key=lambda t: (-t[2], -t[1])); pages = []
    cur = None
    for key, w, h in items:
        if cur is None or not _place(cur, key, w, h, maxw, maxh, pad):
            cur = dict(x=pad, y=pad, shelf_h=0, w=0, h=0, placed=[]); pages.append(cur)
            assert _place(cur, key, w, h, maxw, maxh, pad), f'{key} {w}x{h} exceeds page'
    return [(p['w'], p['h'], p['placed']) for p in pages]

def _place(p, key, w, h, maxw, maxh, pad):
    if p['x'] + w + pad > maxw:
        p['x'] = pad; p['y'] += p['shelf_h'] + pad; p['shelf_h'] = 0
    if p['y'] + h + pad > maxh: return False
    p['placed'].append((key, p['x'], p['y'])); p['x'] += w + pad
    p['shelf_h'] = max(p['shelf_h'], h); p['w'] = max(p['w'], p['x']); p['h'] = max(p['h'], p['y'] + h + pad)
    return True

def build_atlas(pck, imp, tp_path, out_root):
    sheet = json.loads(pck.read(tp_path)); name = os.path.splitext(os.path.basename(tp_path))[0]
    S = 1.0 if tp_path.startswith(FULL_RES) else SCALE
    names = {sp['filename'] for tex in sheet['textures'] for sp in tex['sprites']}
    sprites = []  # (key, scaled_img, trim)
    for tex in sheet['textures']:
        src = os.path.join(os.path.dirname(tp_path), tex['image']); page = decode_ctex(pck.read(imp[src][2][0]))
        for sp in tex['sprites']:
            if '/beta/' in sp['filename'] and sp['filename'].replace('/beta/', '/') in names: continue  # beta art of a card with final art: never loaded
            r, m = sp['region'], sp.get('margin', {'x': 0, 'y': 0, 'w': 0, 'h': 0})
            crop = page.crop((r['x'], r['y'], r['x'] + r['w'], r['y'] + r['h']))
            if S != 1.0: crop = crop.resize((max(1, round(r['w'] * S)), max(1, round(r['h'] * S))), Image.LANCZOS)
            sprites.append((os.path.splitext(sp['filename'])[0], crop, m, r))
    pages = shelf_pack([(k, im.width, im.height) for k, im, _, _ in sprites])
    by_key = {k: (im, m, r) for k, im, m, r in sprites}; total = 0; jsons = []
    for i, (pw, ph, placed) in enumerate(pages):
        canvas = Image.new('RGBA', (pw, ph)); frames = {}
        for key, x, y in placed:
            im, m, r = by_key[key]; canvas.paste(im, (x, y))
            frames[key] = dict(frame=dict(x=x, y=y, w=im.width, h=im.height), rotated=False, trimmed=any(m.values()),
                               spriteSourceSize=dict(x=round(m['x'] * S), y=round(m['y'] * S), w=im.width, h=im.height),
                               sourceSize=dict(w=round((r['w'] + m['w']) * S), h=round((r['h'] + m['h']) * S)))
        img_name = f'{name}-{i}.webp'; json_name = f'{name}-{i}.json'
        os.makedirs(os.path.join(out_root, 'atlases'), exist_ok=True)
        canvas.save(os.path.join(out_root, 'atlases', img_name), 'WEBP', quality=ATLAS_Q.get(name, WEBP_Q), method=WEBP_METHOD)
        total += os.path.getsize(os.path.join(out_root, 'atlases', img_name))
        jsons.append((json_name, dict(frames=frames, meta=dict(image=img_name, format='RGBA8888', size=dict(w=pw, h=ph), scale=str(S)))))
    for j, (jn, data) in enumerate(jsons):
        data['meta']['related_multi_packs'] = [o[0] for k, o in enumerate(jsons) if k != j]
        json.dump(data, open(os.path.join(out_root, 'atlases', jn), 'w'), separators=(',', ':'))
    return dict(name=name, pages=len(pages), sprites=len(sprites), bytes=total)

# ---------------------------------------------------------------- spine
def build_spine(pck, imp, out_root):
    res = []
    for src, (importer, typ, dests) in imp.items():
        if importer == 'spine.skel':
            out = os.path.join(out_root, src); os.makedirs(os.path.dirname(out), exist_ok=True)
            open(out, 'wb').write(pck.read(dests[0])); res.append(dict(src=src, kind='skel'))
        elif importer == 'spine.atlas':
            data = json.loads(pck.read(dests[0]))['atlas_data']; lines = data.split('\n'); d = os.path.dirname(src); out_lines = []
            for i, line in enumerate(lines):  # page name lines: followed by "size:" line
                if i + 1 < len(lines) and lines[i + 1].startswith('size:') and line.strip():
                    page_src = os.path.join(d, line.strip()); pw, ph = map(int, lines[i + 1].split(':')[1].split(','))
                    s = pick_scale(pw, ph, page_src); out_lines.append(os.path.basename(out_name(page_src, s)))
                else: out_lines.append(line)
            out = os.path.join(out_root, src); os.makedirs(os.path.dirname(out), exist_ok=True)
            open(out, 'w').write('\n'.join(out_lines)); res.append(dict(src=src, kind='atlas'))
    return res
