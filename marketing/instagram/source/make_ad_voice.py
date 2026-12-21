"""Voiced ad (RU/UZ): word-synced captions, motion graphics and punchy transitions."""
import sys, os, math, subprocess, random
from PIL import Image, ImageDraw, ImageFilter, ImageChops
import reels as R
import make_reels3 as M
from reels import W, H, FPS, font, src, cover, ease, eout, comp, end_card, CREAM, GOLD, PLUM
from make_reels3 import RED, WHITE, rgba, shadow_paste, stamp, toast, phone, PW, PH, thumb, check_icon

TTS = os.path.join(R.D, '..', 'tts')
GAP = 0.32
LEAD = 0.25

CFG = {
 'ru': dict(lines=open(os.path.join(TTS, 'ru_lines.txt')).read().strip().split('\n'),
            cap=['Хотите красивую фотосессию, но нет времени на студию?',
                 'Просто отправьте одно селфи в наш Телеграм-бот.',
                 'Выберите образ: студия, атлас, свадьба или деловой портрет.',
                 'И получите готовые фото — с вашим лицом.',
                 'Без фотографа, визажиста и аренды студии.',
                 'От 49 000 сум.',
                 'Пишите в бот NUR Beauty AI. Ссылка в профиле.'],
            looks=['Студия', 'Атлас', 'Свадьба', 'Деловой портрет'],
            nope=['Фотограф', 'Визажист', 'Аренда студии'], before='ДО', after='ПОСЛЕ',
            price='от 49 000 сум', cta='Написать в бот', L=M.T['ru'],
            end=(['Без фотографа.', 'Без студии.'], 'от 49 000 сум')),
 'uz': dict(lines=None,
            cap=['Professional fotosessiya xohlaysizmi, lekin studiyaga vaqt yo‘qmi?',
                 'Telegram-botimizga bitta selfi yuboring.',
                 'Obrazni tanlang: studiya, atlas, to‘y yoki ish portreti.',
                 'O‘z yuzingiz bilan tayyor suratlarni oling.',
                 'Fotograf, vizajist va studiya ijarasi kerak emas.',
                 'Narxi 49 000 so‘mdan.',
                 'NUR Beauty AI botiga yozing. Havola profilda.'],
            looks=['Studiya', 'Atlas', 'To‘y', 'Ish portreti'],
            nope=['Fotograf', 'Vizajist', 'Studiya ijarasi'], before='OLDIN', after='KEYIN',
            price='49 000 so‘mdan', cta='Botga yozish', L=M.T['uz'],
            end=(['Fotograf ham,', 'studiya ham', 'kerak emas'], '49 000 so‘mdan')),
}

def dur(p):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p]))

fW = font('MS.ttf', 70, 'Black')

def words_timing(text, t0, d):
    ws = text.split()
    wts = [len(w) + 2 for w in ws]; s = sum(wts)
    out = []; t = t0 + 0.08; span = d - 0.25
    for w, k in zip(ws, wts):
        dt = span * k / s; out.append((t, t + dt, w)); t += dt
    return out

