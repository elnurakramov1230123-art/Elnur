"""Ad v2: 'Guess the original selfie' game, countdown, reveal, beat montage, CTA."""
import sys, os, math, random
from PIL import Image, ImageDraw, ImageFilter, ImageChops
import reels as R
import make_reels3 as M
import make_ad_voice as V
from reels import W, H, FPS, font, cover, ease, eout, comp, end_card, CREAM, GOLD, PLUM
from make_reels3 import RED, WHITE, rgba, shadow_paste, thumb

GREEN = (46, 190, 110)
TXT = {
 'ru': dict(title=['КАКОЕ ФОТО —', 'ИСХОДНОЕ СЕЛФИ?'], selfie='СЕЛФИ', ai='ИИ', was='ДО',
            cap=['Из какого фото сделаны все остальные? Угадайте!', '3... 2... 1...',
                 'Вот исходное селфи. Остальное сделал искусственный интеллект.',
                 'Пришлите своё селфи и получите себя в любом образе.',
                 'От 49 000 сум. Пишите в бот, ссылка в профиле.'],
            comment='Угадали? Пишите номер в комментариях', price='от 49 000 сум', cta='Написать в бот',
            end=['Одно селфи —', 'любой образ']),
 'uz': dict(title=['QAYSI RASM —', 'ASL SELFI?'], selfie='SELFI', ai='AI', was='OLDIN',
            cap=['Qaysi rasmdan qolganlari yaratilgan? Topib ko‘ring!', '3... 2... 1...',
                 'Mana asl selfi. Qolganini sun’iy intellekt yaratdi.',
                 'Selfingizni yuboring va o‘zingizni istalgan obrazda ko‘ring.',
                 'Narxi 49 000 so‘mdan. Botga yozing, havola profilda.'],
            comment='Topdingizmi? Izohda raqamini yozing', price='49 000 so‘mdan', cta='Botga yozish',
            end=['Bitta selfi —', 'istalgan obraz']),
}
GRID = ['studio', 'atlas', 'bride', 'before']   # selfie hidden at #4
TW, TH = 450, 560
POS = [(70, 400), (560, 400), (70, 990), (560, 990)]
MONT = ['studio', 'copper', 'atlas', 'blonde', 'business', 'redlips', 'bride']

def tile_img(name, k=1.0):
    return thumb(name, TW, TH, 0.38, 28)

def badge(d, x, y, n, col=PLUM):
    d.ellipse((x, y, x + 76, y + 76), fill=col)
    f = font('MS.ttf', 44, 'Black'); bb = d.textbbox((0, 0), str(n), font=f)
    d.text((x + 38 - (bb[2] - bb[0]) / 2 - bb[0], y + 38 - (bb[3] - bb[1]) / 2 - bb[1]), str(n), font=f, fill=WHITE)

def title(t, start, lines, y=150):
    lay = rgba(); d = ImageDraw.Draw(lay); yy = y
    for i, ln in enumerate(lines):
        p = eout((t - start - i * 0.12) / 0.3)
        if p <= 0: yy += 100; continue
        f = font('MS.ttf', int(82 * (0.8 + 0.2 * p)), 'Black'); bb = d.textbbox((0, 0), ln, font=f)
        x = (W - bb[2]) / 2
        if i == 1: d.rounded_rectangle((x - 22, yy - 6, x + bb[2] + 22, yy + bb[3] + 18), radius=16, fill=RED + (int(255 * p),))
        d.text((x, yy), ln, font=f, fill=WHITE + (int(255 * p),)); yy += 100
    return lay

def bg_dark(t):
    base = M.vignette_red(M.blur_bg('studio', 1.15, dark=0.7, tint=(40, 8, 18)))
    return base

def grid_layer(t, t0, shake=0.0, scan=None, reveal=None, L=None):
    lay = rgba()
    for i, (nm, (x, y)) in enumerate(zip(GRID, POS)):
        p = eout((t - t0 - i * 0.12) / 0.35)
        if p <= 0: continue
        tl = tile_img(nm).copy()
        d = ImageDraw.Draw(tl)
        if reveal is not None:
            q = eout((t - reveal - (0 if nm == 'before' else 0.25 + 0.18 * i)) / 0.3)
            if q > 0:
                if nm == 'before':
                    d.rounded_rectangle((3, 3, TW - 3, TH - 3), radius=28, outline=GREEN + (255,), width=int(12 * q))
                    tag = L['selfie']; col = GREEN
                else:
                    ov = Image.new('RGBA', (TW, TH), (0, 0, 0, int(110 * q))); m = tl.getchannel('A'); tl = Image.alpha_composite(tl, ov); tl.putalpha(m); d = ImageDraw.Draw(tl)
                    tag = L['ai']; col = RED
                f = font('MS.ttf', 54, 'Black'); bb = d.textbbox((0, 0), tag, font=f)
                w = bb[2] + 60; sc = 0.6 + 0.4 * q
                d.rounded_rectangle((TW / 2 - w / 2, TH - 120, TW / 2 + w / 2, TH - 30), radius=24, fill=col + (int(255 * q),))
                d.text((TW / 2 - bb[2] / 2, TH - 112), tag, font=f, fill=WHITE + (int(255 * q),))
        badge(d, 22, 22, i + 1)
        if scan is not None and scan == i:
            d.rounded_rectangle((3, 3, TW - 3, TH - 3), radius=28, outline=GOLD + (255,), width=10)
        sc = 0.7 + 0.3 * p
        if scan == i: sc *= 1.04
        tl = tl.resize((int(TW * sc), int(TH * sc)), Image.BICUBIC)
        rnd = random.Random(int(t * 30) * 7 + i)
        sx = rnd.uniform(-1, 1) * shake; sy = rnd.uniform(-1, 1) * shake
        shadow_paste(lay, tl, x + (TW - tl.width) / 2 + sx, y + (TH - tl.height) / 2 + sy, blur=20, op=0.6)
    return lay

