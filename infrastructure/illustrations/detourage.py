"""Détoure Aira pour le compagnon Windows : fond transparent, anneaux et lueurs conservés.

Produit trois calques, du fond vers l'avant : le bout d'anneau caché par le bras (anneau.webp), ce bras seul (bras.webp), que
l'application articule, et le reste du corps (oria.webp).

Le modèle isnet-anime.onnx vient de https://github.com/danielgatis/rembg/releases/tag/v0.0.0
Usage : uv run --with opencv-python-headless --with onnxruntime --with pillow detourage.py isnet-anime.onnx \
            apps/web/src/assets/oria/heroine.webp apps/desktop/src/assets/grise
Pareil pour tenues/soleil.webp et tenues/pluie.webp, vers les dossiers du même nom.
"""

import sys
from pathlib import Path

import cv2
import numpy as np
import onnxruntime
from PIL import Image

# Axe des portions d'anneaux que le modèle voit mal, dans l'original (832 x 1248).
RINGS = [
    [(630, 520), (690, 445), (742, 370), (772, 305), (780, 262), (768, 228), (738, 212), (700, 215), (655, 230)],
    [(630, 545), (690, 610), (740, 690), (775, 760), (785, 810), (765, 850), (715, 862)],
    [(345, 290), (285, 245), (225, 210), (160, 192), (105, 200), (82, 240), (92, 310), (135, 400), (200, 490)],
    [(245, 490), (180, 550), (110, 640), (68, 720), (62, 775), (85, 805), (135, 812)],
]  # fmt: skip
# Sans manteau derrière lui, ce bout d'anneau se découpe aussi sur le ciel.
FRONT = [(135, 812), (190, 800), (250, 778), (320, 746)]
FINGERS = [(655, 120), (680, 88), (722, 88), (724, 112), (690, 140)]

# Bras levé, sa racine cachée sous l'épaule, et la tresse qui passe devant.
ARM = [(533, 270), (560, 258), (582, 236), (596, 212), (604, 184), (616, 158), (620, 90), (725, 82), (725, 120),
       (672, 172), (671, 188), (659, 207), (655, 219), (647, 232), (633, 256), (608, 299), (574, 322), (537, 346)]
ROOT = [(533, 282), (514, 288), (502, 300), (500, 314), (512, 325), (526, 334), (537, 338)]
# Le même contour pour les autres tenues, dont la pose et le visage sont ceux de l'original.
ARMS = {
    "heroine": ARM,
    "pluie": [(533, 274), (546, 263), (572, 256), (575, 234), (588, 208), (597, 186), (606, 178), (612, 156), (620, 88), (725, 82),
              (725, 120), (672, 166), (668, 191), (658, 210), (655, 228), (650, 250), (642, 276), (629, 301), (611, 314),
              (591, 324), (573, 335), (539, 354)],
    "soleil": [(533, 275), (548, 265), (571, 254), (582, 226), (592, 218), (599, 214), (605, 204), (621, 168), (626, 143),
               (632, 94), (640, 82), (725, 82), (725, 120), (662, 170), (642, 215), (634, 238), (638, 252), (634, 288),
               (616, 303), (575, 333), (537, 354)],
}  # fmt: skip
BRAID = [(495, 255), (510, 262), (522, 272), (533, 283), (546, 294), (558, 304), (567, 315), (572, 324), (588, 334),
         (604, 356), (597, 372), (586, 390), (580, 370), (568, 366), (568, 338), (556, 328), (545, 318), (533, 306),
         (515, 296), (498, 284)]  # fmt: skip


def polygon(shape, points):
    big = np.zeros((shape[0] * 4, shape[1] * 4), np.uint8)
    cv2.fillPoly(big, [np.array(points) * 4], 255)
    return cv2.resize(big, (shape[1], shape[0]), interpolation=cv2.INTER_AREA).astype(np.float32) / 255


