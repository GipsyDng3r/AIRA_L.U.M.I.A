"""Fabrique les expressions d'Aira à partir de l'illustration d'origine, sans la redessiner.

Les yeux et les bouches livrés viennent désormais de `apps/desktop/scripts/expressions.mjs` : ne reprendre ici que la tête, les sourcils et le halo.

Chaque calque ne couvre que les yeux, la bouche ou les sourcils : cheveux, costume et décor restent ceux
de l'original. Usage : uv run --with opencv-python-headless --with pillow expressions.py original.png en-pied.png dossier/
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

# Cadrage de la tête dans l'original (832 x 1248). Le dessin en pied (1664 x 2496) l'entoure de ciel : l'original y occupe
# le rectangle (116, 120, 1547, 2267), dont `components/Aira.tsx` déduit la place de la tête.
HEAD = (295, 50, 575, 330)
SIZE, OUT, SS = 800, 560, 4
INK = (38, 18, 24, 255)
BROW = (118, 72, 62, 255)

EYES = [
    [(234, 522), (242, 500), (262, 497), (285, 498), (305, 507), (321, 518), (329, 540), (325, 556), (305, 564),
     (290, 567), (268, 559), (250, 548), (238, 539)],
    [(403, 492), (410, 474), (425, 461), (440, 454), (462, 443), (480, 436), (503, 437), (515, 446), (513, 470),
     (505, 489), (494, 506), (478, 517), (446, 520), (431, 506), (424, 489)],
]  # fmt: skip
MOUTH = [(362, 628), (380, 632), (415, 626), (432, 615), (441, 616), (436, 632), (418, 644), (402, 655), (384, 650), (366, 642)]
BROW_L = [(214, 472), (240, 461), (265, 456), (290, 463), (290, 469), (262, 465), (240, 470), (216, 480)]
BROW_R = [(370, 430), (400, 415), (440, 402), (475, 397), (475, 405), (440, 411), (402, 424), (372, 438)]


def polygon(points, grow=0):
    m = Image.new("L", (SIZE, SIZE))
    ImageDraw.Draw(m).polygon(points, fill=255)
    m = np.array(m)
    return cv2.dilate(m, np.ones((grow, grow), np.uint8)) if grow else m


def curve(points, n=60):
    """Courbe de Bézier quadratique passant par trois points."""
    (x0, y0), (xm, ym), (x1, y1) = points
    cx, cy = 2 * xm - (x0 + x1) / 2, 2 * ym - (y0 + y1) / 2
    t = np.linspace(0, 1, n)
    return (1 - t) ** 2 * x0 + 2 * t * (1 - t) * cx + t**2 * x1, (1 - t) ** 2 * y0 + 2 * t * (1 - t) * cy + t**2 * y1


def skin_under(head, mask):
    """Teint estimé sous le masque, d'après les seuls pixels de peau voisins (ni cheveux, ni traits, ni blanc)."""
    r, g, b = (head[..., i].astype(np.float32) for i in range(3))
    skin = ((r > 198) & (g > 140) & (g < 218) & (r - b > 25) & (r - b < 78)).astype(np.uint8)
    skin = cv2.erode(skin, np.ones((3, 3), np.uint8)) * (cv2.dilate(mask, np.ones((3, 3), np.uint8)) == 0)
    total, weight = np.zeros((SIZE, SIZE, 3), np.float32), np.zeros((SIZE, SIZE, 1), np.float32)
    for sigma, share in ((5, 1), (12, 1e-2), (25, 1e-4), (60, 1e-6)):
        total += share * cv2.GaussianBlur(head.astype(np.float32) * skin[..., None], (0, 0), sigma)
        weight += share * cv2.GaussianBlur(skin.astype(np.float32), (0, 0), sigma)[..., None]
    return np.clip(total / np.maximum(weight, 1e-9), 0, 255)


