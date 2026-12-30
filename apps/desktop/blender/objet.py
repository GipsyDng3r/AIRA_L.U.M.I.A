"""Construit un objet dans Blender, à partir d'une description en JSON : objet.py -- description.json dossier

Aira n'écrit jamais de Python : elle donne des formes et des mesures, déjà contrôlées par objects.ts, et ce script fixe est
le seul code exécuté. Les mesures sont en millimètres. Il produit objet.stl, objet.blend, apercu.png et bilan.json.
"""

import json
import math
import sys
from pathlib import Path

import bpy  # avant bmesh, qui en dépend
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SMOOTH = math.radians(30)
MAX_FACES = 60_000


def new_object(mesh):
    obj = bpy.data.objects.new("Pièce", mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def from_bmesh(bm):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Pièce")
    bm.to_mesh(mesh)
    bm.free()
    return new_object(mesh)


def apply(obj, kind, **settings):
    """Applique un modificateur sans passer par l'interface."""
    modifier = obj.modifiers.new("m", kind)
    for name, value in settings.items():
        setattr(modifier, name, value)
    done = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    obj.modifiers.clear()
    old, obj.data = obj.data, done
    bpy.data.meshes.remove(old)


def rounded(obj, radius, limit):
    if radius > 0:
        apply(obj, "BEVEL", width=min(radius, limit * 0.49), segments=6, limit_method="ANGLE", angle_limit=SMOOTH)
    return obj


def polygon(bm, points):
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(points, points[1:] + points[:1]))
    return bm.faces.new([bm.verts.new((x, y, 0)) for x, y in (points if area > 0 else points[::-1])])


def lettering(p, spacing):
    curve = bpy.data.curves.new("Texte", "FONT")
    curve.body, curve.align_x, curve.align_y, curve.space_character = p["text"], "CENTER", "CENTER", spacing
    # Une majuscule de la police fournie mesure 0,69 fois la taille demandée.
    curve.size, curve.extrude, curve.resolution_u = p["letter"] / 0.69, p["height"] / 2, 6
    shown = new_object(curve)
    mesh = bpy.data.meshes.new_from_object(shown.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(shown)
    obj = new_object(mesh)
    weld(obj)
    return obj


def build(p):
    shape = p["shape"]
    if shape == "text":
        # Deux lettres qui se touchent par un coin n'ont pas de surface fermée : on les écarte à peine.
        for spacing in (1, 1.03, 1.06):
            obj = lettering(p, spacing)
            if spacing == 1.06 or not closed(obj)[0]:
                return obj
            bpy.data.objects.remove(obj)
    bm = bmesh.new()
    if shape == "box":
        bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Diagonal((*p["size"], 1)))
        return rounded(from_bmesh(bm), p["round"], min(p["size"]))
    if shape == "cylinder":
        top = p["radius_top"]
        bmesh.ops.create_cone(bm, cap_ends=True, segments=p["sides"], radius1=p["radius"], radius2=top, depth=p["height"])
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        return rounded(from_bmesh(bm), p["round"], min(p["height"], 2 * min(r for r in (p["radius"], top) if r > 0)))
    if shape == "sphere":
        bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=32, radius=0.5, matrix=Matrix.Diagonal((*p["size"], 1)))
        return from_bmesh(bm)
    if shape == "extrude":
        face = polygon(bm, p["points"])
        moved = bmesh.ops.extrude_face_region(bm, geom=[face])["geom"]
        bmesh.ops.translate(bm, verts=[v for v in moved if isinstance(v, bmesh.types.BMVert)], vec=(0, 0, p["height"]))
        return rounded(from_bmesh(bm), p["round"], p["height"])
    if shape == "torus":
        ring = [2 * math.pi * i / 32 for i in range(32)]
        outline = [(p["radius"] + p["tube"] * math.cos(a), p["tube"] * math.sin(a)) for a in ring]
    else:
        outline = p["points"]
    # Profil tourné autour de l'axe vertical.
    verts = [bm.verts.new((r, 0, z)) for r, z in outline]
    edges = [bm.edges.new((a, b)) for a, b in zip(verts, verts[1:] + verts[:1])]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0, 0, 0), axis=(0, 0, 1), angle=2 * math.pi, steps=96, use_merge=True)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-5)
    # Un bord du profil posé sur l'axe ne porte aucune face.
    bmesh.ops.delete(bm, geom=[e for e in bm.edges if not e.link_faces], context="EDGES")
    return from_bmesh(bm)