def split(picture, outline):
    """Sépare le bras du corps, et reconstitue ce que chacun cachait : la manche sous la tresse, l'anneau derrière."""
    shape = picture.shape[:2]
    arm, braid = polygon(shape, outline), polygon(shape, BRAID)
    root = polygon(shape, ROOT)
    under = ((braid > 0) & (np.maximum(arm, root) > 0)).astype(np.uint8)
    sleeve = cv2.inpaint(picture[..., :3].copy(), cv2.dilate((braid > 0).astype(np.uint8), np.ones((9, 9), np.uint8)), 4, cv2.INPAINT_TELEA)
    whole = np.maximum(arm * (1 - braid), np.maximum(root, arm * under))
    limb = np.dstack([sleeve, np.where(under > 0, 255, picture[..., 3]) * whole]).astype(np.uint8)
    body = picture.astype(np.float32)
    body[..., 3] *= 1 - arm * (1 - braid)
    # Le bout d'anneau bleu caché par le bras est la copie en miroir du violet, teinte échangée.
    ring = cv2.GaussianBlur(polygon(shape, [(240, 185), (262, 178), (375, 278), (345, 325), (235, 240)]), (0, 0), 1)
    a, b, c, d = (np.array(p, float) for p in ((243, 217), (350, 293), (647, 233), (540, 290)))
    u, v = b - a, d - c
    k = np.linalg.norm(v) / np.linalg.norm(u)
    u, v = u / np.linalg.norm(u), v / np.linalg.norm(v)
    basis = lambda e, s: np.array([[e[0], -e[1] * s], [e[1], e[0] * s]])  # noqa: E731
    m = basis(v, -1) @ np.linalg.inv(basis(u, 1)) * k
    source = picture.astype(np.float32) * np.dstack([np.ones((*shape, 3)), ring])
    source[..., :3] *= source[..., 3:] / 255
    source = np.dstack([source[..., 1] * 0.7, source[..., 0] * 0.85, source[..., 2], source[..., 3]])
    back = cv2.warpAffine(source.astype(np.float32), np.column_stack([m, c - m @ a]), shape[::-1], flags=cv2.INTER_CUBIC)
    return {"anneau": np.clip(back, 0, 255).astype(np.uint8), "bras": limb, "oria": body.astype(np.uint8)}


def smoothstep(x, low, high):
    t = np.clip((x - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def segment(model, rgb):
    h, w = rgb.shape[:2]
    k = 1024 / max(h, w)
    sh, sw = round(h * k), round(w * k)
    top, left = (1024 - sh) // 2, (1024 - sw) // 2
    x = np.zeros((1024, 1024, 3), np.float32)
    x[top : top + sh, left : left + sw] = cv2.resize(rgb, (sw, sh), interpolation=cv2.INTER_AREA) / 255
    session = onnxruntime.InferenceSession(model)
    out = session.run(None, {session.get_inputs()[0].name: x.transpose(2, 0, 1)[None]})[0].squeeze()
    return cv2.resize(out[top : top + sh, left : left + sw], (w, h), interpolation=cv2.INTER_CUBIC).clip(0, 1)


def cut_out(model, rgb, rings=RINGS):
    light = rgb.max(-1).astype(np.float32) / 255
    seen = segment(model, rgb)
    alpha = smoothstep(seen, 0.35, 0.8)
    band = np.zeros(light.shape, np.uint8)
    for line in rings:
        cv2.polylines(band, [np.array(line)], False, 255, 46, cv2.LINE_AA)
    near = cv2.GaussianBlur(band, (0, 0), 4).astype(np.float32) / 255
    # Dans l'anneau, le métal est opaque et le ciel, plus sombre, s'efface.
    solid = cv2.morphologyEx((light > 0.36).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    solid = cv2.GaussianBlur(solid.astype(np.float32), (0, 0), 0.8)
    alpha = np.maximum(alpha * (1 - near), np.maximum(near * solid, alpha * near * smoothstep(light, 0.1, 0.3)))
    alpha = np.maximum(alpha, smoothstep(cv2.erode(seen, np.ones((5, 5), np.uint8)), 0.96, 0.99))  # le corps reste opaque
    fingers = cv2.fillPoly(np.zeros(light.shape, np.uint8), [np.array(FINGERS)], 1)
    grey = rgb.astype(np.float32).max(-1) - rgb.astype(np.float32).min(-1)
    glove = cv2.morphologyEx(((light > 0.17) & (grey < 34)).astype(np.uint8) * fingers, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    alpha = np.maximum(alpha, cv2.GaussianBlur(glove.astype(np.float32), (0, 0), 0.7))
    # Lueur des anneaux : une lumière se pose sur le bureau avec sa seule intensité.
    halo = cv2.GaussianBlur(cv2.dilate(band, np.ones((25, 25), np.uint8)), (0, 0), 10).astype(np.float32) / 255
    glow = halo * smoothstep(light, 0.3, 0.75) * 0.8
    color = np.where((glow > alpha)[..., None], rgb / np.maximum(light, 0.2)[..., None], rgb)
    alpha = np.maximum(alpha, glow)
    # Les étoiles isolées du décor disparaissent.
    _, parts, stats, _ = cv2.connectedComponentsWithStats((alpha > 0.04).astype(np.uint8))
    alpha *= parts == 1 + stats[1:, cv2.CC_STAT_AREA].argmax()
    return np.dstack([np.clip(color, 0, 255), alpha * 255]).astype(np.uint8)


if __name__ == "__main__":
    model, source, target = sys.argv[1:]
    Path(target).mkdir(parents=True, exist_ok=True)
    outfit = Path(source).stem
    picture = cut_out(model, np.array(Image.open(source).convert("RGB")), RINGS if outfit == "heroine" else [*RINGS, FRONT])
    for name, layer in split(picture, ARMS[outfit]).items():
        Image.fromarray(layer).save(f"{target}/{name}.webp", quality=92, alpha_quality=100)