class Layer:
    def __init__(self, head, *masks, hair=False):
        self.base = np.zeros((SIZE, SIZE, 4), np.uint8)
        self.ink = Image.new("RGBA", (SIZE * SS, SIZE * SS))
        self.draw = ImageDraw.Draw(self.ink)
        if masks:
            mask = np.maximum.reduce(masks)
            # Les sourcils passent sur des mèches : leur trait fin s'efface en prolongeant ce qui l'entoure.
            self.base[..., :3] = cv2.inpaint(head, mask, 5, cv2.INPAINT_TELEA) if hair else skin_under(head, mask)
            self.base[..., 3] = cv2.GaussianBlur(mask, (0, 0), 1.6)

    def stroke(self, points, width, taper=(0.15, 0.15), color=INK):
        xs, ys = curve(points)
        for i, (x, y) in enumerate(zip(xs, ys, strict=True)):
            t = i / (len(xs) - 1)
            w = width * min(1, taper[0] + t * 4, taper[1] + (1 - t) * 4) / 2
            self.draw.ellipse([(x - w) * SS, (y - w) * SS, (x + w) * SS, (y + w) * SS], fill=color)
        return self

    def shape(self, points, fill):
        self.draw.polygon([(x * SS, y * SS) for x, y in points], fill=fill)
        return self

    def open_mouth(self, top, bottom, teeth):
        """Bouche ouverte : intérieur, dents du haut et langue, limités au contour."""
        xs, ys = curve(top)
        up, down = [*zip(xs, ys, strict=True)], [*zip(*curve(bottom), strict=True)]
        inside = Image.new("L", self.ink.size)
        ImageDraw.Draw(inside).polygon([(x * SS, y * SS) for x, y in [*up, *reversed(down)]], fill=255)
        fill = Image.new("RGBA", self.ink.size, (142, 44, 54, 255))
        d = ImageDraw.Draw(fill)
        (x0, _), (_, low), (x1, _) = bottom
        d.ellipse([v * SS for v in (x0 + (x1 - x0) * 0.2, low - 11, x1 - (x1 - x0) * 0.14, low + 14)], fill=(238, 132, 128, 255))
        d.polygon([(x * SS, y * SS) for x, y in [*up, *((x, y + teeth) for x, y in reversed(up))]], fill=(255, 251, 250, 255))
        self.ink.paste(fill, (0, 0), inside)
        return self.stroke(bottom, 3, (0.5, 0.5)).stroke(top, 4, (0.5, 0.5))

    def image(self):
        out = Image.fromarray(self.base, "RGBA")
        out.alpha_composite(self.ink.resize((SIZE, SIZE), Image.LANCZOS))
        return out


