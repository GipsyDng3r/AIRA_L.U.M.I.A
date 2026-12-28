"""Détoure Aira pour le compagnon Windows : corps et ailes sur fond transparent, prêts à être animés.

tenues/origine.webp est l'illustration choisie, réduite et entourée de vert pour laisser la place aux ailes et aux bottes. Les
autres dessins la reprennent au même cadrage, sans décor ni anneaux, sur un fond uni. Chaque tenue existe bras croisés et en coucou.
Usage : uv run --with opencv-python-headless --with pillow detourage.py tenues ../../apps/desktop/src/assets
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

SIZE = (1024, 1536)


def key(path, backdrop):
    """Couleurs et transparence sans le fond, vert ou magenta : ce qui en reste dans les bords est retiré."""
    c = np.array(Image.open(path).convert("RGB")).astype(np.float32)
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    excess = g - np.maximum(r, b) if backdrop == "vert" else np.minimum(r, b) - g
    alpha = np.clip((1 - np.clip(excess, 0, 255) / 255 - 0.08) / 0.84, 0, 1)
    ground = np.array([0, 255, 0] if backdrop == "vert" else [255, 0, 255], np.float32)
    color = np.clip((c - (1 - alpha[..., None]) * ground) / np.maximum(alpha[..., None], 0.02), 0, 255)
    if backdrop == "vert":
        color[..., 1] = np.minimum(color[..., 1], np.maximum(color[..., 0], color[..., 2]))
        # Les cheveux fins et les bords, à moitié transparents, gardent plus de reflets.
        fringe = np.clip((0.97 - cv2.erode(alpha, np.ones((3, 3), np.uint8))) * 4, 0, 1)
        color[..., 1] -= fringe * np.maximum(color[..., 1] - (0.55 * color[..., 0] + 0.45 * color[..., 2]), 0)
    else:
        spill = np.maximum(np.minimum(color[..., 0], color[..., 2]) - color[..., 1], 0)
        color[..., 0] -= spill
        color[..., 2] -= spill
    picture = cv2.resize(np.dstack([color * alpha[..., None], alpha]), SIZE, interpolation=cv2.INTER_AREA)
    # Les poussières du fond disparaissent.
    _, parts, stats, _ = cv2.connectedComponentsWithStats((picture[..., 3] > 0.05).astype(np.uint8))
    small = np.flatnonzero(stats[:, cv2.CC_STAT_AREA] < 2000)
    picture[np.isin(parts, small[small > 0])] = 0
    return picture


def save(path, picture):
    alpha = picture[..., 3:]
    Image.fromarray(np.dstack([np.clip(picture[..., :3] / np.maximum(alpha, 1e-3), 0, 255), alpha * 255]).round().astype(np.uint8)).save(
        path, quality=92, alpha_quality=100, method=6
    )


def bluer(picture):
    """Ravive le bleu de la dentelle, plus terne sans les éclairs du dessin d'origine."""
    alpha = np.maximum(picture[..., 3:], 1e-3)
    color = picture[..., :3] / alpha
    blue = np.clip((color[..., 2] - np.maximum(color[..., 0], color[..., 1]) * 1.25 - 18) / 50, 0, 1)[..., None]
    blue[: round(SIZE[1] * 0.42)] = 0
    color = color * (1 - blue) + np.clip(color * np.array([1.05, 1.45, 1.6]), 0, 255) * blue
    return np.dstack([color * alpha, picture[..., 3]]).astype(np.float32)


if __name__ == "__main__":
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.mkdir(parents=True, exist_ok=True)
    save(target / "ailes.webp", key(source / "ailes.webp", "magenta"))
    for outfit in ("robe", "soleil", "pluie"):
        for pose in ("", "-coucou"):
            picture = key(source / f"{outfit}{pose}.webp", "vert")
            save(target / f"{outfit}{pose}.webp", bluer(picture) if outfit == "robe" else picture)
