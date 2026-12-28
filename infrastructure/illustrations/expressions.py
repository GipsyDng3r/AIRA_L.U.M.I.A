"""Fabrique les expressions d'ORIA à partir de l'illustration d'origine, sans la redessiner.

Chaque calque ne couvre que les yeux, la bouche ou les sourcils : cheveux, costume et décor restent ceux
de l'original. Usage : uv run --with opencv-python-headless --with pillow expressions.py original.jpg dossier/
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw

# Cadrage de la tête dans l'original (832 x 1248). `components/Oria.tsx` reprend ces valeurs.
HEAD = (312, 60, 592, 340)
SIZE, OUT, SS = 800, 560, 4
INK = (26, 14, 20, 255)

EYES = [
    [(190, 427), (199, 412), (212, 403), (232, 402), (252, 403), (267, 411), (278, 424), (287, 440), (283, 466),
     (256, 474), (232, 473), (213, 461), (199, 446)],
    [(366, 431), (375, 411), (387, 397), (402, 387), (425, 382), (444, 385), (470, 397), (470, 409), (459, 428),
     (451, 440), (441, 454), (410, 458), (385, 455), (371, 441)],
]  # fmt: skip
MOUTH = [(286, 540), (300, 531), (385, 526), (395, 534), (393, 550), (378, 574), (345, 587), (315, 576), (295, 556)]
BROW_L = [(221, 371), (240, 372), (264, 381), (275, 391), (268, 395), (240, 389), (221, 383)]
BROW_R = [(358, 384), (372, 369), (392, 358), (412, 353), (419, 357), (414, 363), (390, 374), (366, 393), (357, 395)]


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
    skin = ((r > 235) & (g > 195) & (g < 232) & (r - b > 25) & (r - b < 75)).astype(np.uint8)
    skin = cv2.erode(skin, np.ones((5, 5), np.uint8)) * (cv2.dilate(mask, np.ones((9, 9), np.uint8)) == 0)
    total, weight = np.zeros((SIZE, SIZE, 3), np.float32), np.zeros((SIZE, SIZE, 1), np.float32)
    for sigma, share in ((10, 1), (25, 1e-2), (60, 1e-4)):
        total += share * cv2.GaussianBlur(head.astype(np.float32) * skin[..., None], (0, 0), sigma)
        weight += share * cv2.GaussianBlur(skin.astype(np.float32), (0, 0), sigma)[..., None]
    return np.clip(total / np.maximum(weight, 1e-9), 0, 255)


class Layer:
    def __init__(self, head, *masks):
        self.base = np.zeros((SIZE, SIZE, 4), np.uint8)
        self.ink = Image.new("RGBA", (SIZE * SS, SIZE * SS))
        self.draw = ImageDraw.Draw(self.ink)
        if masks:
            mask = np.maximum.reduce(masks)
            self.base[..., :3] = skin_under(head, mask)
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

    def paste(self, picture, box):
        self.ink.alpha_composite(picture.resize((box[2] * SS, box[3] * SS), Image.LANCZOS), (box[0] * SS, box[1] * SS))
        return self

    def image(self):
        out = Image.fromarray(self.base, "RGBA")
        out.alpha_composite(self.ink.resize((SIZE, SIZE), Image.LANCZOS))
        return out


def layers(head):
    eyes = [polygon(p, 5) for p in EYES]
    mouth, brows = polygon(MOUTH, 9), [polygon(BROW_L, 3), polygon(BROW_R, 3)]
    made = {}
    # Clignement : paupières baissées.
    made["yeux-clos"] = (
        Layer(head, *eyes)
        .stroke([(191, 436), (236, 459), (284, 450)], 6).stroke([(198, 443), (194, 449), (188, 452)], 4)
        .stroke([(210, 451), (207, 457), (202, 461)], 3.2)
        .stroke([(368, 440), (416, 445), (467, 413)], 6).stroke([(458, 421), (464, 424), (470, 424)], 4)
        .stroke([(446, 431), (451, 436), (457, 438)], 3.2)
    )  # fmt: skip
    # Yeux rieurs : arcs vers le haut, comme dans les mangas.
    made["yeux-rieurs"] = (
        Layer(head, *eyes)
        .stroke([(194, 452), (238, 425), (284, 448)], 7).stroke([(203, 443), (196, 441), (190, 442)], 4)
        .stroke([(369, 441), (415, 409), (465, 425)], 7).stroke([(455, 418), (463, 414), (470, 414)], 4)
    )  # fmt: skip
    half = Image.fromarray(np.dstack([head, cv2.GaussianBlur(polygon(MOUTH), (0, 0), 1)])).crop((284, 524, 398, 590))
    made["bouche-mi"] = Layer(head, mouth).paste(half, (294, 536, 94, 32))
    made["bouche-fermee"] = (
        Layer(head, mouth).stroke([(303, 548), (344, 562), (386, 541)], 4)
        .stroke([(332, 572), (343, 574), (354, 571)], 2.5, color=(214, 150, 140, 200))
    )  # fmt: skip
    made["bouche-pense"] = Layer(head, mouth).stroke([(324, 557), (342, 548), (362, 554)], 4)
    top, bottom = curve([(300, 545), (342, 549), (386, 532)]), curve([(306, 565), (346, 572), (384, 554)])
    grid = [*zip(*top, strict=True), *reversed([*zip(*bottom, strict=True)])]
    made["bouche-grimace"] = (
        Layer(head, mouth).shape(grid, (255, 250, 250, 255))
        .stroke([(299, 545), (342, 549), (387, 532)], 4).stroke([(306, 566), (346, 573), (384, 555)], 3.5)
        .stroke([(300, 545), (300, 556), (307, 566)], 3.5).stroke([(386, 532), (389, 544), (384, 555)], 3.5)
        .stroke([(306, 557), (344, 561), (386, 544)], 1.8, color=(120, 90, 100, 255))
    )  # fmt: skip
    made["sourcils-hauts"] = (
        Layer(head, *brows).stroke([(222, 377), (244, 368), (266, 376)], 6, (0.8, 0.3))
        .stroke([(364, 377), (388, 362), (416, 359)], 6, (0.3, 0.8))
    )  # fmt: skip
    made["sourcils-tristes"] = (
        Layer(head, *brows).stroke([(222, 391), (245, 383), (262, 370)], 6, (0.8, 0.4))
        .stroke([(366, 364), (390, 372), (424, 377)], 6, (0.4, 0.6))
        .shape([(449, 462), (443, 477), (444, 484), (449, 487), (454, 484), (455, 477)], (170, 214, 250, 235))
        .stroke([(449, 461), (441, 478), (449, 488)], 2, color=(70, 90, 140, 255))
        .stroke([(449, 461), (457, 478), (449, 488)], 2, color=(70, 90, 140, 255))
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
    light = cv2.GaussianBlur(px * glow[..., None], (0, 0), 7) * 1.5
    return Image.fromarray(np.clip(light, 0, 255).astype(np.uint8)).resize((416, 624), Image.LANCZOS)


def main(source, target):
    original = Image.open(source).convert("RGB")
    crop = original.crop(HEAD).resize((SIZE, SIZE), Image.LANCZOS)
    target = Path(target)
    target.mkdir(parents=True, exist_ok=True)
    crop.resize((OUT, OUT), Image.LANCZOS).save(target / "tete.webp", quality=88)
    neon(original).save(target / "neons.webp", quality=70)
    for name, picture in layers(np.array(crop)).items():
        picture.resize((OUT, OUT), Image.LANCZOS).save(target / f"{name}.webp", quality=88, alpha_quality=95)


if __name__ == "__main__":
    main(*sys.argv[1:])
