"""Architecture diagram for ZeroSevenMarkets (needs Pillow). Usage: python docs/architecture_gif.py docs/architecture.gif|.png|.pdf"""
import sys
from PIL import Image, ImageDraw, ImageFont

OUT = sys.argv[1]
W, H = 1400, 880
F = 'C:/Windows/Fonts/'
def font(name, size): return ImageFont.truetype(F + name, size)
TITLE = font('seguisb.ttf', 26); H2 = font('seguisb.ttf', 15); B = font('seguisb.ttf', 14)
R = font('segoeui.ttf', 12); S = font('segoeui.ttf', 11); MONO = font('consola.ttf', 11); CAP = font('seguisb.ttf', 17); CAPS = font('segoeui.ttf', 14)

BG = (11, 22, 45); BAND = (17, 32, 62); BOX = (24, 44, 82); CHIP = (33, 58, 104); LINE = (58, 84, 130)
TXT = (232, 238, 248); MUTED = (150, 168, 198); GOLD = (232, 182, 72); GOLD_D = (120, 94, 40); BLUE = (96, 165, 250); GREEN = (74, 222, 128)

nodes = {}  # name -> (x0, y0, x1, y1)

def rr(d, box, fill, outline=None, width=1, r=8): d.rounded_rectangle(box, r, fill=fill, outline=outline, width=width)
def ctext(d, box, text, f, fill=TXT, dy=0):
    x0, y0, x1, y1 = box; w = d.textlength(text, font=f)
    d.text(((x0 + x1 - w) / 2, (y0 + y1) / 2 - f.size * 0.62 + dy), text, font=f, fill=fill)

def band(d, y0, y1, label, path):
    rr(d, (24, y0, W - 24, y1), BAND, LINE, 1, 12)
    d.text((40, y0 + 8), label, font=H2, fill=GOLD)
    d.text((40 + d.textlength(label, font=H2) + 10, y0 + 11), path, font=MONO, fill=MUTED)

def node(d, name, box, title, sub=None, chip=False):
    nodes[name] = box
    rr(d, box, CHIP if chip else BOX, LINE, 1, 7)
    if sub:
        ctext(d, box, title, B if not chip else R, dy=-8)
        ctext(d, box, sub, S, MUTED, dy=9)
    else:
        ctext(d, box, title, B if not chip else R)

