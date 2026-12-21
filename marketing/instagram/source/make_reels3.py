"""Motion-graphics explainer reels (phone mockup, chat bubbles, pop-up cards, bold captions)."""
import sys, math
from PIL import Image, ImageDraw, ImageFilter, ImageChops
import reels as R
from reels import W, H, font, src, cover, ease, eout, comp, flash_cut, end_card, render, CREAM, GOLD, PLUM

RED = (214, 52, 78)
WHITE = (255, 255, 255)
DARK = (20, 14, 18)
BOT = 'Telegram: @nur_beauty_ai_uz_bot'

T = {
 'ru': dict(
   cap1=('ФОТОСЕССИЯ', 'БЕЗ СТУДИИ'), toast_t='NUR Beauty AI', toast_s='Ваши 10 фото готовы',
   cap2=('ОТПРАВЬ', 'ОДНО СЕЛФИ'), me1='Привет! Вот моё селфи', bot1='Выберите образ:',
   opts=('Студия', 'Атлас', 'Свадьба'), me2='Беру все три!', bot2='Готово! Ваши фото',
   cap3=('ЭТО', 'НЕ НУЖНО'), nope=('Студия', 'Фотограф', 'Визажист', 'Платье'), price='от 49 000 сум',
   cap4=('ВСЕГО', '3 ШАГА'), steps=('Отправь селфи', 'Выбери образ', 'Получи фото'),
   cap5=('ВЕЗДЕ —', 'ТВОЁ ЛИЦО'),
   end=(['Без фотографа.', 'Без студии.'], 'от 49 000 сум', ['Отправьте одно селфи —', 'остальное сделает ИИ'])),
 'uz': dict(
   cap1=('STUDIYASIZ', 'FOTOSESSIYA'), toast_t='NUR Beauty AI', toast_s='10 ta suratingiz tayyor',
   cap2=('BITTA SELFI', 'YUBOR'), me1='Salom! Mana selfim', bot1='Obrazni tanlang:',
   opts=('Studiya', 'Atlas', 'To‘y'), me2='Uchalasini olaman!', bot2='Tayyor! Suratlaringiz',
   cap3=('BULAR', 'KERAK EMAS'), nope=('Studiya', 'Fotograf', 'Vizajist', 'Ko‘ylak'), price='49 000 so‘mdan',
   cap4=('BOR-YO‘G‘I', '3 QADAM'), steps=('Selfi yubor', 'Obraz tanla', 'Suratlarni ol'),
   cap5=('HAMMASIDA —', 'SENING YUZING'),
   end=(['Fotograf ham,', 'studiya ham', 'kerak emas'], '49 000 so‘mdan', ['Bitta selfi yuboring', 'qolganini AI qiladi'])),
}

fCap = font('MS.ttf', 92, 'Black')
fUI = font('MS.ttf', 34, 'SemiBold')
fUIb = font('MS.ttf', 36, 'Bold')
fSm = font('MS.ttf', 26, 'Medium')
fCard = font('MS.ttf', 46, 'ExtraBold')
fStamp = font('MS.ttf', 64, 'ExtraBold')
fNum = font('MS.ttf', 50, 'Black')

def rgba(): return Image.new('RGBA', (W, H), (0, 0, 0, 0))