def weld(obj, distance=1e-4):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=distance)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=distance)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()


def copies(p):
    """Les exemplaires d'une forme, chacun à sa place."""
    around = [math.radians(a) for a in p["rotate"]]
    turn = Matrix.Rotation(around[2], 4, "Z") @ Matrix.Rotation(around[1], 4, "Y") @ Matrix.Rotation(around[0], 4, "X")
    place = Matrix.Translation(p["at"]) @ turn
    again = p["repeat"]
    for i in range(again["count"]):
        obj = build(p)
        obj.data.transform(Matrix.Translation(Vector(again["step"]) * i) @ Matrix.Rotation(math.radians(again["turn"]) * i, 4, "Z") @ place)
        yield obj


def closed(obj):
    """Nombre d'arêtes ouvertes, volume en mm³ et nombre de morceaux séparés."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    wrong = sum(1 for e in bm.edges if not e.is_manifold)
    volume, seen, pieces = bm.calc_volume(), set(), 0
    for start in bm.verts:
        if start in seen:
            continue
        pieces += 1
        stack = [start]
        seen.add(start)
        while stack:
            for edge in stack.pop().link_edges:
                for v in edge.verts:
                    if v not in seen:
                        seen.add(v)
                        stack.append(v)
    bm.free()
    return wrong, volume, pieces


def combine(whole, piece, operation):
    """« Manifold », depuis Blender 4.5, donne toujours une surface fermée si les deux formes le sont. Sinon, « Exact »."""
    solvers = bpy.types.BooleanModifier.bl_rna.properties["solver"].enum_items.keys()
    sound = "MANIFOLD" in solvers and not closed(whole)[0] and not closed(piece)[0]
    apply(whole, "BOOLEAN", object=piece, operation=operation, solver="MANIFOLD" if sound else "EXACT")


def assemble(parts):
    whole = None
    for p in parts:
        for piece in copies(p):
            if whole is None:
                if p["op"] != "add":
                    raise SystemExit("La première forme doit être ajoutée.")
                whole = piece
                continue
            operation = {"add": "UNION", "cut": "DIFFERENCE", "keep": "INTERSECT"}[p["op"]]
            combine(whole, piece, operation)
            bpy.data.objects.remove(piece)
    return whole


def remesh(obj, size):
    apply(obj, "REMESH", mode="VOXEL", voxel_size=size)


def islands(obj):
    """Un objet par morceau séparé, le plus volumineux d'abord. L'objet de départ disparaît."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    left, found = set(bm.verts), []
    while left:
        stack = [left.pop()]
        group = set(stack)
        while stack:
            for edge in stack.pop().link_edges:
                for v in edge.verts:
                    if v in left:
                        left.remove(v)
                        group.add(v)
                        stack.append(v)
        part = bmesh.new()
        known = {v: part.verts.new(v.co) for v in group}
        for face in {f for v in group for f in v.link_faces}:
            part.faces.new([known[v] for v in face.verts])
        volume = abs(part.calc_volume())
        found.append((volume, from_bmesh(part)))
    bm.free()
    bpy.data.objects.remove(obj)
    return [o for _, o in sorted(found, key=lambda x: -x[0])]


def gather(obj):
    """Rapproche les morceaux qui flottent près de l'objet, jusqu'à ce qu'ils s'y accrochent. Rend l'objet et leur nombre."""
    size = max(obj.dimensions)
    whole, *rest = islands(obj)
    moved = 0
    while rest:
        tree = BVHTree.FromObject(whole, bpy.context.evaluated_depsgraph_get())
        best = None
        for part in rest:
            for v in part.data.vertices:
                spot, _, _, gap = tree.find_nearest(v.co)
                if spot is not None and (best is None or gap < best[0]):
                    best = (gap, part, v.co.copy(), spot)
        gap, part, start, spot = best
        if gap > size * 0.2:  # trop loin : c'est une erreur de mesure, pas un petit jour entre deux formes
            break
        # Le morceau s'enfonce assez pour tenir une fois imprimé, sans disparaître dans l'objet.
        inward = spot - start if gap > 1e-6 else whole_center(whole) - start
        depth = min(max(1.0, size * 0.02), min(part.dimensions) * 0.4)
        part.data.transform(Matrix.Translation(spot - start + inward.normalized() * depth))
        part.data.update()
        rest.remove(part)
        combine(whole, part, "UNION")
        bpy.data.objects.remove(part)
        moved += 1
    for part in rest:
        combine(whole, part, "UNION")
        bpy.data.objects.remove(part)
    return whole, moved