def layers(head):
    eyes = [polygon(p, 5) for p in EYES]
    mouth, brows = polygon(MOUTH, 5), [polygon(BROW_L, 3), polygon(BROW_R, 3)]
    made = {}
    # Clignement : paupières baissées.
    made["yeux-clos"] = (
        Layer(head, *eyes)
        .stroke([(217, 532), (272, 562), (328, 547)], 6).stroke([(238, 547), (232, 551), (226, 553)], 3.5)
        .stroke([(251, 555), (247, 560), (242, 564)], 3)
        .stroke([(406, 493), (464, 508), (520, 450)], 6).stroke([(504, 474), (510, 478), (516, 479)], 3.5)
        .stroke([(493, 487), (498, 492), (504, 495)], 3)
    )  # fmt: skip
    # Yeux rieurs : arcs vers le haut, comme dans les mangas.
    made["yeux-rieurs"] = (
        Layer(head, *eyes)
        .stroke([(228, 541), (276, 513), (327, 548)], 7).stroke([(239, 531), (231, 528), (224, 529)], 4)
        .stroke([(408, 496), (458, 461), (513, 474)], 7).stroke([(501, 464), (509, 458), (517, 456)], 4)
    )  # fmt: skip
    made["bouche-mi"] = Layer(head, mouth).open_mouth(
        [(380, 635), (403, 636), (425, 625)], [(380, 635), (406, 655), (425, 625)], 4)  # fmt: skip
    made["bouche-ouverte"] = Layer(head, mouth).open_mouth(
        [(370, 633), (402, 637), (433, 620)], [(370, 633), (407, 669), (433, 620)], 7)  # fmt: skip
    made["bouche-pense"] = Layer(head, mouth).stroke([(387, 641), (403, 633), (421, 633)], 4)
    top, bottom = curve([(374, 634), (402, 637), (432, 621)]), curve([(380, 652), (407, 656), (432, 639)])
    grid = [*zip(*top, strict=True), *reversed([*zip(*bottom, strict=True)])]
    made["bouche-grimace"] = (
        Layer(head, mouth).shape(grid, (255, 250, 250, 255))
        .stroke([(373, 634), (402, 637), (433, 621)], 3.6).stroke([(380, 653), (407, 657), (432, 640)], 3.2)
        .stroke([(374, 634), (375, 644), (381, 653)], 3.2).stroke([(432, 621), (436, 631), (432, 640)], 3.2)
        .stroke([(378, 644), (405, 647), (433, 631)], 1.6, color=(120, 90, 100, 255))
    )  # fmt: skip
    made["sourcils-hauts"] = (
        Layer(head, *brows, hair=True).stroke([(220, 463), (252, 449), (286, 454)], 4, (0.5, 0.4), BROW)
        .stroke([(378, 421), (416, 401), (468, 389)], 4, (0.4, 0.5), BROW)
    )  # fmt: skip
    made["sourcils-tristes"] = (
        Layer(head, *brows, hair=True).stroke([(220, 482), (254, 469), (284, 449)], 4, (0.5, 0.5), BROW)
        .stroke([(380, 409), (420, 405), (472, 411)], 4, (0.5, 0.5), BROW)
        .shape([(490, 526), (484, 540), (485, 547), (490, 550), (495, 547), (496, 540)], (170, 214, 250, 235))
        .stroke([(490, 525), (482, 541), (490, 551)], 2, color=(70, 90, 140, 255))
        .stroke([(490, 525), (498, 541), (490, 551)], 2, color=(70, 90, 140, 255))
    )  # fmt: skip
    return {k: v.image() for k, v in made.items()}


def neon(figure):
    """Halo des deux anneaux lumineux, posé en lumière additive par l'interface pour les faire pulser."""
    small = figure.resize((832, 1248), Image.LANCZOS)
    px = np.array(small).astype(np.float32)
    bright = px.max(-1)
    # Les anneaux se distinguent des ailes, claires elles aussi, par un trait fin plus lumineux que ses abords.
    ridge = bright - cv2.morphologyEx(bright, cv2.MORPH_OPEN, np.ones((13, 13), np.uint8))
    glow = ((bright > 235) & (px[..., 2] > 235) & (px[..., 2] - px[..., 1] > 12) & (ridge > 12)).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(glow, np.ones((3, 3), np.uint8)))
    long = [n for n in range(1, count) if max(stats[n, 2], stats[n, 3]) > 60]
    light = cv2.GaussianBlur(px * (np.isin(labels, long) & (glow > 0))[..., None], (0, 0), 6) * 1.6
    return Image.fromarray(np.clip(light, 0, 255).astype(np.uint8)).resize((416, 624), Image.LANCZOS)


def main(source, full, target):
    original, figure = (Image.open(p).convert("RGB") for p in (source, full))
    crop = original.crop(HEAD).resize((SIZE, SIZE), Image.LANCZOS)
    target = Path(target)
    target.mkdir(parents=True, exist_ok=True)
    crop.resize((OUT, OUT), Image.LANCZOS).save(target / "tete.webp", quality=88)
    figure.resize((1024, 1536), Image.LANCZOS).save(target / "heroine.webp", quality=88, method=6)
    neon(figure).save(target / "neons.webp", quality=70)
    for name, picture in layers(np.array(crop)).items():
        picture.resize((OUT, OUT), Image.LANCZOS).save(target / f"{name}.webp", quality=88, alpha_quality=95)


if __name__ == "__main__":
    main(*sys.argv[1:])
