"""Prépare un personnage pour l'impression : personnage.py -- volume.glb dossier hauteur

Garde le plus gros morceau, allège le maillage, aplanit les pieds et ajoute un socle si la figurine risque de basculer.
Produit objet.stl, objet.blend, apercu.png et bilan.json, comme objet.py.
"""

import json
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix, Vector
from mathutils.geometry import convex_hull_2d

sys.path.append(str(Path(__file__).resolve().parent))
from objet import apply, closed, combine, from_bmesh, islands, remesh, render  # noqa: E402

MAX_FACES = 180_000
BASE = 3  # épaisseur du socle, en mm
STEADY = 4  # marge d'équilibre sous laquelle un socle est ajouté, en mm


def spread(obj):
    """Coins bas et haut de la boîte qui l'entoure."""
    points = [v.co for v in obj.data.vertices]
    return tuple(Vector(f(p[i] for p in points) for i in range(3)) for f in (min, max))


def fit(obj, height):
    """À la bonne hauteur, posé sur le plateau."""
    low, high = spread(obj)
    middle = Vector(((low.x + high.x) / 2, (low.y + high.y) / 2, low.z))
    obj.data.transform(Matrix.Scale(height / (high.z - low.z), 4) @ Matrix.Translation(-middle))
    obj.data.update()


def flatten(obj, depth):
    """Coupe le dessous des pieds, pour qu'ils adhèrent au plateau."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    everything = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=everything, plane_co=(0, 0, depth), plane_no=(0, 0, 1), clear_inner=True)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()


def balance(obj):
    """Marge entre l'aplomb du centre de gravité et le bord des appuis, ce centre, et les appuis."""
    mesh = obj.data
    mesh.calc_loop_triangles()
    volume, center = 0, Vector()
    for t in mesh.loop_triangles:
        a, b, c = (mesh.vertices[i].co for i in t.vertices)
        part = a.dot(b.cross(c)) / 6
        volume += part
        center += part * (a + b + c) / 4
    center /= volume
    ground = spread(obj)[0].z + 0.02
    feet = [v.co.to_2d() for v in mesh.vertices if v.co.z < ground]
    hull = [feet[i] for i in convex_hull_2d(feet)] if len(feet) > 2 else []
    if len(hull) < 3:
        return -1, center.to_2d(), feet
    gaps = []
    for a, b in zip(hull, hull[1:] + hull[:1]):
        side = b - a
        gaps.append((side.x * (center.y - a.y) - side.y * (center.x - a.x)) / max(side.length, 1e-9))
    return max(min(gaps), min(-g for g in gaps)), center.to_2d(), hull


def main(source, out, height):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system, scene.unit_settings.scale_length, scene.unit_settings.length_unit = "METRIC", 0.001, "MILLIMETERS"
    bpy.ops.import_scene.gltf(filepath=source)
    whole = bmesh.new()
    for found in [o for o in scene.objects if o.type == "MESH"]:
        found.data.transform(found.matrix_world)
        whole.from_mesh(found.data)
    for old in list(scene.objects):
        bpy.data.objects.remove(old)
    bmesh.ops.remove_doubles(whole, verts=whole.verts, dist=1e-6)
    obj, *crumbs = islands(from_bmesh(whole))
    for crumb in crumbs:
        bpy.data.objects.remove(crumb)
    if not obj.data.polygons:
        raise SystemExit("Le volume est vide.")
    fit(obj, height)
    if len(obj.data.polygons) > MAX_FACES:
        apply(obj, "DECIMATE", ratio=MAX_FACES / len(obj.data.polygons))
    flatten(obj, height / 100)
    margin, center, feet = balance(obj)
    stand = margin < STEADY * height / 80
    if stand:
        radius = max(max((p - center).length for p in feet) + 3, height * 0.18)
        bm = bmesh.new()
        # Le dessus du socle entre un peu dans les pieds : les deux ne font plus qu'une pièce.
        place = Matrix.Translation((center.x, center.y, spread(obj)[0].z + 0.6 - BASE / 2))
        bmesh.ops.create_cone(bm, cap_ends=True, segments=128, radius1=radius, radius2=radius, depth=BASE, matrix=place)
        plate = from_bmesh(bm)
        combine(obj, plate, "UNION")
        bpy.data.objects.remove(plate)
    wrong, volume, pieces = closed(obj)
    if wrong:
        remesh(obj, height / 260)
        if len(obj.data.polygons) > MAX_FACES:
            apply(obj, "DECIMATE", ratio=MAX_FACES / len(obj.data.polygons))
    fit(obj, height)
    wrong, volume, pieces = closed(obj)
    bpy.context.view_layer.update()
    obj.data.shade_smooth()
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.wm.stl_export(filepath=str(out / "objet.stl"), export_selected_objects=True)
    render(obj, out / "apercu.png")
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "objet.blend"), compress=True)
    report = {"size": [round(x, 2) for x in obj.dimensions], "volume": round(abs(volume) / 1000, 2), "pieces": pieces, "closed": wrong == 0, "stand": stand}
    (out / "bilan.json").write_text(json.dumps(report), "utf-8")


if __name__ == "__main__":
    volume_file, target, tall = sys.argv[sys.argv.index("--") + 1 :][:3]
    main(volume_file, Path(target), float(tall))
