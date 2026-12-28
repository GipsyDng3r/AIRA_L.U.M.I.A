"""Détoure Aira pour le compagnon Windows : corps, ailes et bras sur fond transparent, prêts à être animés.

Les dessins de tenues/ reprennent l'illustration d'origine (apps/web/src/assets/aira/heroine.webp), au même cadrage, sans décor ni
anneaux, sur un fond uni. Chaque tenue existe bras levé, et bras au repos : la différence des deux donne les bras.
Usage : uv run --with opencv-python-headless --with pillow detourage.py tenues ../../apps/desktop/src/assets
"""

import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

SIZE = (1024, 1536)
# Limite entre l'épaule et le buste, le long de la bretelle ou de la torsade du pull.
SHOULDER = {
    "robe": [(566, 351), (603, 405), (1024, 405), (1024, 322), (578, 322)],
    "pluie": [(588, 346), (612, 385), (640, 440), (1024, 440), (1024, 338), (588, 338)],
}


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


def arms(raised, rest, shoulder):
    """Masques du bras levé et du bras au repos."""
    on = lambda p: p[..., :3] + (1 - p[..., 3:]) * np.array([0, 255, 0])  # noqa: E731
    changed = (np.abs(on(raised) - on(rest)).max(-1) > 24).astype(np.uint8)
    changed[:, :575] = 0
    changed = cv2.morphologyEx(changed, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    top = cv2.fillPoly(np.zeros(SIZE[::-1], np.uint8), [np.array(shoulder)], 1)
    masks = []
    for picture, other in ((raised, rest), (rest, raised)):
        solid = (picture[..., 3] > 0.02).astype(np.uint8)
        # Ce qui a changé et n'est pas du vide : ce bras, ou ce que l'autre cachait.
        mine = changed & solid
        if picture is raised:
            mine[shoulder[2][1] :] = 0
        else:
            mine[: shoulder[4][1]] = 0
        mine = cv2.morphologyEx(mine | (top & solid), cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
        _, parts, stats, _ = cv2.connectedComponentsWithStats(mine)
        # Au repos, la poitrine sépare l'épaule du reste du bras.
        mine = np.isin(parts, 1 + np.flatnonzero(stats[1:, cv2.CC_STAT_AREA] > 700)).astype(np.uint8)
        masks.append(cv2.dilate(mine, np.ones((3, 3), np.uint8)) & solid)
    return masks


def limb(picture, mask, body, hidden):
    """Le bras seul, prolongé sous le buste : en bougeant, il ne découvre pas de vide."""
    core = cv2.erode(mask, np.ones((9, 9), np.uint8))
    _, labels = cv2.distanceTransformWithLabels(1 - core, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    colors = np.zeros((labels.max() + 1, 3), np.float32)
    colors[labels[core > 0]] = picture[core > 0][:, :3]
    under = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (29, 29))) & (1 - mask) & (body[..., 3] > 0.98)
    under[hidden:] = 0
    edge = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 0.7)[..., None]
    out = picture * np.where(cv2.dilate(under.astype(np.uint8), np.ones((3, 3), np.uint8))[..., None] > 0, mask[..., None], edge)
    fill = cv2.GaussianBlur(colors[labels], (0, 0), 3)
    return np.where(under[..., None] > 0, np.dstack([fill, np.ones(mask.shape, np.float32)]), out)


if __name__ == "__main__":
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.mkdir(parents=True, exist_ok=True)
    save(target / "ailes.webp", key(source / "ailes.webp", "magenta"))
    # Bras nus, la robe et la tenue de plage partagent les mêmes.
    for outfit, hidden, twins in (("robe", 545, ["robe", "soleil"]), ("pluie", 1536, ["pluie"])):
        raised, rest = key(source / f"{outfit}.webp", "vert"), key(source / f"{outfit}-repos.webp", "vert")
        up, down = arms(raised, rest, SHOULDER[outfit])
        without = 1 - cv2.GaussianBlur(up.astype(np.float32), (0, 0), 0.7)[..., None]
        save(target / f"{outfit}-leve.webp", limb(raised, up, raised * (1 - up[..., None]), 1536))
        save(target / f"{outfit}-repos.webp", limb(rest, down, raised * (1 - up[..., None]), hidden))
        for name in twins:
            save(target / f"{name}.webp", key(source / f"{name}.webp", "vert") * without)
