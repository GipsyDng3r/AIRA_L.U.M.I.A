"""Fabrique les expressions d'Aira à partir de l'illustration d'origine, sans la redessiner.

Chaque calque ne couvre que les yeux, la bouche ou les sourcils : cheveux, costume et décor restent ceux
de l'original. Usage : uv run --with opencv-python-headless --with pillow expressions.py original.jpg dossier/
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

# Cadrage de la tête dans l'original (1366 x 2048). `components/Oria.tsx` reprend ces valeurs.
HEAD = (452, 120, 882, 550)
SIZE, OUT, SS = 800, 560, 4
INK = (38, 18, 24, 255)
BROW = (176, 128, 78, 255)

EYES = [
    [(284, 447), (290, 436), (302, 427), (320, 429), (340, 433), (353, 442), (364, 460), (360, 468), (354, 479),
     (335, 483), (315, 483), (300, 475), (290, 459)],
    [(442, 451), (455, 433), (474, 420), (492, 411), (497, 405), (502, 411), (521, 411), (532, 420), (524, 438),
     (516, 452), (505, 465), (478, 468), (462, 460), (454, 447)],
]  # fmt: skip
MOUTH = [(374, 549), (390, 553), (420, 554), (448, 542), (457, 543), (454, 556), (432, 570), (426, 583), (409, 581), (384, 569)]
BROW_L = [(272, 403), (300, 403), (330, 408), (354, 417), (354, 426), (330, 419), (300, 413), (272, 411)]
BROW_R = [(430, 420), (437, 407), (462, 393), (492, 383), (516, 377), (516, 383), (492, 391), (465, 402), (440, 418), (433, 424)]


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
    skin = ((r > 235) & (g > 190) & (g < 232) & (r - b > 25) & (r - b < 70)).astype(np.uint8)
    skin = cv2.erode(skin, np.ones((5, 5), np.uint8)) * (cv2.dilate(mask, np.ones((9, 9), np.uint8)) == 0)
    total, weight = np.zeros((SIZE, SIZE, 3), np.float32), np.zeros((SIZE, SIZE, 1), np.float32)
    for sigma, share in ((10, 1), (25, 1e-2), (60, 1e-4)):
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
            self.base[..., 3] = cv2.GaussianBlur(mask, (0, 0), 0.8)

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
        .stroke([(280, 448), (320, 474), (363, 462)], 6).stroke([(293, 461), (288, 465), (283, 467)], 3.5)
        .stroke([(305, 469), (302, 474), (298, 478)], 3)
        .stroke([(444, 454), (490, 456), (534, 420)], 6).stroke([(522, 435), (528, 438), (534, 438)], 3.5)
        .stroke([(510, 447), (515, 451), (521, 453)], 3)
    )  # fmt: skip
    # Yeux rieurs : arcs vers le haut, comme dans les mangas.
    made["yeux-rieurs"] = (
        Layer(head, *eyes)
        .stroke([(285, 465), (322, 438), (362, 466)], 7).stroke([(294, 455), (287, 452), (281, 452)], 4)
        .stroke([(446, 457), (486, 425), (529, 444)], 7).stroke([(518, 434), (526, 429), (533, 428)], 4)
    )  # fmt: skip
    made["bouche-mi"] = Layer(head, mouth).open_mouth(
        [(390, 558), (420, 560), (445, 551)], [(390, 558), (421, 578), (445, 551)], 4)  # fmt: skip
    made["bouche-ouverte"] = Layer(head, mouth).open_mouth(
        [(380, 555), (419, 560), (452, 547)], [(380, 555), (422, 593), (452, 547)], 7)  # fmt: skip
    made["bouche-pense"] = Layer(head, mouth).stroke([(402, 562), (419, 555), (437, 558)], 4)
    top, bottom = curve([(386, 556), (418, 560), (450, 546)]), curve([(391, 573), (421, 579), (448, 564)])
    grid = [*zip(*top, strict=True), *reversed([*zip(*bottom, strict=True)])]
    made["bouche-grimace"] = (
        Layer(head, mouth).shape(grid, (255, 250, 250, 255))
        .stroke([(385, 556), (418, 560), (451, 546)], 3.6).stroke([(391, 574), (421, 580), (448, 565)], 3.2)
        .stroke([(386, 556), (386, 566), (392, 574)], 3.2).stroke([(450, 546), (453, 556), (448, 565)], 3.2)
        .stroke([(390, 566), (420, 570), (450, 556)], 1.6, color=(120, 90, 100, 255))
    )  # fmt: skip
    made["sourcils-hauts"] = (
        Layer(head, *brows, hair=True).stroke([(280, 399), (314, 391), (346, 403)], 5, (0.5, 0.4), BROW)
        .stroke([(437, 398), (464, 379), (498, 372)], 5, (0.4, 0.5), BROW)
    )  # fmt: skip
    made["sourcils-tristes"] = (
        Layer(head, *brows, hair=True).stroke([(280, 419), (314, 411), (343, 396)], 5, (0.5, 0.5), BROW)
        .stroke([(437, 391), (464, 395), (502, 392)], 5, (0.5, 0.5), BROW)
        .shape([(520, 462), (514, 476), (515, 483), (520, 486), (525, 483), (526, 476)], (170, 214, 250, 235))
        .stroke([(520, 461), (512, 477), (520, 487)], 2, color=(70, 90, 140, 255))
        .stroke([(520, 461), (528, 477), (520, 487)], 2, color=(70, 90, 140, 255))
    )  # fmt: skip
    return {k: v.image() for k, v in made.items()}


def neon(original):
    """Halo des anneaux lumineux, posé en lumière additive par l'interface pour les faire pulser."""
    px = np.array(original).astype(np.float32)
    bright, chroma = px.max(-1), px.max(-1) - px.min(-1)
    glow = ((bright > 190) & (chroma > 50) & (px[..., 2] > px[..., 0] - 5) & (px[..., 2] > 200)).astype(np.float32)
    x0, y0, x1, y1 = HEAD
    glow[y0:y1, x0:x1] = 0
    glow = cv2.morphologyEx(glow, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    light = cv2.GaussianBlur(px * glow[..., None], (0, 0), 11) * 1.5
    return Image.fromarray(np.clip(light, 0, 255).astype(np.uint8)).resize((416, 624), Image.LANCZOS)


def main(source, target):
    original = Image.open(source).convert("RGB")
    crop = original.crop(HEAD).resize((SIZE, SIZE), Image.LANCZOS)
    target = Path(target)
    target.mkdir(parents=True, exist_ok=True)
    crop.resize((OUT, OUT), Image.LANCZOS).save(target / "tete.webp", quality=88)
    original.resize((1024, 1536), Image.LANCZOS).save(target / "heroine.webp", quality=88, method=6)
    neon(original).save(target / "neons.webp", quality=70)
    for name, picture in layers(np.array(crop)).items():
        picture.resize((OUT, OUT), Image.LANCZOS).save(target / f"{name}.webp", quality=88, alpha_quality=95)


if __name__ == "__main__":
    main(*sys.argv[1:])
