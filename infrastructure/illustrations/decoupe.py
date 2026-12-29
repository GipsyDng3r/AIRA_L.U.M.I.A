"""Découpe Aira en parties articulées pour le compagnon Windows : corps, bras, avant-bras, jambes et bras croisés.

Rien n'est redessiné : chaque partie vient des dessins de tenues/ (bras croisés et en coucou, au même cadrage). Ce qu'une partie
cachait est repris dans l'autre dessin, ou prolongé à partir de ses bords. Le compagnon plie ensuite ces parties aux articulations
(apps/desktop/src/avatar/stage.ts), dont les points sont donnés dans le même repère de 1024 x 1536.
Usage : uv run --with opencv-python-headless --with pillow decoupe.py tenues ../../apps/desktop/src/assets
"""

import json
import sys
from pathlib import Path

import cv2
import numpy as np
from detourage import SIZE, bluer, key, save

W, H = SIZE
SS = 4

# Limite du corps à chaque épaule, puis contour de la poitrine : au-delà, tout appartient au bras.
SHOULDER_L = {
    "robe": [(449, 380), (447, 452), (437, 469), (426, 481), (413, 499), (408, 516), (407, 534), (412, 552)],
    "soleil": [(449, 380), (447, 452), (437, 469), (426, 481), (413, 497), (408, 514), (407, 534), (412, 552)],
    "pluie": [(449, 380), (446, 440), (432, 473), (416, 493), (409, 512), (408, 534), (411, 552)],
}
SHOULDER_R = {
    "robe": [(619, 380), (614, 488), (621, 516), (619, 536), (620, 580), (650, 650)],
    "soleil": [(619, 380), (614, 488), (622, 516), (624, 536), (628, 580), (650, 650)],
    "pluie": [(619, 380), (621, 470), (613, 525), (610, 556), (612, 578), (620, 592), (614, 625), (640, 700), (760, 700)],
}
HAND = [(390, 662), (396, 655), (426, 643), (436, 646), (451, 668), (449, 676), (440, 678), (447, 702), (440, 708), (422, 712), (396, 700)]
# Le pli du coude : à gauche de Aira (à droite du dessin), l'avant-bras passe devant le bras.
FOLD_R = {
    "robe": [(691, 520), (683, 546), (667, 575), (661, 592), (660, 612), (654, 612)],
    "soleil": [(691, 520), (683, 546), (667, 575), (661, 592), (660, 612), (654, 612)],
    "pluie": [(681, 487), (666, 500), (664, 545), (649, 566), (643, 585), (643, 605), (632, 630)],
}
# Bord droit du bras, sous l'avant-bras.
UPPER_R = {
    "robe": [(684, 538), (692, 560), (699, 585), (700, 608), (696, 628), (684, 646)],
    "soleil": [(684, 538), (692, 560), (699, 585), (700, 608), (696, 628), (684, 646)],
    "pluie": [(681, 487), (700, 520), (718, 570), (716, 615), (690, 655)],
}
# Entre les deux jambes : le trait appartient à celle de devant.
BETWEEN = {
    "robe": [(490, 880), (486, 960), (477, 1040), (474, 1085), (478, 1110), (491, 1150), (499, 1200), (507, 1255), (509, 1290), (506, 1318),
             (508, 1345), (497, 1362), (494, 1410), (492, 1432), (478, 1466), (474, 1480), (470, 1536)],
    "soleil": [(475, 1000), (475, 1110), (487, 1140), (494, 1180), (501, 1220), (507, 1250), (515, 1290), (518, 1330), (517, 1375),
               (512, 1400), (511, 1418), (500, 1440), (494, 1462), (480, 1480), (474, 1500), (470, 1536)],
    "pluie": [(485, 900), (482, 960), (478, 1020), (473, 1070), (476, 1100), (489, 1140), (493, 1180), (501, 1230), (507, 1290), (512, 1340),
              (511, 1390), (507, 1425), (497, 1445), (479, 1475), (473, 1495), (470, 1536)],
}  # fmt: skip
# Contour extérieur des jambes, quand la traîne passe derrière.
LEGS_ROBE = [(393, 893), (400, 925), (407, 960), (424, 1010), (439, 1060), (443, 1100), (440, 1140), (442, 1180), (449, 1215), (456, 1250),
             (459, 1270), (455, 1290), (455, 1536), (580, 1536), (575, 1310), (565, 1300), (568, 1250), (575, 1200), (573, 1160), (561, 1125),
             (547, 1085), (547, 1060), (560, 1020), (578, 975), (590, 945), (597, 925), (600, 893)]  # fmt: skip
