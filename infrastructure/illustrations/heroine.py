"""Compose l'image d'Aira du site et de l'application Android avec les dessins ultra HD du compagnon : ciel, ailes, robe et anneaux.

Le cadrage est celui des tenues : les expressions du visage tombent à la même place. Le ciel est celui de l'image précédente,
prolongé sous Aira. Lancer ensuite `node scripts/expressions.mjs` dans apps/desktop pour les yeux et les bouches.
Usage : uv run --with opencv-python-headless --with pillow heroine.py tenues ../../apps/web/src/assets/aira
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from decoupe import FACE, FACE_SIZE
from detourage import SCALE as S
from detourage import SIZE, key, one_pair
from expressions import SIZE as HEAD_SIZE
from expressions import layers
from PIL import Image

W, H = SIZE
# Les anneaux, comme dans apps/desktop/src/avatar/stage.ts : centre, demi-axes, inclinaison, couleurs.
RINGS = [
    ((512, 650), (497, 112), 0.75, (0.3, 0.62, 1), (0.72, 0.32, 1)),
    ((517, 608), (428, 99), -0.53, (0.36, 0.7, 1), (0.95, 0.42, 0.92)),
]


def sky(path):
    """Le fond étoilé, sans personne : dégradé estimé autour d'Aira, puis quelques poussières de lumière."""
    small = cv2.resize(np.array(Image.open(path).convert("RGB")).astype(np.float32) / 255, (256, 384), interpolation=cv2.INTER_AREA)
    # Aira et ses ailes tiennent dans cet ovale ; hors de lui, tout est ciel.
    ys, xs = np.mgrid[0:384, 0:256]
    known = ((((xs - 128) / 122) ** 2 + ((ys - 190) / 188) ** 2) > 1).astype(np.float32)
    # Les plumes qui dépassent sont claires et grises ; le ciel est sombre, ou brun.
    feather = cv2.dilate(((small.max(-1) > 0.27) & (small[..., 0] - small[..., 2] < 0.1)).astype(np.uint8), np.ones((9, 9), np.uint8))
    known *= feather == 0
    total, weight = np.zeros_like(small), np.zeros((384, 256, 1), np.float32)
    for sigma, share in ((10, 1), (25, 1e-3), (60, 1e-6)):
        total += share * cv2.GaussianBlur(small * known[..., None], (0, 0), sigma)
        weight += share * cv2.GaussianBlur(known, (0, 0), sigma)[..., None]
    out = cv2.resize(cv2.GaussianBlur(total / np.maximum(weight, 1e-9), (0, 0), 8), SIZE, interpolation=cv2.INTER_CUBIC)
    rng = np.random.default_rng(7)
    dust = np.zeros((H, W), np.float32)
    for size, count in ((0.45, 1600), (0.8, 380), (1.4, 45), (6, 9)):
        layer = np.zeros((H, W), np.float32)
        layer[rng.integers(0, H, count), rng.integers(0, W, count)] = rng.uniform(0.25, 1, count)
        spot = cv2.GaussianBlur(layer, (0, 0), size * S)
        dust += spot * (0.55 if size < 5 else 0.2) * 2 * np.pi * (size * S) ** 2
    out += np.clip(dust, 0, 1)[..., None] * np.array([1, 0.82, 0.66], np.float32) * 0.6
    return np.clip(out + rng.normal(0, 0.004, (H, W, 1)), 0, 1).astype(np.float32)


def rings(front):
    """Une moitié des anneaux, en lumière : couleur et opacité."""
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32) / S
    light = np.zeros((H, W, 4), np.float32)
    for (cx, cy), (rx, ry), a, start, end in RINGS:
        x, y = xs - cx, ys - cy
        u, v = x * np.cos(a) + y * np.sin(a), y * np.cos(a) - x * np.sin(a)
        f = np.hypot(u / rx, v / ry)
        d = np.abs(f * (f - 1) / np.maximum(np.hypot(u / rx**2, v / ry**2), 1e-6))
        near = np.clip(v / ry, -1, 1)
        core = 1 - np.clip((d - (2.2 + near * 0.8)) / 2.5, 0, 1)
        glow = np.exp(-d / 11) * 0.5 + np.exp(-d / 32) * 0.13
        power = np.clip(core + glow, 0, 1) * (0.78 + 0.22 * near) * ((v > 0) == front)
        t = np.clip(x / rx * 0.65 + 0.5, 0, 1)[..., None]
        color = np.array(start, np.float32) * (1 - t) + np.array(end, np.float32) * t
        color = color + (1 - color) * (core * 0.7)[..., None]
        one = np.dstack([color * power[..., None], power])
        light = one + light * (1 - one[..., 3:])
    return light


def over(picture, layer):
    return layer[..., :3] + picture * (1 - layer[..., 3:])


def picture_of(array, size):
    return Image.fromarray((np.clip(array, 0, 1) * 255).round().astype(np.uint8)).resize(size, Image.LANCZOS)


if __name__ == "__main__":
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    unit = np.array([255, 255, 255, 1], np.float32)
    wings, dress = one_pair(key(source / "ailes.webp", "magenta")) / unit, key(source / "robe.webp", "vert") / unit
    front = rings(True)
    figure = over(sky(source / "ciel.webp"), rings(False))
    for layer in (wings, dress, front):
        figure = over(figure, layer)
    picture_of(figure, (1024, 1536)).save(target / "heroine.webp", quality=90, method=6)
    x, y, side = (round(v * S) for v in FACE)
    head = figure[y : y + side, x : x + side]
    picture_of(head, (FACE_SIZE, FACE_SIZE)).save(target / "tete.webp", quality=90, method=6)
    halo = front[..., :3] * (1 - 0.35 * front[..., 3:])
    picture_of(cv2.GaussianBlur(halo, (0, 0), 3 * S), (416, 624)).save(target / "neons.webp", quality=70)
    made = layers(np.array(picture_of(head, (HEAD_SIZE, HEAD_SIZE))))
    for name in ("sourcils-hauts", "sourcils-tristes"):
        made[name].resize((FACE_SIZE, FACE_SIZE), Image.LANCZOS).save(target / f"{name}.webp", quality=90)
