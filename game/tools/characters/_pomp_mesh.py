"""A workaround for very fine pieces of Pomp (the Dwindle Seal): the kit's ch.add decimates in
one pass, and from a fine voxel step (a 12 cm ring at 0.9 mm gives over 100k triangles) that pass
stops far above its target. field_mesh polygonizes with the kit, decimates in several passes,
takes the normals from the field, and add_field_mesh adds the result like ch.add would (the
piece keeps its field, so it casts and receives ambient occlusion)."""

import numpy as np

import sculpt
from sculpt import normalize, polygonize


def field_mesh(f, lo, hi, step, tris):
    import fast_simplification
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    if sculpt.DRAFT:
        step, tris = step * 1.7, int(tris * 0.6)
    pos, tr, _ = polygonize(f, lo, hi, step)
    while len(tr) > tris * 1.1:
        target = max(int(tris), len(tr) // 4)
        pos, tr = fast_simplification.simplify(pos.astype(np.float32), tr.astype(np.int32), target_count=target, agg=5)
        pos, tr = pos.astype(np.float64), tr.astype(np.int64)
        if target == int(tris):
            break
    nrm = normalize(np.stack([f(pos + d) - f(pos - d) for d in np.eye(3) * step], 1))
    return pos, tr, nrm


def add_field_mesh(ch, name, f, lo, hi, step, colour, bones, tris, **kw):
    if sculpt.ONLY and not any(name.startswith(o) for o in sculpt.ONLY):
        return
    ch.add_mesh(name, field_mesh(f, lo, hi, step, tris), colour, bones, **kw)
    pc = ch.pieces[-1]
    pc.f, pc.lo, pc.hi = f, np.asarray(lo, float), np.asarray(hi, float)
