"""Découpe Aira en parties articulées pour le compagnon Windows : corps, bras, avant-bras, jambes et bras croisés.

Rien n'est redessiné : chaque partie vient des dessins de tenues/ (bras croisés et en coucou, au même cadrage). Ce qu'une partie
cachait est repris dans l'autre dessin, ou prolongé à partir de ses bords. Le compagnon plie ensuite ces parties aux articulations
(apps/desktop/src/avatar/stage.ts), dont les points sont donnés dans le même repère de 1024 x 1536.
Tenues : robe, soleil (combinaison de surf), pull, pluie (imperméable transparent).
Usage : uv run --with opencv-python-headless --with pillow decoupe.py tenues ../../apps/desktop/src/assets [tenue ...]
"""

import json
import sys
from pathlib import Path

import cv2
import numpy as np
from detourage import SCALE as S
from detourage import SIZE, key, save
from PIL import Image

W, H = SIZE
# Position de chaque ligne dans le repère de 1024 x 1536, où sont donnés tous les points.
Y = np.arange(H)[:, None] / S

# Limite du corps à chaque épaule, puis contour de la poitrine : au-delà, tout appartient au bras.
SHOULDER_L = {
    "robe": [(443, 380), (443, 404), (449, 408), (447, 452), (437, 469), (426, 481), (413, 499), (408, 516), (407, 534), (412, 552)],
    "soleil": [(443, 380), (443, 404), (449, 408), (447, 452), (437, 469), (426, 481), (413, 497), (408, 514), (407, 534), (412, 552)],
    "pull": [(443, 380), (443, 404), (449, 408), (446, 440), (432, 473), (416, 493), (409, 512), (408, 534), (411, 552)],
    "pluie": [(443, 380), (444, 440), (432, 473), (419, 493), (412, 512), (410, 534), (411, 552)],
}
SHOULDER_R = {
    "robe": [(619, 380), (614, 488), (621, 516), (619, 536), (620, 580), (650, 650)],
    "soleil": [(619, 380), (612, 470), (604, 492), (608, 510), (615, 530), (619, 552), (624, 580), (640, 650)],
    "pull": [(619, 380), (621, 470), (613, 525), (610, 556), (612, 578), (620, 592), (614, 625), (640, 700), (760, 700)],
    "pluie": [(680, 440), (667, 437), (650, 427), (614, 440), (605, 470), (603, 500), (607, 532), (613, 550), (615, 575), (619, 592), (620, 612), (636, 640), (640, 700), (760, 700)],
}
HAND = [(390, 662), (396, 655), (426, 643), (436, 646), (451, 668), (449, 676), (440, 678), (447, 702), (440, 708), (422, 712), (396, 700)]
# Le pli du coude : à gauche de Aira (à droite du dessin), l'avant-bras passe devant le bras.
FOLD_R = {
    "robe": [(691, 520), (683, 546), (667, 575), (661, 592), (660, 612)],
    "soleil": [(684, 500), (680, 535), (668, 558), (655, 574), (649, 592), (648, 612)],
    "pull": [(681, 487), (666, 500), (664, 545), (649, 566), (643, 585), (643, 605), (632, 630)],
    "pluie": [(681, 487), (677, 510), (674, 532), (667, 550), (654, 566), (649, 580), (649, 602), (645, 625)],
}
# Bord droit du bras, sous l'avant-bras.
UPPER_R = {
    "robe": [(684, 538), (692, 560), (699, 585), (700, 608), (696, 628), (684, 646)],
    "soleil": [(684, 538), (688, 560), (691, 585), (691, 608), (686, 626), (676, 640)],
    "pull": [(681, 487), (694, 520), (704, 570), (702, 612), (684, 650)],
    "pluie": [(681, 487), (694, 520), (706, 570), (704, 615), (686, 652)],
}
# Entre les deux jambes : le trait appartient à celle de devant.
BETWEEN = {
    "robe": [(490, 880), (486, 960), (477, 1040), (474, 1085), (478, 1110), (491, 1150), (499, 1200), (507, 1255), (509, 1290), (506, 1318),
             (508, 1345), (497, 1362), (494, 1410), (492, 1432), (478, 1466), (474, 1480), (470, 1536)],
    "soleil": [(492, 865), (488, 935), (486, 955), (482, 1020), (476, 1080), (480, 1110), (492, 1140), (500, 1205), (507, 1260), (514, 1310),
               (517, 1340), (517, 1405), (505, 1437), (490, 1460), (481, 1490), (477, 1536)],
    "pull": [(485, 900), (482, 960), (478, 1020), (473, 1070), (476, 1100), (489, 1140), (493, 1180), (501, 1230), (507, 1290), (512, 1340),
              (511, 1390), (507, 1425), (497, 1445), (479, 1475), (473, 1495), (470, 1536)],
    "pluie": [(491, 900), (482, 1000), (477, 1060), (476, 1090), (480, 1115), (492, 1150), (491, 1178), (495, 1205), (502, 1265), (510, 1330),
              (511, 1390), (507, 1435), (485, 1465), (477, 1490), (474, 1536)],
}  # fmt: skip
# Contour extérieur des jambes, quand la traîne passe derrière.
LEGS_ROBE = [(393, 893), (400, 925), (407, 960), (424, 1010), (439, 1060), (443, 1100), (440, 1140), (442, 1180), (449, 1215), (456, 1250),
             (459, 1270), (455, 1290), (455, 1536), (580, 1536), (575, 1310), (565, 1300), (568, 1250), (575, 1200), (573, 1160), (561, 1125),
             (547, 1085), (547, 1060), (560, 1020), (578, 975), (590, 945), (597, 925), (600, 893)]  # fmt: skip
