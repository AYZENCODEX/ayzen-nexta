"""Bundle the rendered demo into one PDF and a per-role PNG zip.

Input:  shots/<role>/*.png (written by scripts/demo-shots.cjs)
Output: dist-demo-artifacts/nexta-demo.pdf, nexta-demo-<role>.zip
"""
import json, os, zipfile
from PIL import Image, ImageDraw, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
SHOTS = os.path.join(REPO, "demo/shots")
OUT = os.path.join(REPO, "demo/artifacts")
os.makedirs(OUT, exist_ok=True)

TITLES = {
    "ceo": ("Chairman's office", "Every module, every approval chain, the whole company tree."),
    "manager": ("Growth · outreach pod", "Team, workload and review queues for one pod."),
    "intern": ("Outreach intern", "My leads, my tasks, my work log, my payslip."),
}
ORDER = ["ceo", "manager", "intern"]

def font(size, bold=False):
    for p in ("/usr/share/fonts/truetype/inter/Inter-Bold.ttf" if bold else "/usr/share/fonts/truetype/inter/Inter-Regular.ttf",
              "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()

def cover(role, n):
    img = Image.new("RGB", (1600, 1000), (7, 17, 32))
    d = ImageDraw.Draw(img)
    # seven-shade ladder as a rule, so the palette is visible on the cover
    shades = [(11, 26, 48), (16, 36, 64), (22, 47, 82), (29, 60, 100), (44, 84, 130), (96, 143, 188), (214, 232, 245)]
    for i, c in enumerate(shades):
        d.rectangle([100 + i * 88, 700, 100 + i * 88 + 72, 792], fill=c)
    d.text((100, 250), "NEXTA", font=font(96, True), fill=(236, 242, 250))
    d.text((100, 370), TITLES.get(role, (role, ""))[0], font=font(46, True), fill=(150, 190, 232))
    d.text((100, 440), TITLES.get(role, (role, ""))[1], font=font(26), fill=(140, 160, 184))
    d.text((100, 830), f"role · {role}    {n} screens rendered from the live component", font=font(22), fill=(120, 140, 164))
    d.text((100, 870), "fixture data · routes, API and permissions unchanged", font=font(20), fill=(96, 116, 140))
    return img

pages = []
manifest = json.load(open(os.path.join(SHOTS, "manifest.json")))
for role in ORDER:
    if role not in manifest:
        continue
    dirp = os.path.join(SHOTS, role)
    files = sorted(f for f in os.listdir(dirp) if f.endswith(".png"))
    pages.append(cover(role, len(files)))
    for f in files:
        im = Image.open(os.path.join(dirp, f)).convert("RGB")
        # fit to a 1600-wide page, cap height so tall pages stay readable
        if im.width != 1600:
            im = im.resize((1600, round(im.height * 1600 / im.width)), Image.LANCZOS)
        pages.append(im)

pdf = os.path.join(OUT, "nexta-demo.pdf")
pages[0].save(pdf, "PDF", resolution=144.0, save_all=True, append_images=pages[1:])

zips = []
for role in ORDER:
    dirp = os.path.join(SHOTS, role)
    if not os.path.isdir(dirp):
        continue
    zp = os.path.join(OUT, f"nexta-demo-{role}.zip")
    with zipfile.ZipFile(zp, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(os.listdir(dirp)):
            if f.endswith(".png"):
                z.write(os.path.join(dirp, f), f"{role}/{f}")
    zips.append(zp)

for p in [pdf] + zips:
    print(f"{p}  {os.path.getsize(p)/1024/1024:.1f} MB")
print(f"pdf pages: {len(pages)}")