def subtitle(t, words):
    """Show the current line in chunks of up to ~3 words; active word highlighted."""
    cur = [i for i, (a, b, w) in enumerate(words) if a <= t]
    if not cur or t > words[-1][1] + 0.35: return None
    i = cur[-1]
    # chunk by 3 words
    c0 = (i // 3) * 3; chunk = words[c0:c0 + 3]
    lay = rgba(); d = ImageDraw.Draw(lay)
    txt = [w.upper() for _, _, w in chunk]
    sp = 22
    widths = [d.textbbox((0, 0), w, font=fW)[2] for w in txt]
    tot = sum(widths) + sp * (len(txt) - 1)
    f = fW
    if tot > W - 120:
        f = fW.font_variant(size=int(70 * (W - 120) / tot)); f.set_variation_by_name('Black')
        widths = [d.textbbox((0, 0), w, font=f)[2] for w in txt]; tot = sum(widths) + sp * (len(txt) - 1)
    x = (W - tot) / 2; y = 1560
    for j, (w, ww) in enumerate(zip(txt, widths)):
        a, b, _ = chunk[j]
        if t < a: continue
        p = eout((t - a) / 0.15)
        active = (c0 + j) == i
        yy = y + (1 - p) * 18
        if active:
            d.rounded_rectangle((x - 14, yy - 6, x + ww + 14, yy + f.size + 16), radius=14, fill=RED + (int(255 * p),))
        else:
            sh = rgba(); ImageDraw.Draw(sh).text((x + 3, yy + 5), w, font=f, fill=(0, 0, 0, 170))
            lay = Image.alpha_composite(lay, sh.filter(ImageFilter.GaussianBlur(6))); d = ImageDraw.Draw(lay)
        d.text((x, yy), w, font=f, fill=WHITE + (int(255 * p),))
        x += ww + sp
    return lay

# ---------- transitions ----------
def whip(a, b, p, direction=1):
    """fast horizontal push with motion blur."""
    q = ease(p); off = int(W * q) * direction
    canvas = Image.new('RGB', (W, H))
    canvas.paste(a, (-off, 0)); canvas.paste(b, (W * direction - off, 0))
    k = int(60 * math.sin(math.pi * p))
    if k > 2:
        # horizontal blur via resize trick
        canvas = canvas.resize((max(1, W // (1 + k // 6)), H), Image.BILINEAR).resize((W, H), Image.BILINEAR)
    return canvas

def zoom_punch(a, b, p):
    """a zooms in hard and blurs, b lands from 1.25 to 1.0."""
    if p < 0.5:
        q = p / 0.5; img = a; k = 1 + 0.35 * q * q; bl = 12 * q
    else:
        q = (1 - p) / 0.5; img = b; k = 1 + 0.25 * q * q; bl = 12 * q
    w, h = int(W * k), int(H * k)
    z = img.resize((w, h), Image.BILINEAR).crop(((w - W) // 2, (h - H) // 2, (w - W) // 2 + W, (h - H) // 2 + H))
    if bl > 0.5: z = z.filter(ImageFilter.GaussianBlur(bl))
    return z

def glitch(a, b, p):
    img = a if p < 0.5 else b
    s = math.sin(math.pi * p)
    r, g, bb = img.split()
    dx = int(36 * s)
    r = ImageChops.offset(r, dx, 0); bb = ImageChops.offset(bb, -dx, 0)
    out = Image.merge('RGB', (r, g, bb))
    rnd = random.Random(int(p * 1000))
    for _ in range(int(8 * s)):
        y = rnd.randrange(0, H - 60); hgt = rnd.randrange(10, 70); sh = rnd.randrange(-120, 120)
        band = out.crop((0, y, W, y + hgt)); out.paste(ImageChops.offset(band, sh, 0), (0, y))
    return out

def circle_reveal(a, b, p):
    q = ease(p); r = int(q * math.hypot(W, H) / 1.6)
    m = Image.new('L', (W, H), 0); ImageDraw.Draw(m).ellipse((W / 2 - r, H * 0.45 - r, W / 2 + r, H * 0.45 + r), fill=255)
    out = Image.composite(b, a, m.filter(ImageFilter.GaussianBlur(6)))
    if 0 < q < 1:
        ring = rgba(); ImageDraw.Draw(ring).ellipse((W / 2 - r, H * 0.45 - r, W / 2 + r, H * 0.45 + r), outline=GOLD + (255,), width=10)
        out = Image.alpha_composite(out.convert('RGBA'), ring.filter(ImageFilter.GaussianBlur(3))).convert('RGB')
    return out

# ---------- scene helpers ----------
def kb(name, lt, d, z0, z1, cy=0.42, cx0=0.5, cx1=0.5):
    p = ease(lt / max(0.01, d)); return cover(name, z0 + (z1 - z0) * p, cx0 + (cx1 - cx0) * p, cy)

def name_tag(t, start, text):
    return R.pill(t, start, text, 220, font('MS.ttf', 56, 'ExtraBold'), bg=WHITE, fg=PLUM)

def split_ba(lt, d, lbl_b, lbl_a):
    a = R.shade(cover('before', 1.06, 0.5, 0.40), 0.15, 0.3); b = R.shade(cover('studio', 1.06, 0.5, 0.40), 0.15, 0.3)
    x = int(W * (0.15 + 0.7 * (0.5 + 0.5 * math.sin(lt * 2.2 - 1.2))))
    out = a.copy(); out.paste(b.crop((x, 0, W, H)), (x, 0))
    d0 = ImageDraw.Draw(out); d0.rectangle((x - 4, 0, x + 4, H), fill=WHITE)
    d0.ellipse((x - 44, H * 0.45 - 44, x + 44, H * 0.45 + 44), fill=WHITE)
    d0.polygon([(x - 26, H * 0.45), (x - 10, H * 0.45 - 14), (x - 10, H * 0.45 + 14)], fill=PLUM)
    d0.polygon([(x + 26, H * 0.45), (x + 10, H * 0.45 - 14), (x + 10, H * 0.45 + 14)], fill=PLUM)
    f = font('MS.ttf', 40, 'ExtraBold')
    lay = rgba(); dd = ImageDraw.Draw(lay)
    dd.rounded_rectangle((50, 230, 50 + dd.textbbox((0, 0), lbl_b, font=f)[2] + 40, 300), radius=20, fill=(0, 0, 0, 140)); dd.text((70, 240), lbl_b, font=f, fill=WHITE)
    wa = dd.textbbox((0, 0), lbl_a, font=f)[2]
    dd.rounded_rectangle((W - 90 - wa, 230, W - 50, 300), radius=20, fill=RED + (255,)); dd.text((W - 70 - wa, 240), lbl_a, font=f, fill=WHITE)
    return comp(out, lay)

def sparkles(t, seed=3, n=26):
    lay = rgba(); d = ImageDraw.Draw(lay); rnd = random.Random(seed)
    for _ in range(n):
        x = rnd.uniform(80, W - 80); y0 = rnd.uniform(500, 1300); ph = rnd.uniform(0, 6.28); sp = rnd.uniform(0.6, 1.4)
        a = 0.5 + 0.5 * math.sin(t * 5 * sp + ph); r = 3 + 5 * a
        y = y0 - (t * 40 * sp) % 200
        d.ellipse((x - r, y - r, x + r, y + r), fill=GOLD + (int(200 * a),))
    return lay.filter(ImageFilter.GaussianBlur(1.5))

def cta_button(t, start, text):
    lay = rgba(); p = eout((t - start) / 0.4)
    if p <= 0: return lay
    d = ImageDraw.Draw(lay); f = font('MS.ttf', 46, 'ExtraBold')
    tw = d.textbbox((0, 0), text, font=f)[2]
    pulse = 1 + 0.04 * math.sin((t - start) * 6)
    w, h = (tw + 160) * pulse, 120 * pulse; x0 = (W - w) / 2; y0 = 1300 + (1 - p) * 60
    d.rounded_rectangle((x0, y0, x0 + w, y0 + h), radius=h / 2, fill=(42, 160, 230, int(255 * p)))
    d.polygon([(x0 + 50, y0 + h / 2 - 22), (x0 + 92, y0 + h / 2), (x0 + 50, y0 + h / 2 + 22)], fill=(255, 255, 255, int(255 * p)))
    d.text((x0 + 110 + (w - tw - 160) / 2, y0 + (h - 56) / 2), text, font=f, fill=(255, 255, 255, int(255 * p)))
    return lay

def build(lang, voice_files):
    C = CFG[lang]; L = C['L']
    ds = [dur(f) for f in voice_files]
    starts = []; t = LEAD
    for d in ds: starts.append(t); t += d + GAP
    TOTAL = t + 1.6
    words = [words_timing(C['cap'][i], starts[i], ds[i]) for i in range(len(ds))]
    S = starts + [TOTAL]
    R.AI_Y = 1420
    bg2 = M.vignette_red(M.blur_bg('studio', 1.1)); bg5 = M.vignette_red(M.blur_bg('business', 1.1, dark=0.6))
    looks = ['studio', 'atlas', 'bride', 'business']
    # word-start times for the 4 looks inside line 3
    w3 = words[2]; n3 = len(w3)
    look_t = [S[2]] + [w3[min(n3 - 1, k)][0] for k in (3, 4, 6)]

    def scene(i, t):
        lt = t - S[i]; d = S[i + 1] - S[i]
        if i == 0:
            base = R.shade(kb('before', lt, d, 1.22, 1.04, 0.40), 0.25, 0.5)
            lay = rgba(); p = eout((lt - 1.2) / 0.4)
            if p > 0:
                c = toast(L['toast_t'], L['toast_s']); shadow_paste(lay, c, (W - c.width) / 2, 170 - (1 - p) * 220)
            return comp(base, lay, R.ai_tag())
        if i == 1:
            lay = rgba(); p = eout(lt / 0.5); ph = phone(min(lt * 1.25, 3.4), L)
            sc = 0.82 + 0.05 * p; ph = ph.resize((int(PW * sc), int(PH * sc)), Image.BICUBIC).rotate((1 - p) * 10, resample=Image.BICUBIC, expand=True)
            shadow_paste(lay, ph, (W - ph.width) / 2, 110 + (1 - p) * 600, blur=40, op=0.7)
            return comp(bg2, lay)
        if i == 2:
            k = max(j for j in range(4) if t >= look_t[j] - 0.001) if t >= look_t[0] else 0
            seg_end = look_t[k + 1] if k < 3 else S[3]
            llt = t - look_t[k]
            base = R.shade(kb(looks[k], llt, seg_end - look_t[k], 1.16, 1.04, 0.40), 0.3, 0.45)
            img = comp(base, name_tag(llt, 0.05, C['looks'][k]), R.ai_tag())
            if k > 0 and llt < 0.22: img = whip(prev_look(k - 1), img, llt / 0.22, 1)
            return img
        if i == 3:
            return comp(split_ba(lt, d, C['before'], C['after']), R.ai_tag())
        if i == 4:
            lays = [stamp(lt, 0.1 + j * 0.55, s, 420 + j * 220) for j, s in enumerate(C['nope'])]
            return comp(bg5, *lays)
        if i == 5:
            base = M.vignette_red(M.blur_bg('redlips', 1.15, dark=0.55))
            pr = R.pill(lt, 0.05, C['price'], 800, font('MS.ttf', 96, 'Black'), bg=GOLD, fg=PLUM)
            return comp(base, sparkles(lt), pr)
        if i == 6:
            img = end_card(lt + 100, 100, C['end'][0], C['end'][1], M.BOT, [])
            return comp(img, sparkles(lt, 9, 18), cta_button(lt, 0.5, C['cta']))
        return end_card(lt + 100, 100, C['end'][0], C['end'][1], M.BOT, [])

    cache = {}
    def prev_look(k):
        if k not in cache:
            cache[k] = R.shade(cover(looks[k], 1.04, 0.5, 0.40), 0.3, 0.45)
        return cache[k]

    TR = {1: zoom_punch, 2: glitch, 3: circle_reveal, 4: whip, 5: zoom_punch, 6: glitch}
    def frame(t):
        i = max(j for j in range(len(S) - 1) if t >= S[j]) if t >= S[0] else 0
        img = scene(i, t)
        # transition into scene i+1 straddling the boundary
        for j, fn in TR.items():
            b = S[j]; td = 0.4 if fn is not whip else 0.3
            if b - td / 2 <= t < b + td / 2:
                p = (t - (b - td / 2)) / td
                a_img = scene(j - 1, min(t, b - 0.001)); b_img = scene(j, max(t, b))
                img = fn(a_img, b_img, p) if fn is not whip else fn(a_img, b_img, p, 1)
                break
        sub = None
        for wl in words:
            if wl[0][0] - 0.01 <= t <= wl[-1][1] + 0.35: sub = subtitle(t, wl)
        if sub is not None and i not in (6,): img = comp(img, sub)
        return img
    return frame, TOTAL, starts

def render_ad(lang, voice_files, name):
    fr, total, starts = build(lang, voice_files)
    path = os.path.join(R.D, 'out', name + '.mp4')
    inputs = []; fl = []
    for k, (f, s) in enumerate(zip(voice_files, starts)):
        inputs += ['-i', f]; ms = int(s * 1000)
        fl.append(f'[{k + 2}:a]aresample=44100,adelay={ms}|{ms},apad[v{k}]')
    vmix = ''.join(f'[v{k}]' for k in range(len(voice_files)))
    fc = ';'.join(fl) + f';{vmix}amix=inputs={len(voice_files)}:normalize=0,atrim=0:{total},volume=1.6,highpass=f=80,acompressor=threshold=0.1:ratio=3[vo];' \
         f'[1:a]atrim=0:{total},afade=t=in:d=0.3,afade=t=out:st={total - 1.5}:d=1.5,volume=0.22[mu];[vo][mu]amix=inputs=2:normalize=0,alimiter=limit=0.95[a]'
    cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
           '-i', os.path.join(R.D, 'music4.wav'), *inputs, '-filter_complex', fc, '-map', '0:v', '-map', '[a]',
           '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '44100',
           '-movflags', '+faststart', '-t', str(total), path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for k in range(int(total * FPS)):
        p.stdin.write(fr(k / FPS).tobytes())
    p.stdin.close(); p.wait(); return path, total

if __name__ == '__main__':
    lang = sys.argv[1]
    pref = sys.argv[2]  # e.g. ru  -> ../tts/ru_1.wav ...
    files = [os.path.join(TTS, f'{pref}_{i}.wav') for i in range(1, 8)]
    if len(sys.argv) > 3 and sys.argv[3] == 'still':
        fr, tot, st = build(lang, files)
        ts = [float(x) for x in sys.argv[4:]] or [1, st[1] + 1.5, st[2] + 0.5, st[2] + 3, st[3] + 1, st[4] + 1.5, st[5] + 1, st[6] + 1.5]
        ims = [fr(x).resize((270, 480)) for x in ts]
        sh = Image.new('RGB', (270 * len(ims), 480))
        for i, im in enumerate(ims): sh.paste(im, (270 * i, 0))
        sh.save(os.path.join(R.D, f'still_ad_{lang}.jpg'), quality=85); print(tot, st)
    else:
        print(render_ad(lang, files, f'ad_voice_{lang}_9x16'))
