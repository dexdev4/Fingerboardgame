#!/usr/bin/env python3
"""Bake the game's characters: game/tools/characters/<key>.py -> game/web/assets/characters/<key>.glb

Each character module has build() returning a sculpt.Character (see characters/dummy.py for the
pattern and game/tools/SCULPTING.md for the kit). Needs numpy, scipy, scikit-image and
fast-simplification.

  python3 game/tools/bake_characters.py [key ...]        every character, or the ones named
  DRAFT=1 ...     coarse and fast, no ambient occlusion; written to assets/characters/draft/
  ONLY=a,b ...    only the pieces whose names start with a or b (implies a draft file)
"""

import importlib
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import sculpt  # noqa: E402

OUT = HERE.parent / "web" / "assets" / "characters"


def bake(key):
    t0 = time.time()
    print("baking", key, "(draft)" if sculpt.DRAFT else "")
    mod = importlib.import_module(f"characters.{key}")
    ch = mod.build()
    ch.bake_ao()
    lo, hi = ch.bounds()
    # Stand the character on the floor: the lowest point of the mesh at y = 0.
    if abs(lo[1]) > 1e-4 and not sculpt.ONLY:
        for pc in ch.pieces:
            pc.pos[:, 1] -= lo[1]
        ch.rig.offs[0][1] -= lo[1]
        ch.rig.J[:, 1] -= lo[1]
        ch.rig.E[:, 1] -= lo[1]
        ch.rig.T[:, 1] -= lo[1]
        if abs(lo[1]) > 0.003:
            print(f"  note: moved {'down' if lo[1] > 0 else 'up'} {abs(lo[1]) * 1000:.0f} mm to stand on the floor")
    info = {"name": key, "version": 1, **getattr(ch, "info", {})}
    draft = sculpt.DRAFT or sculpt.ONLY
    path = OUT / "draft" / f"{key}.glb" if draft else OUT / f"{key}.glb"
    ch.write(path, info)
    lo, hi = ch.bounds()
    print(f"  height {hi[1] - lo[1]:.3f} m, width {hi[0] - lo[0]:.3f} m, depth {hi[2] - lo[2]:.3f} m, hips at {ch.rig.offs[0][1]:.3f} m, "
          f"{len(ch.pieces)} pieces, {time.time() - t0:.0f}s")


def main():
    keys = sys.argv[1:] or sorted(p.stem for p in (HERE / "characters").glob("*.py") if not p.stem.startswith("_") and p.stem != "dummy")
    for key in keys:
        bake(key)


if __name__ == "__main__":
    main()
