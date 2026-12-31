"""Détache un personnage de son fond uni : detourage.py image.png resultat.png

Lancé par le Python de ComfyUI, qui fournit numpy, scipy et Pillow. Sort en erreur si le fond n'est pas uni ou si le
personnage est coupé par le bord : le volume serait raté.
"""

import sys

import numpy as np
from PIL import Image, ImageOps
from scipy import ndimage

SIDE = 768
FILL = 0.85


def main(source, target):
    Image.MAX_IMAGE_PIXELS = 50_000_000
    picture = ImageOps.exif_transpose(Image.open(source)).convert("RGBA")
    picture.thumbnail((1536, 1536), Image.LANCZOS)
    paper = Image.new("RGBA", picture.size, "white")
    image = np.asarray(Image.alpha_composite(paper, picture).convert("RGB")).astype(float)
    rim = np.concatenate([image[:8].reshape(-1, 3), image[:, :8].reshape(-1, 3), image[:, -8:].reshape(-1, 3)])
    ground = np.median(rim, axis=0)
    if (np.abs(rim - ground).max(-1) < 30).mean() < 0.9:
        raise SystemExit("Le fond n'est pas uni.")
    zones, _ = ndimage.label(np.abs(image - ground).max(-1) < 22)
    edge = np.unique(np.concatenate([zones[0], zones[-1], zones[:, 0], zones[:, -1]]))
    shape = ndimage.binary_opening(ndimage.binary_fill_holes(~np.isin(zones, edge[edge > 0])), iterations=2)
    parts, count = ndimage.label(shape)
    if not count:
        raise SystemExit("Aucun personnage.")
    shape = parts == 1 + np.argmax(ndimage.sum(shape, parts, range(1, count + 1)))
    if not 0.03 < shape.mean() < 0.8:
        raise SystemExit("Personnage trop petit ou trop grand.")
    if shape[0].any() or shape[:, 0].any() or shape[:, -1].any():
        raise SystemExit("Personnage coupé par le bord.")
    alpha = np.clip(ndimage.gaussian_filter(shape.astype(float), 0.8), 0, 1) * 255
    rows, columns = np.where(shape)
    cut = np.dstack([image, alpha]).round().astype(np.uint8)[rows.min() : rows.max() + 1, columns.min() : columns.max() + 1]
    figure = Image.fromarray(cut)
    scale = FILL * SIDE / max(figure.size)
    figure = figure.resize((max(1, round(figure.width * scale)), max(1, round(figure.height * scale))), Image.LANCZOS)
    page = Image.new("RGBA", (SIDE, SIDE), (255, 255, 255, 0))
    page.paste(figure, ((SIDE - figure.width) // 2, (SIDE - figure.height) // 2))
    page.save(target)


if __name__ == "__main__":
    main(*sys.argv[1:3])