HEM = {"soleil": [(380, 1050), (398, 1062), (420, 1075), (440, 1079), (462, 1078), (480, 1085), (505, 1096), (520, 1097), (545, 1093), (570, 1086), (650, 1080)],
       "pluie": [(380, 921), (650, 921)]}  # fmt: skip


def area(points):
    m = np.zeros((H * SS // 2, W * SS // 2), np.uint8)
    cv2.fillPoly(m, [np.round(np.array(points, float) * SS / 2).astype(np.int32)], 255, cv2.LINE_AA)
    return cv2.resize(m, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)[..., None] / 255


def spread(picture, known, reach):
    """Prolonge un morceau au-delà de son bord, de proche en proche, sur une largeur donnée."""
    out, seen = picture.copy(), known.copy()
    for _ in range(reach):
        weight = cv2.blur(seen.astype(np.float32), (3, 3))
        colour = cv2.blur(out * seen[..., None], (3, 3)) / np.maximum(weight, 1e-6)[..., None]
        fresh = ~seen & (weight > 0)
        out[fresh] = colour[fresh]
        seen |= fresh
    return out, seen


def outline(picture, points, colour, width=2.0):
    """Redonne un trait au bord d'un morceau qui en était dépourvu."""
    m = np.zeros((H * SS, W * SS), np.uint8)
    cv2.polylines(m, [np.round(np.array(points, float) * SS).astype(np.int32)], False, 255, round(width * SS), cv2.LINE_AA)
    a = cv2.resize(m, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)[..., None] / 255
    solid = np.dstack([np.full((H, W, 3), colour, np.float32), np.ones((H, W), np.float32)])
    return picture * (1 - a) + solid * a


def solid_only(piece, mask, size=600):
    """Ne garde d'un morceau que ce qui touche au masque, trous bouchés, sans poussières."""
    m = cv2.morphologyEx((mask & (piece[..., 3] > 0.02)).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    edges, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    m = np.zeros((H, W), np.uint8)
    cv2.drawContours(m, [e for e in edges if cv2.contourArea(e) > size], -1, 1, -1)
    return piece * np.clip(cv2.GaussianBlur(m.astype(np.float32), (0, 0), 0.8) * 1.6 - 0.3, 0, 1)[..., None]


def parts(outfit, crossed, open_):
    moved = np.abs(crossed - open_).max(-1) > 0.07
    left = area([*SHOULDER_L[outfit], (395, 556), (395, 640), (392, 662), (392, 760), (200, 760), (200, 380)])
    hand = area(HAND)
    right = area([*SHOULDER_R[outfit], (900, 650), (900, 340), (672, 340), (640, 380)])
    # Aux épaules, le bras continue un peu sous le corps : aucun jour entre les deux.
    ys = np.arange(H)[:, None, None]
    left_arm = np.maximum(left, area([(440, 380), (456, 380), (454, 448), (440, 452)]))
    right_arm = np.maximum(right, area([(640, 380), (613, 380), (609, 470), (640, 470)]))
    # Le bras gauche du dessin, main comprise, coupé au pli du coude.
    low = np.arange(H)[:, None, None] > 632
    arm_l = open_ * np.maximum(left_arm * ~low, hand)
    lower = area([(290, 560), (290, 720), (392, 720), (398, 700), (398, 655), (394, 640), (394, 556)]) * low
    if outfit == "pluie":
        lower = area([(290, 560), (290, 700), (383, 706), (398, 697), (398, 655), (412, 654), (409, 630), (400, 560)]) * low
        lower = np.maximum(lower, area([(290, 600), (290, 640), (410, 640), (410, 600)]))
    else:
        # Le nœud de la robe se voit entre le poignet et la taille.
        lower *= area([(290, 600), (290, 720), (392, 720), (400, 662), (396, 657), (388, 640), (380, 622), (360, 600)])
    arm_l = np.maximum(arm_l, open_ * lower)
    elbow = [(300, 537), (330, 541), (344, 545), (366, 559), (420, 575), (420, 760), (280, 760), (280, 560)]
    if outfit == "pluie":
        elbow = [(296, 546), (326, 536), (345, 540), (384, 570), (420, 580), (420, 760), (460, 760), (280, 760), (280, 560)]
    fore_mask = np.maximum(area(elbow), hand)
    fore_l = arm_l * fore_mask
    # La main et le poignet passent sur la robe : seul ce qui diffère de l'autre dessin est à eux.
    if outfit != "pluie":
        flesh = ((fore_l[..., 0] > 0.42) & (fore_l[..., 0] - fore_l[..., 2] > 0.09)).astype(np.uint8)
        flesh = cv2.dilate(cv2.morphologyEx(flesh, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)), np.ones((3, 3), np.uint8)) > 0
        moved = moved & flesh
    fore_l = solid_only(fore_l, moved | (np.arange(H)[:, None] < 632))
    if outfit != "pluie":  # rien de sombre entre les doigts
        near_skin = cv2.GaussianBlur(flesh.astype(np.float32), (0, 0), 0.7)
        fore_l = fore_l * np.where(np.arange(H)[:, None] > 645, near_skin, 1)[..., None]
    # Le bras garde un coude rond sous l'avant-bras.
    joint = (330, 556, 21) if outfit != "pluie" else (338, 566, 36)
    round_ = np.zeros((H, W), np.float32)
    cv2.circle(round_, joint[:2], joint[2], 1, -1, cv2.LINE_AA)
    upper_l = arm_l * np.maximum(1 - fore_mask, round_[..., None] * (1 - hand))

    upper_l = solid_only(upper_l, np.ones((H, W), bool), 300)

    arm_r = open_ * right_arm
    fold = FOLD_R[outfit]
    front = area([*fold, (640, 660), (900, 660), (900, 320), (680, 320)])
    if outfit == "pluie":  # le ruban noué sur la manche flotterait dans le vide
        bow = area([(727, 590), (733, 566), (739, 550), (770, 550), (770, 640), (735, 640)])
        front, arm_r = front * (1 - bow), arm_r * (1 - bow)
    fore_r = arm_r * front
    # Sous l'avant-bras, le bras continue jusqu'au coude : même teinte, sans le trait du pli.
    under = area([*fold[1:-1], (656, 640), (686, 648), *reversed(UPPER_R[outfit])])[..., 0] > 0.5
    behind = arm_r * (1 - front)
    known = (behind[..., 3] > 0.98) & (cv2.erode((front[..., 0] < 0.02).astype(np.uint8), np.ones((7, 7), np.uint8)) > 0)
    skin = known & (np.arange(H)[:, None] > (556 if outfit != "pluie" else 500))
    skin &= behind[..., 0] > (0.75 if outfit != "pluie" else 0.72)
    grown, _ = spread(behind, skin, 70)
    smooth = cv2.GaussianBlur(grown, (0, 0), 3)
    soft = cv2.GaussianBlur(under.astype(np.float32), (0, 0), 0.8)[..., None]
    crease = 1 - known.astype(np.float32)[..., None]
    fill = smooth.copy()
    fill[..., 3] = np.where(np.arange(H)[:, None] > 600, arm_r[..., 3], 1)
    inner = (cv2.GaussianBlur(cv2.dilate(under.astype(np.uint8), np.ones((9, 9), np.uint8)).astype(np.float32), (0, 0), 0.8)[..., None]
             * crease * (arm_r[..., 3:] > 0.98))  # fmt: skip
    if outfit == "pluie":  # la manche a partout la même maille
        fill[..., :3] = open_[..., :3]
    upper_r = behind * (1 - np.maximum(soft, inner)) + fill * np.maximum(soft, inner)
    ink = (0.32, 0.2, 0.13)
    upper_r = outline(upper_r, UPPER_R[outfit], [c * 255 for c in ink] if upper_r.max() > 2 else ink)

    # Le corps sans ses bras. La main cachait la hanche : elle est visible dans l'autre dessin.
    body = open_ * (1 - left * ~low) * (1 - right)
    mine = cv2.dilate((fore_l[..., 3] > 0.02).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    over = mine & (np.arange(H)[:, None] > 632)
    if outfit == "pluie":
        # Le bras croisé assombrit le pull : on reprend plutôt la maille voisine, jusqu'au bord de la taille.
        waist = [(414, 636), (412, 650), (406, 668), (396, 688), (386, 703), (377, 722)]
        inside = area([*waist, (470, 722), (470, 636)])
        body[over] = (np.roll(open_, -54, 1) * inside)[over]
        body = outline(body, waist, (0.3, 0.2, 0.16))
        body[600:640, :408] = 0
        body = solid_only(body, body[..., 3] > 0.02, 20000)
    else:
        floor = 652
        below = (np.arange(H)[:, None] > floor)[..., None]
        body[over] = np.where(below, crossed, 0)[over]
        hidden = over & ~below[..., 0] & (np.arange(W)[None] > 436 - (np.arange(H)[:, None] - 638) * 0.55)
        near, _ = spread(body, ~over & (body[..., 3] > 0.9), 30)
        body[hidden] = near[hidden]
        if outfit == "soleil":
            body = outline(body, [(438, 632), (436, 639), (428, 654)], (0.3, 0.17, 0.12), 1.6)

    # Bras croisés : tout ce qui diffère du corps, sur la hauteur du buste.
    zone = area([(330, 392), (330, 708), (720, 708), (720, 392)])[..., 0] > 0.5
    differs = (np.abs(crossed - body).max(-1) > 0.09) & zone
    differs = cv2.morphologyEx(differs.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(differs, np.ones((5, 5), np.uint8)))
    big = [n for n in range(1, count) if stats[n, cv2.CC_STAT_AREA] > 2500]
    mask = cv2.morphologyEx(np.isin(labels, big).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8))
    edges, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cv2.drawContours(mask, edges, -1, 1, -1)
    folded = crossed * cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 1.2)[..., None]

    # Les jambes. Le corps garde le haut des cuisses, qui ne bouge pas.
    front_side = area([*BETWEEN[outfit], (700, 1536), (700, BETWEEN[outfit][0][1])])
    if outfit == "robe":
        legs = area(LEGS_ROBE)
        cut = 905
        both = open_ * legs
        # Derrière les jambes, la doublure de la traîne est prolongée d'un bord à l'autre.
        hole = cv2.dilate((legs[..., 0] > 0.01).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
        filled = body.copy()
        for y in range(cut, H):
            xs = np.flatnonzero(hole[y])
            a, b = xs[0] - 3, xs[-1] + 3
            t = ((xs - a) / (b - a))[:, None]
            filled[y, xs] = body[y, a - 4 : a + 1].mean(0) * (1 - t) + body[y, b : b + 5].mean(0) * t
        blur = cv2.GaussianBlur(filled, (0, 0), 5)
        filled[hole] = blur[hole]
        filled[1262:] = np.where(hole[1262:, :, None], 0, body[1262:])
        body = np.where(ys >= cut, filled, body)
        both = both * (ys >= cut - 3)
    else:
        below = area([*HEM[outfit], (650, 1536), (380, 1536)])
        both = open_ * below
        body = body * (1 - below)
        if outfit == "pluie":
            both = open_ * (ys >= 918) * area([(380, 900), (380, 1536), (650, 1536), (650, 900)])
    leg_front = both * front_side
    leg_back = both * (1 - front_side)
    solid = cv2.erode(((leg_back[..., 3] > 0.98) & (front_side[..., 0] < 0.02)).astype(np.uint8), np.ones((3, 9), np.uint8)) > 0
    more, seen = spread(leg_back, solid, 22)
    side = (cv2.dilate(front_side[..., 0], np.ones((1, 7), np.uint8)) > 0) & seen & ~solid & (both[..., 3] > 0.5)
    leg_back[side] = more[side]
    if outfit == "soleil":  # les genoux montent sous le paréo
        for leg in (leg_front, leg_back):
            for x in np.flatnonzero(leg[1110, :, 3] > 0.02):
                start = np.flatnonzero(leg[:, x, 3] > 0.9)
                if len(start) and start[0] < 1130:
                    y = start[0] + 4
                    leg[y - 90 : y, x] = leg[y, x]
    leg_front, leg_back = (solid_only(leg, np.ones((H, W), bool), 3000) for leg in (leg_front, leg_back))
    return body, {"bras-g": upper_l, "avant-g": fore_l, "bras-d": upper_r, "avant-d": fore_r, "croises": folded, "jambe-ar": leg_back, "jambe-av": leg_front}


# Tête dans le dessin : coin et côté du carré que couvre le visage animé, puis sa taille en pixels.
FACE, FACE_SIZE = (383.6, 126.8, 296.4), 560
EYES = [
    [(142, 372), (150, 346), (166, 334), (196, 334), (222, 346), (236, 366), (236, 392), (214, 404), (186, 404), (160, 392)],
    [(278, 352), (282, 330), (300, 312), (330, 300), (358, 298), (372, 308), (368, 336), (354, 356), (330, 368), (300, 366)],
]
MOUTH = [(250, 440), (262, 434), (285, 436), (304, 425), (313, 430), (309, 446), (292, 460), (272, 462), (256, 454)]


def face(body):
    """Yeux seuls, puis peau sans les yeux ni la bouche : le compagnon ferme les paupières et dessine la bouche par-dessus."""
    x, y, side = FACE
    k = FACE_SIZE / side
    head = cv2.warpAffine(body[..., :3], np.float32([[k, 0, -x * k], [0, k, -y * k]]), (FACE_SIZE, FACE_SIZE), flags=cv2.INTER_CUBIC)
    head = np.clip(head, 0, 1)
    red, green, blue = (head[..., i] for i in range(3))

    def mask(points):
        m = np.zeros((FACE_SIZE, FACE_SIZE), np.uint8)
        cv2.fillPoly(m, [np.array(points, np.int32)], 1)
        return m

    # Peau claire, sans mèches (plus jaunes), ni traits, ni blanc des yeux.
    skin = ((red > 0.88) & (green > 0.68) & (green < 0.9) & (red - blue > 0.1) & (red - blue < 0.33)).astype(np.uint8)
    patches = []
    for points in (*EYES, MOUTH):
        m = mask(points)
        known = cv2.erode(skin, np.ones((3, 3), np.uint8)) * (1 - m)
        total, weight = np.zeros_like(head), np.zeros(head.shape[:2], np.float32)
        for sigma, share in ((4, 1), (9, 1e-2), (20, 1e-4), (45, 1e-6)):
            total += share * cv2.GaussianBlur(head * known[..., None], (0, 0), sigma)
            weight += share * cv2.GaussianBlur(known.astype(np.float32), (0, 0), sigma)
        fill = cv2.GaussianBlur(total / np.maximum(weight, 1e-9)[..., None], (0, 0), 3)
        patches.append((fill, cv2.GaussianBlur(m.astype(np.float32), (0, 0), 1.5)))
    out = np.zeros((FACE_SIZE, FACE_SIZE, 4), np.float32)
    for fill, a in patches:
        out = out * (1 - a[..., None]) + np.dstack([fill, np.ones_like(a)]) * a[..., None]
    lids = sum(cv2.GaussianBlur(mask(p).astype(np.float32), (0, 0), 1.5) for p in EYES)
    eyes = np.dstack([head, np.ones_like(red)]) * lids[..., None]
    return np.hstack([out, eyes])


def pack(pieces, width=1024, gap=6):
    """Range les morceaux côte à côte dans une seule image. Rend l'image et la place de chacun : x, y, largeur, hauteur, puis origine."""
    boxes = {}
    for name, p in pieces.items():
        ys, xs = np.nonzero(p[..., 3] > 0.01)
        boxes[name] = (max(xs.min() - 2, 0), max(ys.min() - 2, 0), min(xs.max() + 3, W), min(ys.max() + 3, H))
    x = y = row = 0
    places = {}
    for name in sorted(boxes, key=lambda n: boxes[n][1] - boxes[n][3]):
        x0, y0, x1, y1 = map(int, boxes[name])
        if x + x1 - x0 > width:
            x, y, row = 0, y + row + gap, 0
        places[name] = [x, y, x1 - x0, y1 - y0, x0, y0]
        x += x1 - x0 + gap
        row = max(row, y1 - y0)
    sheet = np.zeros((1024, width, 4), np.float32)
    assert y + row <= 1024, y + row
    for name, (px, py, w, h, x0, y0) in places.items():
        sheet[py : py + h, px : px + w] = pieces[name][y0 : y0 + h, x0 : x0 + w]
    return sheet, places


if __name__ == "__main__":
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    where = {}
    for outfit in ("robe", "soleil", "pluie"):
        drawings = [key(source / f"{outfit}{pose}.webp", "vert") for pose in ("", "-coucou")]
        if outfit == "robe":
            drawings = [bluer(d) for d in drawings]
        # `key` rend des couleurs de 0 à 255 et une transparence de 0 à 1.
        drawings = [d / np.array([255, 255, 255, 1], np.float32) for d in drawings]
        body, pieces = parts(outfit, *drawings)
        sheet, where[outfit] = pack(pieces)
        for name, picture in ((outfit, body), (f"{outfit}-membres", sheet)):
            save(target / f"{name}.webp", np.clip(picture, 0, 1) * np.array([255, 255, 255, 1], np.float32))
        if outfit == "robe":
            save(target / "visage.webp", np.clip(face(body), 0, 1) * np.array([255, 255, 255, 1], np.float32))
    (target / "membres.json").write_text(json.dumps(where, separators=(",", ":")) + "\n")
