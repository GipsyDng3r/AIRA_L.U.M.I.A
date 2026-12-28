"""Détoure ORIA pour le compagnon Windows : fond transparent, anneaux et lueurs conservés.

Le modèle isnet-anime.onnx vient de https://github.com/danielgatis/rembg/releases/tag/v0.0.0
Usage : uv run --with opencv-python-headless --with onnxruntime --with pillow detourage.py isnet-anime.onnx \
            apps/web/src/assets/oria/heroine.webp apps/desktop/src/assets/oria.webp
"""

import sys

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
FINGERS = [(655, 120), (680, 88), (722, 88), (724, 112), (690, 140)]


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


def cut_out(model, rgb):
    light = rgb.max(-1).astype(np.float32) / 255
    seen = segment(model, rgb)
    alpha = smoothstep(seen, 0.35, 0.8)
    band = np.zeros(light.shape, np.uint8)
    for line in RINGS:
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
    Image.fromarray(cut_out(model, np.array(Image.open(source).convert("RGB")))).save(target, quality=92, alpha_quality=100)
