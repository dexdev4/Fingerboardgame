// FBX export (binary 7.4) for Unreal Engine and Unity: the rig as LimbNode bones, the mannequin
// as a skinned mesh (Skin + one Cluster per bone, with a BindPose), and the take as an animation
// stack with Lcl Rotation curves on every bone and Lcl Translation on the Hips.
//
// Scene conventions: Y up, character facing +Z, right-handed; units CENTIMETRES
// (UnitScaleFactor 1) — Unreal's native unit; Unity and Blender convert on import.
// Rotations: Euler XYZ (FBX eEulerXYZ, i.e. R = Rz·Ry·Rx), degrees, linear keys.
// A clip with two people (clip.people) gets two rigs and two mannequins, their names prefixed
// "Person1_" and "Person2_", animated in one take.

import { BONES, PARENT_INDEX, REST_POSITIONS } from "../motion/skeleton.js";
import { CREATION_TIME, FILE_ID, FbxNode, P, writeFBX } from "./fbx_binary.js";
import { PERSON_COLOURS, buildMannequin } from "./mannequin.js";
import { eulerCurves, safeName, scenePeople } from "./clip.js";

const CM = 100;
/** FBX time units per second. */
export const KTIME_PER_SECOND = 46186158000n;
/** FBX time of frame f at a whole-number frame rate (exact: 46186158000 divides by 24/25/30/50/60). */
const ktimeFrame = (f, fps) => (BigInt(f) * KTIME_PER_SECOND) / BigInt(Math.round(fps));
/** Linear interpolation flag for animation keys (FbxAnimCurveDef::eInterpolationLinear). */
const KEY_LINEAR = 0x04;
/** Default key attribute data: slopes 0, default weights (0.3333/0.3333 packed), velocity 0. */
const KEY_ATTR_WEIGHTS_BITS = 218434821;

const nm = (name, cls) => `${name}\u0000\u0001${cls}`;

/** Properties70 "P" entry. */
function prop(parent, name, type, label, flags, ...values) {
  parent.add("P", [P.str(name), P.str(type), P.str(label), P.str(flags), ...values]);
}

/**
 * Export a solved clip as FBX bytes.
 * @param {object} clip  solver output (may have 0 frames: then the rig/mesh only); with clip.people, everyone
 * @param {object} opts  { name, mesh (default true), color [r,g,b] 0..1 }
 */