def base():
    im = Image.new('RGB', (W, H), BG); d = ImageDraw.Draw(im)
    d.text((32, 18), 'ZeroSevenMarkets', font=TITLE, fill=GOLD)
    d.text((32 + d.textlength('ZeroSevenMarkets', font=TITLE) + 12, 26), 'system architecture  ·  Node.js, zero dependencies  ·  BRD v0.2', font=CAPS, fill=MUTED)

    # 1. clients
    band(d, 62, 168, 'Clients', 'public/  ·  single-page app, EN / AR (RTL), hash router')
    chips = [('site', 'Website', 'calculators, calendar'), ('onb', 'Open an account', '10-step wizard'), ('portal', 'Client portal', 'cashier, statements'),
             ('trader', 'ZeroSeven Trader', 'charts, 42 indicators'), ('partner', 'Partner portal', 'IB links, commissions'), ('bo', 'Back office', 'role-based')]
    x = 40
    for n, t, s in chips:
        node(d, n, (x, 96, x + 150, 152), t, s, chip=True); x += 160
    rr(d, (1010, 70, W - 32, 160), (40, 30, 52), (120, 80, 140), 1, 10)
    d.text((1024, 78), 'External (simulated)', font=H2, fill=(214, 170, 240))
    node(d, 'ext', (1024, 104, W - 46, 150), 'Payment providers', 'card + 3-D Secure, e-wallets, bank, USDT', chip=True)

    # 2. HTTP
    band(d, 184, 290, 'HTTP server', 'src/server.js  ·  src/api/*.js')
    chips = [('sec', 'Security headers', 'CSP, HSTS, no inline JS'), ('csrf', 'CSRF + rate limits', 'x-zs header, per-IP/user'),
             ('auth', 'Sessions + 2FA', 'TOTP, roles, devices'), ('api', 'JSON API', 'public·portal·trader·IB·BO'),
             ('sse', 'SSE hub', 'prices batched 200 ms'), ('pspw', 'PSP pages + webhooks', 'HMAC-signed callbacks'), ('static', 'Static files', 'SPA, banners, PDFs')]
    x = 40
    for n, t, s in chips:
        node(d, n, (x, 218, x + 182, 274), t, s, chip=True); x += 190

    # 3. domain
    band(d, 306, 628, 'Domain services', 'src/domain/  ·  in-memory state, written through to SQLite in the same transaction')
    left = [('feed', 'Price feed', 'simulator / replay'), ('notify', 'Notifier', 'in-app, e-mail/SMS outbox'), ('jobs', 'Job runner', 'swaps, posting, recon')]
    y = 340
    for n, t, s in left:
        node(d, n, (40, y, 236, y + 76), t, s); y += 94
    grid = [[('engine', 'Trading engine', 'orders, margin, stop-out, NBP'), ('lev', 'Dynamic leverage', 'tiers, equity, news/weekend'), ('ledger', 'Double-entry ledger', 'integer cents, immutable'), ('pay', 'Payments', 'limits, return-to-source, recon')],
            [('clients', 'Clients & KYC', 'onboarding, appropriateness'), ('comp', 'Compliance & AML', 'sanctions/PEP, EDD, cases'), ('ib', 'IB programme', 'multi-tier rebates, CPA'), ('psp', 'PSP simulator', 'cascade, 3DS, settlement')],
            [('settings', 'Settings & four-eyes', 'change control'), ('reports', 'Reports & PDFs', 'statements, best execution'), ('audit', 'Audit log', 'hash-chained'), ('crypto', 'Crypto & auth', 'scrypt, AES-256-GCM, TOTP')]]
    y = 340
    for row in grid:
        x = 260
        for n, t, s in row:
            node(d, n, (x, y, x + 262, y + 76), t, s); x += 278
        y += 94

    # 4. storage
    band(d, 644, 774, 'Storage', 'data/  ·  ZS_DATA_DIR')
    st = [('db', 'SQLite (WAL)', 'node:sqlite · immutability triggers', 430), ('docs', 'Encrypted documents', 'AES-256-GCM at rest', 230),
          ('logs', 'Logs', 'sensitive data redacted', 200), ('ticks', 'Tick files', 'daily CSV', 170), ('rep', 'Report archive', 'daily, hard-rules report', 210)]
    x = 40
    for n, t, s, w in st:
        node(d, n, (x, 678, x + w, 756), t, s); x += w + 20

    # static layer connectors
    for xx in (200, 700, 1200):
        for y0, y1 in ((168, 184), (290, 306), (628, 644)):
            d.line((xx, y0, xx, y1), fill=LINE, width=2)
    return im

def center(b): return ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
def clip(b, p, q):
    """Point where the segment from the centre of box b towards q leaves the box."""
    (cx, cy), (tx, ty) = p, q
    dx, dy = tx - cx, ty - cy
    hw, hh = (b[2] - b[0]) / 2, (b[3] - b[1]) / 2
    t = min(hw / abs(dx) if dx else 1e9, hh / abs(dy) if dy else 1e9)
    return (cx + dx * t, cy + dy * t)
def seg(a, b):
    A, Bx = nodes[a], nodes[b]
    ca, cb = center(A), center(Bx)
    return clip(A, ca, cb), clip(Bx, cb, ca)

SCENES = [
    ('1  Price tick', 'Feed → engine revalues positions, fires SL/TP, margin call and stop-out → prices batched to every browser over SSE',
     ['feed', 'engine', 'ledger', 'notify', 'sse', 'trader'], BLUE),
    ('2  Market order', 'Trader → CSRF + 2FA + eligibility checks → margin by dynamic leverage → fill, double-entry posting, write-through → live update',
     ['trader', 'api', 'auth', 'engine', 'lev', 'ledger', 'db', 'sse', 'trader'], GOLD),
    ('3  Card deposit', 'Portal → hosted PSP page → signed webhook → ledger credit → AML monitoring → notification',
     ['portal', 'api', 'pay', 'pspw', 'ext', 'pspw', 'pay', 'ledger', 'comp', 'notify', 'sse', 'portal'], GREEN),
    ('4  Open an account', 'Wizard → KYC documents encrypted at rest → sanctions/PEP screening and risk rating → approval → live account, audit trail',
     ['onb', 'api', 'clients', 'docs', 'clients', 'comp', 'engine', 'audit', 'db'], (244, 114, 182)),
    ('5  Four-eyes change', 'Back office proposes leverage tiers → a second person approves → engine reloads → hash-chained audit record',
     ['bo', 'api', 'auth', 'settings', 'lev', 'engine', 'audit', 'db'], (251, 146, 60)),
    ('6  Daily jobs', 'Jobs → swaps and IB posting → client money reconciliation against bank and PSP settlements → reports archived',
     ['jobs', 'engine', 'ib', 'ledger', 'pay', 'reports', 'rep'], (45, 212, 191)),
]

