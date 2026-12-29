"""Détoure les dessins d'Aira pour le compagnon Windows : `decoupe.py` s'en sert pour le corps, ce script seul fabrique les ailes.

tenues/origine.webp est l'illustration choisie, réduite et entourée de vert pour laisser la place aux ailes et aux bottes. Les
autres dessins la reprennent au même cadrage, sans décor ni anneaux, sur un fond uni, en 3328 x 4992. Chaque tenue existe bras croisés et en coucou.
Usage : uv run --with opencv-python-headless --with pillow detourage.py tenues ../../apps/desktop/src/assets
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

# Les points sont donnés dans un repère de 1024 x 1536, les images produites comptent SCALE pixels par unité.
SCALE = 2
SIZE = (1024 * SCALE, 1536 * SCALE)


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
    small = np.flatnonzero(stats[:, cv2.CC_STAT_AREA] < 2000 * SCALE**2)
    picture[np.isin(parts, small[small > 0])] = 0
    return picture


# Crête des grandes ailes, de la pointe au dos : la petite paire du dessin, au-dessus, est retirée. Puis on les remonte dans le dos.
CRESTS = [
    [(200, 374), (300, 374), (315, 368), (324, 365), (333, 368), (340, 375), (343, 388), (344, 400), (350, 418), (358, 434), (370, 446),
     (383, 456), (393, 462), (405, 463), (420, 460), (437, 454), (452, 449), (463, 444), (475, 441), (487, 441), (495, 444), (530, 444)],
    [(850, 380), (785, 380), (775, 377), (760, 371), (750, 370), (738, 375), (732, 385), (731, 400), (729, 415), (726, 430), (717, 447),
     (706, 459), (697, 465), (680, 469), (655, 468), (635, 462), (620, 454), (605, 447), (593, 443), (580, 444), (572, 447), (530, 447)],
]  # fmt: skip
WINGS_UP = 42


def one_pair(wings):
    """Ne garde que la grande paire d'ailes, un peu plus haut dans le dos."""
    fine = 2 * SCALE
    above = np.zeros((1536 * fine, 1024 * fine), np.uint8)
    for crest in CRESTS:
        edge = 0 if crest[0][0] < 500 else 1024
        outline = [(edge, 0), (edge, crest[0][1]), *crest, (crest[-1][0], 0)]
        cv2.fillPoly(above, [np.array(outline, np.int32) * fine], 255)
    keep = 1 - cv2.resize(above, SIZE, interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    kept = wings * keep[..., None]
    return np.roll(kept, -WINGS_UP * SCALE, 0)


def save(path, picture):
    alpha = picture[..., 3:]
    Image.fromarray(np.dstack([np.clip(picture[..., :3] / np.maximum(alpha, 1e-3), 0, 255), alpha * 255]).round().astype(np.uint8)).save(
        path, quality=92, alpha_quality=100, method=6
    )


if __name__ == "__main__":
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.mkdir(parents=True, exist_ok=True)
    save(target / "ailes.webp", one_pair(key(source / "ailes.webp", "magenta")))