def blur_bg(name, k=1.0, cy=0.45, dark=0.55, tint=(70, 10, 24)):
    key = (name, round(k, 3))
    im = cover(name, k, 0.5, cy).resize((W // 4, H // 4)).filter(ImageFilter.GaussianBlur(10)).resize((W, H), Image.BILINEAR)
    return Image.blend(im, Image.new('RGB', (W, H), tint), dark)

def vignette_red(img):
    g = Image.new('L', (W, H), 0)
    ImageDraw.Draw(g).ellipse((-300, 200, W + 300, H + 400), fill=255)
    g = g.filter(ImageFilter.GaussianBlur(220))
    return Image.composite(img, Image.new('RGB', (W, H), (12, 4, 8)), g)

def caption(t, start, lines, y=1500, hi=1):
    """Bold uppercase caption; line index `hi` sits on a red box. Pops word-by-line."""
    lay = rgba(); d = ImageDraw.Draw(lay)
    yy = y
    for i, ln in enumerate(lines):
        p = eout((t - start - i * 0.12) / 0.28)
        if p <= 0: yy += 112; continue
        sc = 0.7 + 0.3 * p + 0.06 * math.sin(min(1, p) * math.pi)
        f = fCap.font_variant(size=int(92 * sc)); f.set_variation_by_name('Black')
        bb = d.textbbox((0, 0), ln, font=f); tw, th = bb[2] - bb[0], bb[3] - bb[1]
        x = (W - tw) / 2; a = int(255 * min(1, p * 1.5))
        if i == hi:
            d.rounded_rectangle((x - 26, yy - 8, x + tw + 26, yy + th + 30), radius=18, fill=RED + (a,))
        else:
            sh = rgba(); ImageDraw.Draw(sh).text((x + 4, yy + 6 - bb[1]), ln, font=f, fill=(0, 0, 0, int(a * .7)))
            lay = Image.alpha_composite(lay, sh.filter(ImageFilter.GaussianBlur(7))); d = ImageDraw.Draw(lay)
        d.text((x, yy - bb[1] + 10), ln, font=f, fill=WHITE + (a,))
        yy += 112
    return lay

def shadow_paste(lay, card, x, y, blur=24, op=0.55):
    sh = Image.new('RGBA', card.size, (0, 0, 0, 0))
    sh.putalpha(card.getchannel('A').point(lambda v: int(v * op)))
    pad = blur * 2
    big = Image.new('RGBA', (card.width + 2 * pad, card.height + 2 * pad), (0, 0, 0, 0))
    big.paste(sh, (pad, pad)); big = big.filter(ImageFilter.GaussianBlur(blur))
    lay.alpha_composite(big, (int(x - pad), int(y - pad + 14)))
    lay.alpha_composite(card, (int(x), int(y)))

def check_icon(d, cx, cy, r, col=RED):
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=col)
    d.line((cx - r * .45, cy, cx - r * .1, cy + r * .38, cx + r * .5, cy - r * .35), fill=WHITE, width=max(3, int(r * .22)), joint='curve')

def toast(title, sub):
    w, h = 860, 150
    c = Image.new('RGBA', (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(c)
    d.rounded_rectangle((0, 0, w, h), radius=36, fill=(250, 248, 246, 240))
    d.rounded_rectangle((24, 28, 118, 122), radius=24, fill=PLUM)
    d.text((44, 48), 'N', font=font('PFI.ttf', 54, 'Medium Italic'), fill=GOLD)
    d.text((142, 30), title, font=fUIb, fill=(25, 20, 24)); d.text((w - 110, 36), 'сейчас' if title and sub.startswith('Ваши') else 'hozir', font=fSm, fill=(140, 130, 135))
    d.text((142, 84), sub, font=fUI, fill=(70, 60, 66))
    check_icon(d, w - 60, 100, 22)
    return c

def thumb(name, w, h, cy=0.42, r=18):
    im = src(name); iw, ih = im.size
    s = max(w / iw, h / ih); cw, ch = w / s, h / s
    x0 = (iw - cw) / 2; y0 = min(max(0, cy * ih - ch / 2), ih - ch)
    t = im.resize((w, h), Image.BICUBIC, box=(x0, y0, x0 + cw, y0 + ch)).convert('RGBA')
    m = Image.new('L', (w, h), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, w, h), radius=r, fill=255)
    t.putalpha(m); return t

# ---------- phone with chat ----------
PW, PH = 640, 1240
def phone(t, L):
    """t: local time in scene."""
    ph = Image.new('RGBA', (PW, PH), (0, 0, 0, 0)); d = ImageDraw.Draw(ph)
    d.rounded_rectangle((0, 0, PW, PH), radius=86, fill=(18, 18, 20))
    d.rounded_rectangle((14, 14, PW - 14, PH - 14), radius=74, fill=(236, 229, 221))
    # header
    d.rounded_rectangle((14, 14, PW - 14, 190), radius=74, fill=(250, 247, 243)); d.rectangle((14, 110, PW - 14, 190), fill=(250, 247, 243))
    d.rounded_rectangle((PW / 2 - 90, 34, PW / 2 + 90, 72), radius=19, fill=(18, 18, 20))
    d.ellipse((40, 104, 112, 176), fill=PLUM); d.text((60, 114), 'N', font=font('PFI.ttf', 44, 'Medium Italic'), fill=GOLD)
    d.text((130, 108), 'NUR Beauty AI', font=fUIb, fill=(25, 20, 24)); d.text((130, 150), 'bot', font=fSm, fill=(120, 140, 170))
    msgs = []  # (start, kind, payload)
    msgs.append((0.3, 'me_img', 'before')); msgs.append((0.7, 'me', L['me1']))
    msgs.append((1.4, 'bot', L['bot1'])); msgs.append((1.7, 'opts', L['opts']))
    msgs.append((2.7, 'me', L['me2'])); msgs.append((3.4, 'bot', L['bot2'])); msgs.append((3.7, 'gal', ('studio', 'atlas', 'bride')))
    # layout bottom-up: compute heights
    def hgt(k, p):
        return {'me_img': 300, 'me': 86, 'bot': 86, 'opts': 230, 'gal': 250}[k] + 16
    chat = Image.new('RGBA', (PW, PH), (0, 0, 0, 0)); cd = ImageDraw.Draw(chat)
    vis = [(s, k, p) for s, k, p in msgs if t >= s]
    total = sum(hgt(k, p) for s, k, p in vis)
    y = PH - 130 - total  # input bar at bottom
    for s, k, p in vis:
        a = eout((t - s) / 0.3); hh = hgt(k, p)
        off = int((1 - a) * 40)
        if k == 'me_img':
            th = thumb('before', 220, 290, 0.38, 22); bx = PW - 40 - 220
            chat.alpha_composite(th, (bx, y + off))
        elif k in ('me', 'bot'):
            tw = cd.textbbox((0, 0), p, font=fUI)[2]
            bw = tw + 50
            bx = PW - 40 - bw if k == 'me' else 40
            col = (214, 245, 200) if k == 'me' else (255, 255, 255)
            cd.rounded_rectangle((bx, y + off, bx + bw, y + off + 74), radius=30, fill=col)
            cd.text((bx + 25, y + off + 18), p, font=fUI, fill=(25, 20, 24))
        elif k == 'opts':
            for i, (o, nm) in enumerate(zip(p, ('studio', 'atlas', 'bride'))):
                bx = 40 + i * 190
                tb = thumb(nm, 172, 170, 0.33, 18); chat.alpha_composite(tb, (bx, y + off))
                cd.rounded_rectangle((bx, y + off + 176, bx + 172, y + off + 220), radius=14, fill=(255, 255, 255))
                tw = cd.textbbox((0, 0), o, font=fSm)[2]
                cd.text((bx + (172 - tw) / 2, y + off + 182), o, font=fSm, fill=(30, 110, 200))
        elif k == 'gal':
            for i, nm in enumerate(p):
                q = eout((t - s - i * 0.15) / 0.3)
                if q <= 0: continue
                tb = thumb(nm, 172, 240, 0.35, 16); bx = 40 + i * 190
                chat.alpha_composite(tb.resize((max(1, int(172 * (0.8 + .2 * q))), max(1, int(240 * (0.8 + .2 * q))))), (bx, y + off))
        y += hh
    cm = Image.new('L', (PW, PH), 0); ImageDraw.Draw(cm).rectangle((0, 192, PW, PH - 124), fill=255)
    ph.paste(chat, (0, 0), ImageChops.multiply(cm, chat.getchannel('A')))
    # input bar
    d.rounded_rectangle((30, PH - 112, PW - 120, PH - 44), radius=34, fill=(255, 255, 255))
    d.text((60, PH - 96), 'Сообщение' if L is T['ru'] else 'Xabar', font=fSm, fill=(160, 155, 160))
    d.ellipse((PW - 104, PH - 112, PW - 36, PH - 44), fill=(40, 150, 230))
    d.polygon([(PW - 80, PH - 92), (PW - 54, PH - 78), (PW - 80, PH - 64)], fill=WHITE)
    m = Image.new('L', (PW, PH), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, PW, PH), radius=86, fill=255)
    out = Image.new('RGBA', (PW, PH), (0, 0, 0, 0)); out.paste(ph, (0, 0), m)
    return out

def stamp(t, start, text, y, crossed=True, x=None):
    lay = rgba(); p = eout((t - start) / 0.3)
    if p <= 0: return lay
    c = Image.new('RGBA', (1, 1)); d0 = ImageDraw.Draw(c)
    bb = d0.textbbox((0, 0), text, font=fStamp); tw, th = bb[2] - bb[0], bb[3] - bb[1]
    w, h = tw + 100, th + 64
    card = Image.new('RGBA', (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(card)
    d.rounded_rectangle((0, 0, w, h), radius=28, fill=(255, 255, 255, 245))
    d.text((50, 32 - bb[1]), text, font=fStamp, fill=(30, 24, 28))
    if crossed:
        q = ease((t - start - 0.35) / 0.25)
        if q > 0: d.line((26, h / 2 + 2, 26 + (w - 52) * q, h / 2 + 2), fill=RED, width=12)
    sc = 0.6 + 0.4 * p
    card = card.resize((max(1, int(w * sc)), max(1, int(h * sc))), Image.BICUBIC)
    cx = W / 2 if x is None else x
    shadow_paste(lay, card, cx - card.width / 2, y + (1 - p) * 30)
    return lay

def step_card(t, start, n, text, y):
    lay = rgba(); p = eout((t - start) / 0.32)
    if p <= 0: return lay
    w, h = 800, 130
    card = Image.new('RGBA', (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(card)
    d.rounded_rectangle((0, 0, w, h), radius=30, fill=(255, 255, 255, 240))
    d.rounded_rectangle((18, 18, 112, 112), radius=22, fill=RED)
    bb = d.textbbox((0, 0), str(n), font=fNum)
    d.text((65 - (bb[2] - bb[0]) / 2 - bb[0], 65 - (bb[3] - bb[1]) / 2 - bb[1]), str(n), font=fNum, fill=WHITE)
    d.text((140, 65 - 28), text.upper(), font=fCard, fill=(30, 24, 28))
    x = (W - w) / 2 - (1 - p) * 200
    card.putalpha(card.getchannel('A').point(lambda v: int(v * p)))
    shadow_paste(lay, card, x, y)
    return lay

def kb(name, t, t0, t1, z0, z1, cy=0.42):
    p = ease((t - t0) / (t1 - t0)); return cover(name, z0 + (z1 - z0) * p, 0.5, cy)

def make(lang):
    R.AI_Y = 1390
    L = T[lang]
    S2, S3, S4, S5, S6 = 3.0, 8.6, 12.0, 16.2, 19.6
    TOTAL = 23.6
    bg2 = vignette_red(blur_bg('studio', 1.1))
    bg3 = vignette_red(blur_bg('business', 1.1, dark=0.6))
    def frame(t):
        if t < S2:   # hook: presenter + toast + caption
            base = R.shade(kb('before', t, 0, S2, 1.18, 1.05, 0.40), 0.25, 0.55)
            lay = rgba()
            p = eout((t - 0.5) / 0.4)
            if p > 0:
                c = toast(L['toast_t'], L['toast_s']); shadow_paste(lay, c, (W - c.width) / 2, 170 - (1 - p) * 220)
            img = comp(base, lay, caption(t, 0.1, L['cap1']), R.ai_tag(1))
            if t > S2 - 0.3: img = flash_cut(img, bg2, (t - (S2 - 0.3)) / 0.6)
            return img
        if t < S3:   # phone chat
            lt = t - S2
            lay = rgba()
            p = eout(lt / 0.5); ph = phone(lt, L)
            sc = 0.86 + 0.06 * p
            ph = ph.resize((int(PW * sc), int(PH * sc)), Image.BICUBIC)
            ang = (1 - p) * 8
            ph = ph.rotate(ang, resample=Image.BICUBIC, expand=True)
            shadow_paste(lay, ph, (W - ph.width) / 2, 120 + (1 - p) * 500, blur=40, op=0.7)
            return comp(bg2, lay, caption(lt, 0.2, L['cap2'], y=1530))
        if t < S4:   # crossed items + price
            lt = t - S3
            lays = [stamp(lt, 0.2 + i * 0.55, s, 300 + i * 200) for i, s in enumerate(L['nope'])]
            pr = R.pill(lt, 2.6, L['price'], 1140, font('MS.ttf', 72, 'Black'), bg=GOLD, fg=PLUM)
            img = comp(bg3, *lays, pr, caption(lt, 0.0, L['cap3'], y=1450))
            if lt > S4 - S3 - 0.3: img = flash_cut(img, cover('studio', 1.12), (lt - (S4 - S3 - 0.3)) / 0.6)
            return img
        if t < S5:   # 3 steps over studio look
            lt = t - S4
            base = R.shade(kb('studio', t, S4, S5, 1.12, 1.02, 0.40), 0.2, 0.5)
            lays = [step_card(lt, 0.9 + i * 0.6, i + 1, s, 880 + i * 160) for i, s in enumerate(L['steps'])]
            return comp(base, caption(lt, 0.0, L['cap4'], y=200, hi=1), *lays, R.ai_tag(1))
        if t < S6:   # quick looks montage
            lt = t - S5
            seq = ['atlas', 'bride', 'business', 'copper', 'redlips']
            seg = (S6 - S5) / len(seq); i = min(len(seq) - 1, int(lt / seg)); q = (lt - i * seg) / seg
            base = R.shade(cover(seq[i], 1.10 - 0.06 * q, 0.5, 0.40), 0.2, 0.5)
            img = comp(base, caption(lt, 0.0, L['cap5'], y=1500), R.ai_tag(1))
            if q < 0.12 and i > 0: img = Image.blend(Image.new('RGB', (W, H), WHITE), img, 0.5 + 0.5 * q / 0.12)
            if t > S6 - 0.3: img = flash_cut(img, end_card(S6, S6, *L['end'][:2], BOT, []), (t - (S6 - 0.3)) / 0.6)
            return img
        return end_card(t, S6, L['end'][0], L['end'][1], BOT, L['end'][2])
    return frame, TOTAL

if __name__ == '__main__':
    what = sys.argv[1]
    if what.startswith('still'):
        lang = sys.argv[2]; fr, tot = make(lang)
        ts = [float(x) for x in sys.argv[3:]]
        ims = [fr(x).resize((270, 480)) for x in ts]
        sheet = Image.new('RGB', (270 * len(ims), 480))
        for i, im in enumerate(ims): sheet.paste(im, (270 * i, 0))
        sheet.save(R.D + f'/still_r8_{lang}.jpg', quality=85)
    else:
        lang = what; fr, tot = make(lang)
        print(render(f'reel8_motion_{lang}', tot, fr, music='music3.wav'))