def draw_scene(im, path, color, upto, frac, title, desc):
    d = ImageDraw.Draw(im)
    dim = tuple(int(c * 0.45 + BG[i] * 0.55) for i, c in enumerate(color))
    # caption
    rr(d, (24, 790, W - 24, 860), BAND, color, 2, 12)
    d.text((44, 800), title, font=CAP, fill=color)
    d.text((44, 828), desc, font=CAPS, fill=TXT)
    # completed + current segments
    visited = {path[0]}
    for i in range(min(upto + 1, len(path) - 1)):
        a, b = seg(path[i], path[i + 1])
        if i < upto:
            d.line((a, b), fill=color, width=3); visited.add(path[i + 1])
        else:
            d.line((a, b), fill=dim, width=3)
            px, py = a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac
            d.line((a, (px, py)), fill=color, width=3)
            d.ellipse((px - 7, py - 7, px + 7, py + 7), fill=color, outline=TXT, width=2)
    for n in visited:
        bx = nodes[n]
        d.rounded_rectangle((bx[0] - 2, bx[1] - 2, bx[2] + 2, bx[3] + 2), 8, outline=color, width=3)
    # arrowheads at visited ends
    for i in range(min(upto, len(path) - 1)):
        a, b = seg(path[i], path[i + 1])
        import math
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        p1 = (b[0] - 11 * math.cos(ang - 0.45), b[1] - 11 * math.sin(ang - 0.45))
        p2 = (b[0] - 11 * math.cos(ang + 0.45), b[1] - 11 * math.sin(ang + 0.45))
        d.polygon([b, p1, p2], fill=color)

bg = base()

# Static version (.png / .pdf): the layers plus a legend of the six main flows instead of the animation.
if OUT.lower().endswith(('.png', '.pdf')):
    im = Image.new('RGB', (W, 1000), BG); im.paste(bg.crop((0, 0, W, 780)), (0, 0)); d = ImageDraw.Draw(im)
    rr(d, (24, 790, W - 24, 984), BAND, LINE, 1, 12)
    d.text((44, 800), 'Main flows', font=CAP, fill=GOLD)
    for i, (title, desc, path, color) in enumerate(SCENES):
        y = 834 + i * 24
        d.rounded_rectangle((44, y + 3, 60, y + 17), 3, fill=color)
        d.text((72, y), title[3:], font=B, fill=color)
        d.text((230, y + 1), desc, font=CAPS, fill=TXT)
    if OUT.lower().endswith('.pdf'): im.save(OUT, 'PDF', resolution=144)
    else: im.save(OUT, optimize=True)
    print('saved', OUT); sys.exit(0)
# a fixed palette shared by every frame: no dithering, no palette flicker
pal_src = bg.copy(); pd = ImageDraw.Draw(pal_src)
for i, (_, _, _, c) in enumerate(SCENES):
    pd.rectangle((i * 20, 0, i * 20 + 19, 19), fill=c)
    dim = tuple(int(v * 0.45 + BG[j] * 0.55) for j, v in enumerate(c))
    pd.rectangle((i * 20, 20, i * 20 + 19, 39), fill=dim)
pal = pal_src.quantize(colors=128, dither=Image.Dither.NONE)

frames, durations = [], []
def add(im, ms):
    frames.append(im.quantize(palette=pal, dither=Image.Dither.NONE)); durations.append(ms)

intro = bg.copy(); d = ImageDraw.Draw(intro)
rr(d, (24, 790, W - 24, 860), BAND, GOLD, 2, 12)
d.text((44, 800), 'Four layers', font=CAP, fill=GOLD)
d.text((44, 828), 'Browser app  →  HTTP server (security, auth, API, SSE)  →  domain services  →  SQLite + encrypted files. Six flows follow.', font=CAPS, fill=TXT)
add(intro, 3000)

STEPS = 7
for title, desc, path, color in SCENES:
    for i in range(len(path) - 1):
        for s in range(STEPS):
            im = bg.copy(); draw_scene(im, path, color, i, (s + 1) / STEPS, title, desc); add(im, 55)
    im = bg.copy(); draw_scene(im, path, color, len(path) - 1, 0, title, desc); add(im, 2200)

frames[0].save(OUT, save_all=True, append_images=frames[1:], duration=durations, loop=0, optimize=True, disposal=1)
print(len(frames), 'frames')