# Bas de la jupe, entre les pans de l'imperméable.
HEM = [(372, 966), (388, 903), (480, 910), (570, 905), (583, 983), (700, 986)]
# Bord droit de la jambe arrière, caché par l'autre jambe.
CALF = [(510, 902), (505, 1020), (498, 1080), (500, 1110), (508, 1160), (511, 1205), (510, 1240), (508, 1262), (512, 1300), (516, 1345), (518, 1400), (515, 1445),
        (508, 1470)]  # fmt: skip
SLEEVED = ("pull", "pluie")


def odd(n):
    """Taille d'un noyau, impaire, donnée en unités du repère."""
    return np.ones((round(n * S) // 2 * 2 + 1,) * 2, np.uint8)


def area(points):
    m = np.zeros((H * 2, W * 2), np.uint8)
    cv2.fillPoly(m, [np.round(np.array(points, float) * S * 2).astype(np.int32)], 255, cv2.LINE_AA)
    return cv2.resize(m, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)[..., None] / 255


def blur(picture, sigma):
    return cv2.GaussianBlur(picture.astype(np.float32), (0, 0), sigma * S)


def spread(picture, known, reach):
    """Prolonge un morceau au-delà de son bord, de proche en proche, sur une largeur donnée."""
    ys, xs = np.nonzero(known)
    reach *= S
    box = np.s_[max(ys.min() - reach, 0) : ys.max() + reach, max(xs.min() - reach, 0) : xs.max() + reach]
    whole, whole_seen = picture.copy(), known.copy()
    out, seen = whole[box], whole_seen[box]
    for _ in range(reach):
        weight = cv2.blur(seen.astype(np.float32), (3, 3))
        colour = cv2.blur(out * seen[..., None], (3, 3)) / np.maximum(weight, 1e-6)[..., None]
        fresh = ~seen & (weight > 0)
        out[fresh] = colour[fresh]
        seen |= fresh
    return whole, whole_seen


def outline(picture, points, colour, width=2.0):
    """Redonne un trait au bord d'un morceau qui en était dépourvu."""
    m = np.zeros((H * 2, W * 2), np.uint8)
    cv2.polylines(m, [np.round(np.array(points, float) * S * 2).astype(np.int32)], False, 255, round(width * S * 2), cv2.LINE_AA)
    a = cv2.resize(m, (W, H), interpolation=cv2.INTER_AREA).astype(np.float32)[..., None] / 255
    solid = np.dstack([np.full((H, W, 3), colour, np.float32), np.ones((H, W), np.float32)])
    return picture * (1 - a) + solid * a


def solid_only(piece, mask, size=600):
    """Ne garde d'un morceau que ce qui touche au masque, trous bouchés, sans poussières."""
    m = cv2.morphologyEx((mask & (piece[..., 3] > 0.02)).astype(np.uint8), cv2.MORPH_CLOSE, odd(5))
    edges, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    m = np.zeros((H, W), np.uint8)
    cv2.drawContours(m, [e for e in edges if cv2.contourArea(e) > size * S * S], -1, 1, -1)
    return piece * np.clip(blur(m, 0.6) * 1.6 - 0.3, 0, 1)[..., None]


def parts(outfit, crossed, open_):
    sleeved = outfit in SLEEVED
    change = np.abs(blur(crossed, 0.7) - blur(open_, 0.7)).max(-1)
    moved = change > 0.07
    every = np.ones((H, W), bool)
    y = Y[..., None]
    inner = [(395, 556), (395, 640)] if outfit != "pluie" else [(403, 556), (403, 640)]
    left = area([*SHOULDER_L[outfit], *inner, (392, 662), (392, 760), (200, 760), (200, 380)])
    hand = area(HAND)
    right = area([*SHOULDER_R[outfit], (900, 650), (900, 340), (680, 340), *([] if outfit == "pluie" else [(640, 380)])])
    # Aux épaules, le bras continue un peu sous le corps : aucun jour entre les deux.
    left_arm, right_arm = left, right
    if outfit != "pluie":  # sauf sous l'imperméable, où le raccord se verrait
        left_arm = np.maximum(left, area([(440, 406), (456, 406), (454, 448), (440, 452)]))
        right_arm = np.maximum(right, area([(640, 380), (613, 380), (609, 470), (640, 470)]))
    # Le bras gauche du dessin, main comprise, coupé au pli du coude.
    low = y > 632
    arm_l = open_ * np.maximum(left_arm * ~low, hand)
    if outfit == "pluie":
        lower = area([(290, 560), (290, 716), (352, 713), (383, 706), (398, 697), (398, 655), (410, 652), (403, 640), (400, 626), (388, 600), (384, 560)]) * low
    elif sleeved:
        lower = area([(290, 560), (290, 716), (352, 713), (383, 706), (398, 697), (398, 655), (412, 654), (409, 630), (400, 560)]) * low
        lower = np.maximum(lower, area([(290, 600), (290, 640), (410, 640), (410, 600)]))
    else:
        lower = area([(290, 560), (290, 720), (392, 720), (398, 700), (398, 655), (394, 640), (394, 556)]) * low
        # Le nœud de la robe se voit entre le poignet et la taille.
        lower *= area([(290, 600), (290, 720), (392, 720), (400, 662), (396, 657), (388, 640), (380, 622), (360, 600)])
    arm_l = np.maximum(arm_l, open_ * lower)
    elbow = [(300, 537), (330, 541), (344, 545), (366, 559), (420, 575), (420, 760), (280, 760), (280, 560)]
    if sleeved:
        elbow = [(296, 546), (326, 536), (345, 540), (384, 570), (420, 580), (420, 760), (460, 760), (280, 760), (280, 560)]
    fore_mask = np.maximum(area(elbow), hand)
    fore_l = arm_l * fore_mask
    # La main et le poignet passent sur la tenue : seul ce qui a la couleur de la peau est à eux.
    warm = 0.19 if outfit == "pull" else 0.09
    flesh = ((fore_l[..., 0] > 0.42) & (fore_l[..., 0] - fore_l[..., 2] > warm)).astype(np.uint8)
    flesh = cv2.dilate(cv2.morphologyEx(flesh, cv2.MORPH_OPEN, odd(1.5)), odd(1.5)) > 0
    if sleeved:
        flesh |= area([(290, 500), (290, 716), (352, 713), (386, 698), (374, 676), (392, 657), (412, 654), (410, 500)])[..., 0] > 0.5
    if outfit == "pull":  # le bord du poignet
        flesh |= area([(378, 636), (410, 636), (428, 649), (412, 668), (382, 680)])[..., 0] > 0.5
    fore_l = solid_only(fore_l, moved & flesh | (Y < 632))
    fore_l = fore_l * np.where(Y > 645, blur(flesh, 0.5), 1)[..., None]  # rien de sombre entre les doigts
    # Le bras garde un coude rond sous l'avant-bras.
    joint = (338, 566, 36) if sleeved else (330, 556, 21)
    round_ = np.zeros((H, W), np.float32)
    cv2.circle(round_, (joint[0] * S, joint[1] * S), joint[2] * S, 1, -1, cv2.LINE_AA)
    upper_l = solid_only(arm_l * np.maximum(1 - fore_mask, round_[..., None] * (1 - hand)), every, 300)

    arm_r = open_ * right_arm
    fold = FOLD_R[outfit]
    front = area([*fold, (616, fold[-1][1]), (616, 660), (900, 660), (900, 320), (680, 320)])
    fore_r = arm_r * front
    # Sous l'avant-bras, le bras continue jusqu'au coude : même teinte, sans le trait du pli.
    under = area([*fold[1:], (656, 640), *([(686, 648)] if sleeved else [(666, 642)]), *reversed(UPPER_R[outfit])])[..., 0] > 0.5
    behind = arm_r * (1 - front)
    known = (behind[..., 3] > 0.98) & (cv2.erode((front[..., 0] < 0.02).astype(np.uint8), odd(7)) > 0)
    skin = known & (Y > (500 if sleeved else 556)) & (behind[..., 0] > (0.72 if sleeved else 0.75))
    grown, _ = spread(behind, skin, 70)
    fill = blur(grown, 3)
    fill[..., 3] = np.where(Y > 600, arm_r[..., 3], 1)
    if outfit == "soleil":  # la manche courte continue, elle aussi, sous l'avant-bras
        sleeve = area([(655, 480), (655, 567), (668, 563), (694, 552), (694, 480)])
        fill = fill * (1 - sleeve) + np.array([0.16, 0.16, 0.18, 1], np.float32) * sleeve
    soft = blur(under, 0.6)[..., None]
    crease = 1 - known.astype(np.float32)[..., None]
    inner = blur(cv2.dilate(under.astype(np.uint8), odd(9)), 0.6)[..., None] * crease * (arm_r[..., 3:] > 0.98)
    if outfit == "pull":  # la manche a partout la même maille
        fill[..., :3] = open_[..., :3]
    upper_r = behind * (1 - np.maximum(soft, inner)) + fill * np.maximum(soft, inner)
    upper_r = outline(upper_r, UPPER_R[outfit], (0.32, 0.2, 0.13) if outfit != "pluie" else (0.3, 0.36, 0.44))

    if outfit == "soleil":
        upper_r *= 1 - area([(681, 480), (700, 480), (700, 537), (684, 537)])
    # Un coude rond, que l'avant-bras recouvre dans toutes les positions.
    cap = np.zeros((H, W), np.float32)
    cv2.circle(cap, (664 * S, 604 * S), (38 if sleeved else 32) * S, 1, -1, cv2.LINE_AA)
    upper_r = upper_r * np.where(Y < 604, 1, cap)[..., None]

    # Le corps sans ses bras. La main cachait la hanche : elle est visible dans l'autre dessin.
    body = open_ * (1 - left * ~low) * (1 - right)
    over = (cv2.dilate((fore_l[..., 3] > 0.02).astype(np.uint8), odd(5)) > 0) & (Y > 632)
    if outfit == "pull":
        # Le bras croisé assombrit le pull : on reprend plutôt la maille voisine, jusqu'au bord de la taille.
        waist = [(414, 636), (412, 650), (406, 668), (396, 688), (386, 703), (377, 722)]
        inside = area([*waist, (470, 722), (470, 636)])
        body[over] = (np.roll(open_, -54 * S, 1) * inside)[over]
        body = outline(body, waist, (0.3, 0.2, 0.16))
        body[600 * S : 640 * S, : 408 * S] = 0
        body = solid_only(body, every, 20000)
    elif outfit == "pluie":
        # Derrière la main, le pan de l'imperméable relie ce qu'on en voit au-dessus et au-dessous, plis compris.
        top, bottom = 628, 672
        row = np.arange(W) / S
        for line in range(top * S, bottom * S):
            t = (line / S - top) / (bottom - top)
            here = [0, *(a + (b - a) * t for a, b in ((409, 393), (441, 436), (446, 446))), W / S]
            above, under_ = (np.interp(np.interp(row, here, [0, *at, W / S]) * S, np.arange(W), np.arange(W)).round().astype(int) for at in ((409, 441, 446), (393, 436, 446)))
            mix = np.clip((446 - row) / 6, 0, 1)[:, None]
            shown = ((1 - t) * open_[top * S - 1, above] + t * crossed[bottom * S, under_]) * (row > here[1] - 3)[:, None]
            body[line] = body[line] * (1 - mix) + shown * mix
        mix = np.clip((446 - np.arange(W)[None] / S) / 6, 0, 1) * np.clip((716 - Y) / 10, 0, 1) * (Y >= bottom)
        body = body * (1 - mix[..., None]) + crossed * mix[..., None]
        tips = over & (np.arange(W)[None] > 439 * S)
        near, _ = spread(body, ~over & (cv2.dilate(tips.astype(np.uint8), odd(9)) > 0), 12)
        body[tips] = near[tips]
        body = solid_only(body, every, 20000)
    else:
        floor = 652
        below = (Y > floor) & every
        body[over] = np.where(below[..., None], crossed, 0)[over]
        edge = {"robe": [(438, 632), (428, 654)], "soleil": [(429, 631), (428, 640), (424, 654)]}[outfit]
        hidden = over & ~below & (area([*edge, (520, edge[-1][1]), (520, 630)])[..., 0] > 0.5)
        near, _ = spread(body, ~over & (body[..., 3] > 0.9) & (cv2.dilate(hidden.astype(np.uint8), odd(9)) > 0), 30)
        body[hidden] = near[hidden]
        if outfit == "soleil":
            body = solid_only(outline(body, edge, (0.05, 0.07, 0.12), 1.6), every, 20000)

    # Bras croisés : tout ce qui diffère du corps, sur la hauteur du buste.
    zone = area([(330, 392), (330, 708), (720, 708), (720, 392), (520, 392), (520, 410), (443, 410), (443, 392)])[..., 0] > 0.5
    differs = (np.abs(blur(crossed, 0.7) - blur(body, 0.7)).max(-1) > 0.09) & zone
    differs = cv2.morphologyEx(differs.astype(np.uint8), cv2.MORPH_OPEN, odd(3))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(differs, odd(5)))
    big = [n for n in range(1, count) if stats[n, cv2.CC_STAT_AREA] > 2500 * S * S]
    mask = cv2.morphologyEx(np.isin(labels, big).astype(np.uint8), cv2.MORPH_CLOSE, odd(15))
    edges, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cv2.drawContours(mask, edges, -1, 1, -1)
    folded = crossed * blur(mask, 0.8)[..., None]

    # Les jambes. Le corps garde le haut des cuisses, qui ne bouge pas.
    front_side = area([*BETWEEN[outfit], (700, 1536), (700, BETWEEN[outfit][0][1])])
    if outfit == "robe":
        legs = area(LEGS_ROBE)
        cut = 905
        both = open_ * legs * (y >= cut - 3)
        # Derrière les jambes, la doublure de la traîne est prolongée d'un bord à l'autre.
        hole = cv2.dilate((legs[..., 0] > 0.01).astype(np.uint8), odd(5)) > 0
        filled = body.copy()
        for row in range(cut * S, H):
            xs = np.flatnonzero(hole[row])
            a, b = xs[0] - 3 * S, xs[-1] + 3 * S
            t = ((xs - a) / (b - a))[:, None]
            filled[row, xs] = body[row, a - 4 * S : a + 1].mean(0) * (1 - t) + body[row, b : b + 4 * S + 1].mean(0) * t
        filled[hole] = blur(filled, 5)[hole]
        end = 1262 * S
        filled[end:] = np.where(hole[end:, :, None], 0, body[end:])
        body = np.where(y >= cut, filled, body)
    elif outfit == "soleil":  # les jambes de la combinaison plient avec les siennes
        both, body = open_ * (y >= 902), body * (y < 905)
    else:
        hem = HEM if outfit == "pluie" else [(300, 921), (700, 921)]
        below = area([*hem, (700, 1536), (300, 1536)])
        top = below if outfit == "pull" else np.maximum(below, area([(396, 900), (396, 915), (570, 915), (570, 900)]))
        both = open_ * (top if outfit == "pluie" else (y >= 918))
        body = body * (1 - below)
    leg_front = both * front_side
    leg_back = both * (1 - front_side)
    solid = cv2.erode(((leg_back[..., 3] > 0.98) & (front_side[..., 0] < 0.02)).astype(np.uint8), np.ones((3 * S - 1, 9 * S - 1), np.uint8)) > 0
    more, seen = spread(leg_back, solid, 22)
    side = (cv2.dilate(front_side[..., 0], np.ones((1, 7 * S - 1), np.uint8)) > 0) & seen & ~solid & (both[..., 3] > 0.5)
    side &= Y < 1474 - np.maximum(np.arange(W)[None] / S - 478, 0) * 0.4  # semelle
    if outfit == "soleil":  # bord caché du mollet, entre les deux jambes
        side &= area([(400, 902), *CALF, (400, 1470)])[..., 0] > 0.5
    leg_back[side] = more[side]
    # Le bord ainsi prolongé retrouve un trait.
    shape = (leg_back[..., 3] > 0.5).astype(np.uint8)
    rim = blur((shape > cv2.erode(shape, odd(3))) & side, 0.4)[..., None] * leg_back[..., 3:]
    leg_back = np.dstack([leg_back[..., :3] * (1 - rim * 0.75), leg_back[..., 3] * (Y < 1476)])
    leg_front, leg_back = (solid_only(leg, every, 3000) for leg in (leg_front, leg_back))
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
    head = cv2.warpAffine(body[..., :3], np.float32([[k / S, 0, -x * k], [0, k / S, -y * k]]), (FACE_SIZE, FACE_SIZE), flags=cv2.INTER_CUBIC)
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


def board(path):
    """La planche de surf, plantée derrière Aira, un peu penchée. Sa source n'a pas le même cadrage que les tenues."""
    picture = key(path, "vert") / np.array([255, 255, 255, 1], np.float32)
    ys, xs = np.nonzero(picture[..., 3] > 0.5)
    wide, tall = Image.open(path).size
    height = 1000 * S / (ys.max() - ys.min())
    width = height * (wide / W) / (tall / H)
    turn, (x, y) = np.radians(-7), (820 * S, 975 * S)
    c, s = np.cos(turn), np.sin(turn)
    cx, cy = (xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2
    m = np.float32([[c * width, -s * height, x - c * width * cx + s * height * cy], [s * width, c * height, y - s * width * cx - c * height * cy]])
    return np.clip(cv2.warpAffine(picture, m, SIZE, flags=cv2.INTER_AREA), 0, 1)


def pack(pieces, gap=6):
    """Range les morceaux côte à côte dans une seule image. Rend l'image et la place de chacun : x, y, largeur, hauteur, puis origine."""
    boxes = {}
    for name, p in pieces.items():
        ys, xs = np.nonzero(p[..., 3] > 0.01)
        boxes[name] = (max(xs.min() // S - 2, 0), max(ys.min() // S - 2, 0), min(xs.max() // S + 3, W // S), min(ys.max() // S + 3, H // S))
    x = y = row = 0
    places = {}
    for name in sorted(boxes, key=lambda n: boxes[n][1] - boxes[n][3]):
        x0, y0, x1, y1 = map(int, boxes[name])
        if x + x1 - x0 > W // S:
            x, y, row = 0, y + row + gap, 0
        places[name] = [x, y, x1 - x0, y1 - y0, x0, y0]
        x += x1 - x0 + gap
        row = max(row, y1 - y0)
    sheet = np.zeros(((y + row) * S, W, 4), np.float32)
    for name, (px, py, w, h, x0, y0) in places.items():
        sheet[py * S : (py + h) * S, px * S : (px + w) * S] = pieces[name][y0 * S : (y0 + h) * S, x0 * S : (x0 + w) * S]
    return sheet, places


if __name__ == "__main__":
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    kept = target / "membres.json"
    where = json.loads(kept.read_text()) if kept.exists() else {}
    for outfit in sys.argv[3:] or ("robe", "soleil", "pull", "pluie"):
        # `key` rend des couleurs de 0 à 255 et une transparence de 0 à 1.
        drawings = [key(source / f"{outfit}{pose}.webp", "vert") / np.array([255, 255, 255, 1], np.float32) for pose in ("", "-coucou")]
        if outfit == "pull":  # la dentelle, ajourée, laissait passer du vert
            for d in drawings:
                lace = d[830 * S : 935 * S]
                lace[..., 1] = np.minimum(lace[..., 1], 0.6 * lace[..., 0] + 0.4 * lace[..., 2])
        body, pieces = parts(outfit, *drawings)
        if outfit == "soleil":
            pieces["planche"] = board(source / "planche.webp")
        sheet, where[outfit] = pack(pieces)
        for name, picture in ((outfit, body), (f"{outfit}-membres", sheet)):
            save(target / f"{name}.webp", np.clip(picture, 0, 1) * np.array([255, 255, 255, 1], np.float32))
        if outfit == "robe":
            save(target / "visage.webp", np.clip(face(body), 0, 1) * np.array([255, 255, 255, 1], np.float32))
    kept.write_text(json.dumps(where, separators=(",", ":")) + "\n")