def big_number(t, start, n, life=0.85):
    lay = rgba(); lt = t - start
    if lt < 0: return lay
    p = eout(lt / 0.18); fade = 1 - ease((lt - (life - 0.25)) / 0.25)
    if fade <= 0: return lay
    s = int(520 * (1.6 - 0.6 * p))
    f = font('MS.ttf', s, 'Black'); d = ImageDraw.Draw(lay); bb = d.textbbox((0, 0), str(n), font=f)
    x = (W - (bb[2] - bb[0])) / 2 - bb[0]; y = H * 0.45 - (bb[3] - bb[1]) / 2 - bb[1]
    a = int(255 * p * fade)
    sh = rgba(); ImageDraw.Draw(sh).text((x + 10, y + 16), str(n), font=f, fill=(0, 0, 0, int(a * 0.6)))
    lay = Image.alpha_composite(lay, sh.filter(ImageFilter.GaussianBlur(18))); d = ImageDraw.Draw(lay)
    d.text((x, y), str(n), font=f, fill=WHITE + (a,), stroke_width=8, stroke_fill=RED + (a,))
    return lay

def ring_pulse(t, start):
    lay = rgba(); lt = t - start
    if not 0 <= lt < 0.6: return lay
    r = 200 + 900 * eout(lt / 0.6); a = int(200 * (1 - lt / 0.6))
    ImageDraw.Draw(lay).ellipse((W / 2 - r, H * 0.45 - r, W / 2 + r, H * 0.45 + r), outline=GOLD + (a,), width=14)
    return lay