def whole_center(obj):
    return sum((Vector(c) for c in obj.bound_box), Vector()) / 8


def render(obj, path):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising = "CPU", 32, False
    scene.render.resolution_x, scene.render.resolution_y = 640, 480
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = str(path)
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("Fond")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.022, 0.02, 0.05, 1)
    scene.world = world
    skin = bpy.data.materials.new("Matière")
    skin.use_nodes = True
    skin.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.55, 0.45, 0.9, 1)
    skin.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.45
    obj.data.materials.clear()
    obj.data.materials.append(skin)
    size = max(obj.dimensions)
    middle = Vector((0, 0, obj.dimensions.z / 2))
    for angle, height, power, width in ((-70, 1.6, 24, 1.2), (35, 0.7, 10, 2), (160, 1.2, 18, 1)):
        light = bpy.data.lights.new("Lumière", "AREA")
        light.energy, light.size = power * size * size, width * size
        lamp = bpy.data.objects.new("Lumière", light)
        a = math.radians(angle)
        lamp.location = middle + Vector((math.cos(a) * 1.8, math.sin(a) * 1.8, height)) * size
        lamp.rotation_euler = (middle - lamp.location).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(lamp)
    camera = bpy.data.objects.new("Caméra", bpy.data.cameras.new("Caméra"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.rotation_euler = Vector((-0.62, 1, -0.62)).to_track_quat("-Z", "Y").to_euler()
    camera.data.lens, camera.data.clip_start, camera.data.clip_end = 60, size / 100, size * 100
    bpy.context.view_layer.update()
    corners = [c for v in obj.bound_box for c in obj.matrix_world @ Vector(v)]
    where, _ = camera.camera_fit_coords(bpy.context.evaluated_depsgraph_get(), corners)
    camera.location = middle + (where - middle) * 1.1
    bpy.ops.render.render(write_still=True)


def main(source, out):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system, scene.unit_settings.scale_length, scene.unit_settings.length_unit = "METRIC", 0.001, "MILLIMETERS"
    asked = json.loads(Path(source).read_text("utf-8"))
    obj = assemble(asked["parts"])
    if not obj.data.polygons:
        raise SystemExit("Il ne reste rien de l'objet.")
    joined = 0
    if not asked.get("separate") and closed(obj)[2] > 1:
        obj, joined = gather(obj)
        bpy.context.view_layer.update()
    size = max(obj.dimensions)
    if asked["soften"] > 0:
        # Les formes se fondent l'une dans l'autre, comme de l'argile lissée.
        grain = max(size / 220, 0.25)
        remesh(obj, grain)
        apply(obj, "SMOOTH", factor=0.5, iterations=max(1, min(400, round(3 * (asked["soften"] / grain) ** 2))))
    wrong, volume, pieces = closed(obj)
    if wrong:
        remesh(obj, max(size / 300, 0.15))
        wrong, volume, pieces = closed(obj)
    # Une surface refaite en petits cubes compte bien plus de facettes que l'imprimante n'en rendra.
    if len(obj.data.polygons) > MAX_FACES:
        apply(obj, "DECIMATE", ratio=MAX_FACES / len(obj.data.polygons))
        wrong, volume, pieces = closed(obj)
    # Posé sur le plateau, au centre.
    corners = [Vector(c) for c in obj.bound_box]
    low, high = (Vector(f(c[i] for c in corners) for i in range(3)) for f in (min, max))
    obj.data.transform(Matrix.Translation((-(low.x + high.x) / 2, -(low.y + high.y) / 2, -low.z)))
    obj.data.update()
    bpy.context.view_layer.update()
    obj.name = asked["name"]
    obj.data.shade_smooth()
    obj.data.set_sharp_from_angle(angle=SMOOTH)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.wm.stl_export(filepath=str(out / "objet.stl"), export_selected_objects=True)
    render(obj, out / "apercu.png")
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "objet.blend"), compress=True)
    report = {"size": [round(x, 2) for x in obj.dimensions], "volume": round(abs(volume) / 1000, 2), "pieces": pieces, "closed": wrong == 0, "joined": joined}
    (out / "bilan.json").write_text(json.dumps(report), "utf-8")


if __name__ == "__main__":
    source, target = sys.argv[sys.argv.index("--") + 1 :][:2]
    main(source, Path(target))