export function exportFBX(clip, opts = {}) {
  const takeName = safeName(opts.name);
  const color = opts.color || [0.85, 0.55, 0.25];
  let nextId = 1000000;
  const id = () => nextId++;
  const conns = []; // [type, child, parent, property?]
  const objects = new FbxNode("Objects");
  const counts = {};
  const count = (type) => (counts[type] = (counts[type] || 0) + 1);

  const cast = scenePeople(clip);
  const several = cast.length > 1;

  // ---- Skeleton: one NodeAttribute + Model (LimbNode) per bone (per person) ---------------
  const rigs = cast.map(({ prefix }) => {
    const boneIds = BONES.map(() => id());
    BONES.forEach(([bone], b) => {
      const name = prefix + bone;
      const attrId = id();
      const attr = objects.add("NodeAttribute", [P.long(attrId), P.str(nm(name, "NodeAttribute")), P.str("LimbNode")]);
      const ap = attr.add("Properties70");
      prop(ap, "Size", "double", "Number", "", P.double(10));
      attr.add("TypeFlags", [P.str("Skeleton")]);
      count("NodeAttribute");

      const model = objects.add("Model", [P.long(boneIds[b]), P.str(nm(name, "Model")), P.str("LimbNode")]);
      model.add("Version", [P.int(232)]);
      const mp = model.add("Properties70");
      const parent = PARENT_INDEX[b];
      const rel = parent < 0 ? REST_POSITIONS[b] : REST_POSITIONS[b].map((v, i) => v - REST_POSITIONS[parent][i]);
      prop(mp, "Lcl Translation", "Lcl Translation", "", "A", ...rel.map((v) => P.double(v * CM)));
      prop(mp, "Lcl Rotation", "Lcl Rotation", "", "A", P.double(0), P.double(0), P.double(0));
      prop(mp, "Lcl Scaling", "Lcl Scaling", "", "A", P.double(1), P.double(1), P.double(1));
      prop(mp, "DefaultAttributeIndex", "int", "Integer", "", P.int(0));
      prop(mp, "InheritType", "enum", "", "", P.int(1));
      model.add("MultiLayer", [P.int(0)]);
      model.add("MultiTake", [P.int(0)]);
      model.add("Shading", [P.bool(true)]);
      model.add("Culling", [P.str("CullingOff")]);
      count("Model");
      conns.push(["OO", attrId, boneIds[b]]);
      conns.push(["OO", boneIds[b], parent < 0 ? 0 : boneIds[parent]]);
    });
    return boneIds;
  });

  // ---- Mannequin mesh, skin and bind pose ---------------------------------------------------
  if (opts.mesh !== false) {
    const m = buildMannequin();
    cast.forEach(({ prefix, index }, p) => {
      const boneIds = rigs[p];
      const tint = several ? PERSON_COLOURS[index] : null;
      const geomId = id();
      const meshId = id();
      const matId = id();
      const skinId = id();
      const geom = objects.add("Geometry", [P.long(geomId), P.str(nm(`${prefix}Mannequin`, "Geometry")), P.str("Mesh")]);
      geom.add("Properties70");
      geom.add("GeometryVersion", [P.int(124)]);
      geom.add("Vertices", [P.doubles(m.positions.map((v) => v * CM))]);
      const pvi = [];
      const normals = [];
      for (let t = 0; t < m.indices.length; t += 3) {
        const tri = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
        pvi.push(tri[0], tri[1], -(tri[2] + 1)); // last index of a polygon is stored as −(i+1)
        for (const v of tri) normals.push(m.normals[v * 3], m.normals[v * 3 + 1], m.normals[v * 3 + 2]);
      }
      geom.add("PolygonVertexIndex", [P.ints(pvi)]);
      const ln = geom.add("LayerElementNormal", [P.int(0)]);
      ln.add("Version", [P.int(101)]);
      ln.add("Name", [P.str("")]);
      ln.add("MappingInformationType", [P.str("ByPolygonVertex")]);
      ln.add("ReferenceInformationType", [P.str("Direct")]);
      ln.add("Normals", [P.doubles(normals)]);
      const lm = geom.add("LayerElementMaterial", [P.int(0)]);
      lm.add("Version", [P.int(101)]);
      lm.add("Name", [P.str("")]);
      // One material slot per polygon (shell, joints, accent).
      const polyMat = [];
      for (const g of m.groups) for (let t = 0; t < g.count; t += 3) polyMat.push(g.material);
      lm.add("MappingInformationType", [P.str("ByPolygon")]);
      lm.add("ReferenceInformationType", [P.str("IndexToDirect")]);
      lm.add("Materials", [P.ints(polyMat)]);
      const layer = geom.add("Layer", [P.int(0)]);
      layer.add("Version", [P.int(100)]);
      const le1 = layer.add("LayerElement");
      le1.add("Type", [P.str("LayerElementNormal")]);
      le1.add("TypedIndex", [P.int(0)]);
      const le2 = layer.add("LayerElement");
      le2.add("Type", [P.str("LayerElementMaterial")]);
      le2.add("TypedIndex", [P.int(0)]);
      count("Geometry");

      const mesh = objects.add("Model", [P.long(meshId), P.str(nm(`${prefix}Mannequin`, "Model")), P.str("Mesh")]);
      mesh.add("Version", [P.int(232)]);
      const mp = mesh.add("Properties70");
      prop(mp, "DefaultAttributeIndex", "int", "Integer", "", P.int(0));
      prop(mp, "InheritType", "enum", "", "", P.int(1));
      mesh.add("MultiLayer", [P.int(0)]);
      mesh.add("MultiTake", [P.int(0)]);
      mesh.add("Shading", [P.bool(true)]);
      mesh.add("Culling", [P.str("CullingOff")]);
      count("Model");

      const matIds = m.materials.map((mt, i) => {
        const mid = i === 0 ? matId : id();
        const mat = objects.add("Material", [P.long(mid), P.str(nm(`${prefix}Mannequin_${mt.name}`, "Material")), P.str("")]);
        mat.add("Version", [P.int(102)]);
        mat.add("ShadingModel", [P.str("Phong")]);
        mat.add("MultiLayer", [P.int(0)]);
        const matp = mat.add("Properties70");
        const c = i === 0 && opts.color ? color : (i === 0 ? tint?.shell : i === 1 ? tint?.joints : null) || mt.color;
        prop(matp, "DiffuseColor", "Color", "", "A", ...c.map((v) => P.double(v)));
        prop(matp, "DiffuseFactor", "Number", "", "A", P.double(1));
        prop(matp, "SpecularColor", "Color", "", "A", ...[0.25, 0.25, 0.25].map((v) => P.double(v)));
        prop(matp, "Shininess", "Number", "", "A", P.double(Math.round((1 - mt.roughness) * 60)));
        count("Material");
        return mid;
      });

      // Materials connect to the mesh model in slot order.
      conns.push(["OO", meshId, 0], ["OO", geomId, meshId], ...matIds.map((mid) => ["OO", mid, meshId]));

      const skin = objects.add("Deformer", [P.long(skinId), P.str(nm(`${prefix}Skin`, "Deformer")), P.str("Skin")]);
      skin.add("Version", [P.int(101)]);
      skin.add("Link_DeformAcuracy", [P.double(50)]);
      count("Deformer");
      conns.push(["OO", skinId, geomId]);
      // One cluster per bone that owns vertices. Rest world transforms are translations only, so
      // TransformLink (the bone's bind matrix) translates to the joint and Transform undoes it.
      const translate = (p) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p[0], p[1], p[2], 1];
      BONES.forEach(([bone], b) => {
        const name = prefix + bone;
        const verts = [];
        m.joints.forEach((j, v) => j === b && verts.push(v));
        if (!verts.length) return;
        const cid = id();
        const cl = objects.add("Deformer", [P.long(cid), P.str(nm(name, "SubDeformer")), P.str("Cluster")]);
        cl.add("Version", [P.int(100)]);
        cl.add("UserData", [P.str(""), P.str("")]);
        cl.add("Indexes", [P.ints(verts)]);
        cl.add("Weights", [P.doubles(verts.map(() => 1))]);
        const rp = REST_POSITIONS[b].map((v) => v * CM);
        cl.add("Transform", [P.doubles(translate(rp.map((v) => -v)))]);
        cl.add("TransformLink", [P.doubles(translate(rp))]);
        count("Deformer");
        conns.push(["OO", cid, skinId], ["OO", boneIds[b], cid]);
      });
      const pose = objects.add("Pose", [P.long(id()), P.str(nm(`${prefix}BindPose`, "Pose")), P.str("BindPose")]);
      pose.add("Type", [P.str("BindPose")]);
      pose.add("Version", [P.int(100)]);
      pose.add("NbPoseNodes", [P.int(BONES.length + 1)]);
      const pn = pose.add("PoseNode");
      pn.add("Node", [P.long(meshId)]);
      pn.add("Matrix", [P.doubles(translate([0, 0, 0]))]);
      BONES.forEach((_, b) => {
        const n = pose.add("PoseNode");
        n.add("Node", [P.long(boneIds[b])]);
        n.add("Matrix", [P.doubles(translate(REST_POSITIONS[b].map((v) => v * CM)))]);
      });
      count("Pose");
    });
  }

  // ---- Animation ---------------------------------------------------------------------------
  const frames = Math.min(...cast.map((c) => c.clip.frameCount));
  const stop = ktimeFrame(Math.max(0, frames - 1), clip.fps || 30);
  if (frames > 0) {
    const stackId = id();
    const layerId = id();
    const stack = objects.add("AnimationStack", [P.long(stackId), P.str(nm(takeName, "AnimStack")), P.str("")]);
    const sp = stack.add("Properties70");
    prop(sp, "LocalStop", "KTime", "Time", "", P.long(stop));
    prop(sp, "ReferenceStop", "KTime", "Time", "", P.long(stop));
    objects.add("AnimationLayer", [P.long(layerId), P.str(nm("BaseLayer", "AnimLayer")), P.str("")]);
    count("AnimationStack");
    count("AnimationLayer");
    conns.push(["OO", layerId, stackId]);

    const times = [];
    for (let f = 0; f < frames; f++) times.push(ktimeFrame(f, clip.fps));
    const curve = (values, nodeId, axis) => {
      const cid = id();
      const c = objects.add("AnimationCurve", [P.long(cid), P.str(nm("", "AnimCurve")), P.str("")]);
      c.add("Default", [P.double(values[0])]);
      c.add("KeyVer", [P.int(4008)]);
      c.add("KeyTime", [P.longs(times)]);
      c.add("KeyValueFloat", [P.floats(values)]);
      c.add("KeyAttrFlags", [P.ints([KEY_LINEAR])]);
      const attr = new Float32Array(4);
      new DataView(attr.buffer).setInt32(8, KEY_ATTR_WEIGHTS_BITS, true);
      c.add("KeyAttrDataFloat", [{ t: "f", v: attr }]);
      c.add("KeyAttrRefCount", [P.ints([frames])]);
      count("AnimationCurve");
      conns.push(["OP", cid, nodeId, `d|${axis}`]);
    };
    const curveNode = (label, values, boneId, property) => {
      const nid = id();
      const n = objects.add("AnimationCurveNode", [P.long(nid), P.str(nm(label, "AnimCurveNode")), P.str("")]);
      const np = n.add("Properties70");
      ["X", "Y", "Z"].forEach((a, i) => prop(np, `d|${a}`, "Number", "", "A", P.double(values[0][i])));
      count("AnimationCurveNode");
      conns.push(["OO", nid, layerId], ["OP", nid, boneId, property]);
      ["X", "Y", "Z"].forEach((a, i) => curve(values.map((v) => v[i]), nid, a));
    };
    cast.forEach(({ clip: c }, p) => {
      const cc = c.frameCount === frames ? c : { ...c, frameCount: frames, local: c.local.slice(0, frames), root: c.root.slice(0, frames) };
      const euler = eulerCurves(cc, "ZYX");
      BONES.forEach((_, b) => curveNode("R", euler[b], rigs[p][b], "Lcl Rotation"));
      curveNode("T", cc.root.map((r) => r.map((v) => v * CM)), rigs[p][0], "Lcl Translation");
    });
  }

  // ---- Assemble the file -------------------------------------------------------------------
  const header = new FbxNode("FBXHeaderExtension");
  header.add("FBXHeaderVersion", [P.int(1003)]);
  header.add("FBXVersion", [P.int(7400)]);
  header.add("EncryptionType", [P.int(0)]);
  const ts = header.add("CreationTimeStamp");
  [["Version", 1000], ["Year", 1970], ["Month", 1], ["Day", 1], ["Hour", 10], ["Minute", 0], ["Second", 0], ["Millisecond", 0]]
    .forEach(([k, v]) => ts.add(k, [P.int(v)]));
  header.add("Creator", [P.str("PocketMocap")]);

  const fps = clip.fps || 30;
  const global = new FbxNode("GlobalSettings");
  global.add("Version", [P.int(1000)]);
  const gp = global.add("Properties70");
  prop(gp, "UpAxis", "int", "Integer", "", P.int(1));
  prop(gp, "UpAxisSign", "int", "Integer", "", P.int(1));
  prop(gp, "FrontAxis", "int", "Integer", "", P.int(2));
  prop(gp, "FrontAxisSign", "int", "Integer", "", P.int(1));
  prop(gp, "CoordAxis", "int", "Integer", "", P.int(0));
  prop(gp, "CoordAxisSign", "int", "Integer", "", P.int(1));
  prop(gp, "OriginalUpAxis", "int", "Integer", "", P.int(1));
  prop(gp, "OriginalUpAxisSign", "int", "Integer", "", P.int(1));
  prop(gp, "UnitScaleFactor", "double", "Number", "", P.double(1));
  prop(gp, "OriginalUnitScaleFactor", "double", "Number", "", P.double(1));
  prop(gp, "AmbientColor", "ColorRGB", "Color", "", P.double(0), P.double(0), P.double(0));
  prop(gp, "DefaultCamera", "KString", "", "", P.str("Producer Perspective"));
  prop(gp, "TimeMode", "enum", "", "", P.int(14)); // custom frame rate
  prop(gp, "TimeProtocol", "enum", "", "", P.int(2));
  prop(gp, "SnapOnFrameMode", "enum", "", "", P.int(0));
  prop(gp, "TimeSpanStart", "KTime", "Time", "", P.long(0n));
  prop(gp, "TimeSpanStop", "KTime", "Time", "", P.long(stop));
  prop(gp, "CustomFrameRate", "double", "Number", "", P.double(fps));

  const docs = new FbxNode("Documents");
  docs.add("Count", [P.int(1)]);
  const doc = docs.add("Document", [P.long(id()), P.str(""), P.str("Scene")]);
  const dp = doc.add("Properties70");
  prop(dp, "SourceObject", "object", "", "");
  prop(dp, "ActiveAnimStackName", "KString", "", "", P.str(frames > 0 ? takeName : ""));
  doc.add("RootNode", [P.long(0n)]);

  const defs = new FbxNode("Definitions");
  defs.add("Version", [P.int(100)]);
  const total = Object.values(counts).reduce((a, b) => a + b, 1);
  defs.add("Count", [P.int(total)]);
  defs.add("ObjectType", [P.str("GlobalSettings")], [new FbxNode("Count", [P.int(1)])]);
  for (const [type, n] of Object.entries(counts)) defs.add("ObjectType", [P.str(type)], [new FbxNode("Count", [P.int(n)])]);

  const connections = new FbxNode("Connections");
  for (const [type, child, parent, property] of conns) {
    const props = [P.str(type), P.long(child), P.long(parent)];
    if (property) props.push(P.str(property));
    connections.add("C", props);
  }

  const takes = new FbxNode("Takes");
  takes.add("Current", [P.str(frames > 0 ? takeName : "")]);
  if (frames > 0) {
    const tk = takes.add("Take", [P.str(takeName)]);
    tk.add("FileName", [P.str(`${takeName}.tak`)]);
    tk.add("LocalTime", [P.long(0n), P.long(stop)]);
    tk.add("ReferenceTime", [P.long(0n), P.long(stop)]);
  }

  return writeFBX([
    header,
    new FbxNode("FileId", [P.raw(FILE_ID)]),
    new FbxNode("CreationTime", [P.str(CREATION_TIME)]),
    new FbxNode("Creator", [P.str("PocketMocap")]),
    global,
    docs,
    new FbxNode("References"),
    defs,
    objects,
    connections,
    takes,
  ]);
}