def inset_before(t, start, label):
    lay = rgba(); p = eout((t - start) / 0.4)
    if p <= 0: return lay
    s = 250; im = thumb('before', s, s, 0.36, s // 2)
    d = ImageDraw.Draw(im); d.ellipse((2, 2, s - 2, s - 2), outline=WHITE + (255,), width=8)
    im = im.resize((int(s * p), int(s * p)))
    lay.alpha_composite(im, (int(70 + (s - im.width) / 2), int(1180 + (s - im.height) / 2)))
    if p > 0.6:
        f = font('MS.ttf', 34, 'ExtraBold'); d2 = ImageDraw.Draw(lay); bb = d2.textbbox((0, 0), label, font=f)
        d2.rounded_rectangle((70 + s / 2 - bb[2] / 2 - 18, 1180 + s - 20, 70 + s / 2 + bb[2] / 2 + 18, 1180 + s + 34), radius=16, fill=RED)
        d2.text((70 + s / 2 - bb[2] / 2, 1180 + s - 14), label, font=f, fill=WHITE)
    return lay

def speed_zoom(img, q):
    """radial-ish speed feel: blend of progressively zoomed copies."""
    out = img
    for k, a in ((1.04, 0.35), (1.09, 0.25)):
        z = img.resize((int(W * k), int(H * k)), Image.BILINEAR).crop((int(W * (k - 1) / 2), int(H * (k - 1) / 2), int(W * (k - 1) / 2) + W, int(H * (k - 1) / 2) + H))
        out = Image.blend(out, z, a * q)
    return out

def build(lang, files):
    L = TXT[lang]; ds = [V.dur(f) for f in files]
    starts = []; t = 0.2
    for i, d in enumerate(ds):
        starts.append(t); t += d + (0.25 if i != 1 else 0.15)
    S = starts; TOTAL = t + 1.8
    words = [V.words_timing(L['cap'][i], S[i], ds[i]) for i in range(len(ds)) if i != 1]
    widx = [0, 2, 3, 4]
    cd = [S[1] + ds[1] * k / 3 for k in range(3)]   # 3,2,1 beats
    R.AI_Y = 1830
    bgd = bg_dark(0)
    mont_t0 = S[3]; mont_end = S[4]
    seg = (mont_end - mont_t0) / len(MONT)

    def frame(t):
        if t < S[2]:
            img = bgd
            scan = None; shake = 0
            if t >= S[1]:
                lt = t - S[1]; scan = int(lt / 0.22) % 4; shake = 10
            lays = [title(t, 0.0, L['title']), grid_layer(t, 0.3, shake, scan)]
            for k, c in enumerate(cd): lays += [big_number(t, c, 3 - k, ds[1] / 3), ring_pulse(t, c)]
            img = comp(img, *lays)
            if t >= S[1]:
                lt = t - S[1]
                # heartbeat darken pulse
                pulse = 0.5 + 0.5 * math.cos(2 * math.pi * min(1, (lt % (ds[1] / 3)) / (ds[1] / 3)))
                img = Image.blend(img, Image.new('RGB', (W, H), (0, 0, 0)), 0.12 * pulse)
            if t < 0.35: img = V.glitch(Image.new('RGB', (W, H), (0, 0, 0)), img, t / 0.35)
            return comp(img, R.ai_tag())
        if t < S[3]:
            lt = t - S[2]; d = S[3] - S[2]
            if lt < d - 0.9:
                img = comp(bgd, title(99, 0, L['title']), grid_layer(t, -9, 0, None, reveal=S[2] + 0.1, L=L))
                if lt < 0.12: img = Image.blend(img, Image.new('RGB', (W, H), WHITE), 0.7 * (1 - lt / 0.12))
            else:
                # selfie tile zooms to full screen
                q = ease((lt - (d - 0.9)) / 0.9)
                full = R.shade(cover('before', 1.06, 0.5, 0.40), 0.2, 0.45)
                x0, y0 = POS[3]; x = x0 * (1 - q); y = y0 * (1 - q); w = TW + (W - TW) * q; h = TH + (H - TH) * q
                base = comp(bgd, grid_layer(t, -9, 0, None, reveal=S[2] + 0.1, L=L))
                tl = full.resize((int(w), int(h)))
                base.paste(tl, (int(x), int(y)))
                img = base
            return comp(img, R.ai_tag())
        if t < S[4]:
            lt = t - mont_t0; k = min(len(MONT) - 1, int(lt / seg)); q = (lt - k * seg) / seg
            base = R.shade(cover(MONT[k], 1.14 - 0.1 * eout(q), 0.5, 0.40), 0.2, 0.45)
            if q < 0.25: base = speed_zoom(base, 1 - q / 0.25)
            img = comp(base, inset_before(t, mont_t0 + 0.2, L['was']), R.ai_tag())
            if q < 0.08: img = Image.blend(img, Image.new('RGB', (W, H), WHITE), 0.6 * (1 - q / 0.08))
            if k == 0 and lt < 0.3: img = V.zoom_punch(R.shade(cover('before', 1.06, 0.5, 0.40), 0.2, 0.45), img, 0.5 + lt / 0.6)
            return img
        lt = t - S[4]
        img = end_card(lt + 100, 100, L['end'], L['price'], M.BOT, [])
        img = comp(img, V.sparkles(lt, 9, 18), V.cta_button(lt, 0.5, L['cta']))
        f = font('MS.ttf', 34, 'SemiBold')
        cl = M.caption if False else None
        lay = rgba(); d = ImageDraw.Draw(lay); p = eout((lt - 1.2) / 0.4)
        if p > 0:
            bb = d.textbbox((0, 0), L['comment'], font=f)
            d.rounded_rectangle((W / 2 - bb[2] / 2 - 30, 1520, W / 2 + bb[2] / 2 + 30, 1600), radius=40, fill=(255, 255, 255, int(40 * p)))
            d.text((W / 2 - bb[2] / 2, 1538), L['comment'], font=f, fill=CREAM + (int(255 * p),))
        img = comp(img, lay)
        if lt < 0.35: img = V.glitch(prev_last(), img, lt / 0.35)
        return img

    cache = {}
    def prev_last():
        if 'l' not in cache: cache['l'] = R.shade(cover(MONT[-1], 1.04, 0.5, 0.40), 0.2, 0.45)
        return cache['l']

    def full(t):
        img = frame(t)
        if not (S[1] <= t < S[2]) and t < S[4]:
            for wl in words:
                if wl[0][0] - 0.01 <= t <= wl[-1][1] + 0.3:
                    s = V.subtitle(t, wl)
                    if s is not None: img = comp(img, s)
        return img
    return full, TOTAL, starts

def render(lang, files, name):
    fr, total, starts = build(lang, files)
    # reuse voiced renderer from V with our frame fn
    V_build = V.build
    V.build = lambda l, f: (fr, total, starts)
    try:
        return V.render_ad(lang, files, name)
    finally:
        V.build = V_build

if __name__ == '__main__':
    lang = sys.argv[1]; pref = sys.argv[2]
    files = [os.path.join(V.TTS, f'{pref}_{i}.wav') for i in range(1, 6)]
    if len(sys.argv) > 3:
        fr, tot, st = build(lang, files)
        ts = [float(x) for x in sys.argv[3:]] or []
        ims = [fr(x).resize((270, 480)) for x in ts]
        sh = Image.new('RGB', (270 * len(ims), 480))
        for i, im in enumerate(ims): sh.paste(im, (270 * i, 0))
        sh.save(os.path.join(R.D, f'still_game_{lang}.jpg'), quality=85); print(tot, st)
    else:
        print(render(lang, files, f'ad_game_{lang}'))
