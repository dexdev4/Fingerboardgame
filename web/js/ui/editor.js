// Editor: watch the animation on the 3D mannequin (or the human, cat, dog or skeleton), compare with the source video, tweak it with
// words ("raise the arms 20°, make it loop"), trim the start/end, set smoothing and root motion,
// then export.

import { viewerBackground } from "./theme.js";
import { h, segmented, toast } from "./dom.js";
import { loadTake, saveTake } from "../store/takes_db.js";
import { detectionRate, formatSeconds, peopleCount, personFrames, solveWithSettings } from "../motion/take.js";
import { AVATARS, Viewer } from "../view/viewer.js";
import { getPref, setPref } from "./prefs.js";
import { drawLandmarks } from "../view/overlay.js";
import { EXAMPLES, describeEdit, parsePrompt, personName } from "../motion/prompt.js";
import { BLEND_PARTS, BLEND_RULES, STOCK, STOCK_GROUPS, blendRule, defaultBlend } from "../motion/stock.js";

/** Clean-up switches (take.settings keys → label, hint). See motion/cleanup.js. */
const LOCKS = {
  levelHips: ["Level hips", "Pelvis stays level, keeps its facing"],
  levelShoulders: ["Level shoulders", "Shoulder line stays horizontal"],
  levelHead: ["Level head", "No sideways head tilt"],
  footLock: ["Lock feet", "Planted feet don't slide"],
  humanLimits: ["Human joint limits", "No knee or elbow bending backward, no impossible twists"],
};
/** Clean-up switches that are on unless turned off. */
const ON_BY_DEFAULT = new Set(["footLock", "humanLimits"]);

export function renderEditor(nav, { id }) {
  let take = null;
  let clip = null;
  let viewer = null;
  let playing = true;
  let speed = 1;
  let pos = 0; // frame within the trimmed clip (fractional while playing)
  let raf = 0;
  let last = 0;
  let saveTimer = 0;
  let pipVideo = null;
  let pipCanvas = null;
  let pipBox = null; // the source video beside the 3D view; tap to hide, the "Video" button brings it back
  let people = 1;     // how many people the take follows
  let person = null;  // who tweaks go to: 0, 1, or null for everyone

  const canvas = h("canvas");
  const viewerBox = h("div.viewer", {}, canvas);
  const nameInput = h("input.title", { type: "text", maxLength: 60, onchange: () => {
    take.name = nameInput.value.trim() || take.name;
    persist();
  } });
  const playBtn = h("button.icon", { onclick: () => setPlaying(!playing) }, "⏸");
  const scrub = h("input", { type: "range", min: 0, max: 0, step: 1, value: 0, oninput: () => {
    setPlaying(false);
    pos = +scrub.value;
    showFrame();
  } });
  const time = h("div.time", {}, "0:00.0");
  const panel = h("div.panel");
  const el = h("section.screen", {},
    h("div.bar", {}, h("button.icon", { onclick: () => nav.back() }, "←"), nameInput,
      h("button.primary", { onclick: () => take && nav.go("export", { take, clip }) }, "Export")),
    viewerBox,
    h("div.transport", {}, h("div.row", {}, playBtn, scrub, time)),
    panel);

  function setPlaying(p) {
    playing = p;
    playBtn.textContent = p ? "⏸" : "▶";
  }

  function resolve(keepPos = true) {
    const old = clip ? pos / Math.max(1, clip.frameCount - 1) : 0;
    clip = solveWithSettings(take);
    viewer.setClip(clip);
    scrub.max = Math.max(0, clip.frameCount - 1);
    pos = keepPos ? old * Math.max(0, clip.frameCount - 1) : 0;
    showFrame();
  }

  function showFrame() {
    if (!clip || !clip.frameCount) return;
    const f = Math.min(clip.frameCount - 1, Math.floor(pos));
    viewer.setFrame(f);
    scrub.value = f;
    time.textContent = `${formatSeconds(f / clip.fps)} / ${formatSeconds((clip.frameCount - 1) / clip.fps)}`;
    if (pipVideo && pipVideo.readyState >= 1 && !pipBox.hidden) {
      const src = Math.min(take.frames.length - 1, take.settings.start + Math.round(clip.source?.[f] ?? f));
      const t = src / take.fps;
      if (!playing || Math.abs(pipVideo.currentTime - t) > 0.25) pipVideo.currentTime = Math.min(t, pipVideo.duration || t);
      const w = (pipCanvas.width = pipCanvas.clientWidth);
      const hh = (pipCanvas.height = pipCanvas.clientHeight);
      const ctx = pipCanvas.getContext("2d");
      ctx.clearRect(0, 0, w, hh);
      for (let i = 0; i < people; i++) {
        const fr = personFrames(take, i)[src];
        if (fr?.image) drawLandmarks(ctx, fr.image, fr.vis, w, hh, { lineWidth: 2, label: people > 1 ? i + 1 : null, alpha: person === null || person === i ? 1 : 0.45 });
      }
    }
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    if (!playing || !clip || clip.frameCount < 2) return;
    pos += dt * clip.fps * speed;
    if (pos > clip.frameCount - 1) pos = 0;
    showFrame();
  }

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveTake(take).catch((e) => console.error(e)), 400);
  }

  // ---- tweak with words -----------------------------------------------------------------------
  const history = []; // settings snapshots for Undo
  const promptInput = h("input", { type: "text", maxLength: 300, enterKeyHint: "go", autocomplete: "off",
    placeholder: "e.g. raise the arms 20°, then “more” or “the other way”", onkeydown: (e) => e.key === "Enter" && applyPrompt(promptInput.value) });
  const reply = h("div.reply.small");
  const tweakList = h("div.tweaks");
  const personPick = h("div.person-pick");
  const promptBox = h("div.promptbox", {},
    h("h2", {}, "Tweak with words"),
    personPick,
    h("div.prompt-row", {}, promptInput, h("button.primary", { onclick: () => applyPrompt(promptInput.value) }, "Apply")),
    reply,
    tweakList,
    h("div.chips", {}, ...EXAMPLES.map((ex) => h("button.chip", { onclick: () => applyPrompt(ex) }, ex))));

  const snapshot = () => history.push(JSON.stringify(take.settings));

  /** Two people: which one the tweaks (and the blend) go to; the viewer rings them. */
  function renderPersonPick() {
    if (people < 2) {
      personPick.replaceChildren();
      return;
    }
    const key = person === null ? "all" : String(person);
    personPick.replaceChildren(h("div.kv", {}, h("span.small.dim", {}, "Tweaks go to")),
      segmented([["all", "Both"], ...Array.from({ length: people }, (_, i) => [String(i), `Person ${i + 1}`])], key, (v) => {
        selectPerson(v === "all" ? null : +v);
        buildPanel();
      }));
  }

  function selectPerson(p) {
    person = p;
    viewer?.setHighlight(p);
    renderPersonPick();
    showFrame();
  }
  function say(text, warn = false) {
    reply.textContent = text;
    reply.classList.toggle("warn", warn);
  }

  function applyPrompt(text) {
    if (!take || !text.trim()) return;
    const s = take.settings;
    // The parser sees the tweaks already applied and the clip's length, so follow-ups like
    // "more", "the other arm too", "remove the loop" or "make it 3 seconds long" work.
    const r = parsePrompt(text, { edits: s.edits || [], duration: clip ? (clip.frameCount - 1) / clip.fps : 0, people, person });
    const done = [];
    let changed = false;
    if (people > 1 && r.person !== undefined && r.person !== person) {
      // "person 2 …" selects that person for the follow-ups.
      selectPerson(r.person);
      changed = true;
    }
    if (r.action === "undo") {
      if (history.length) {
        take.settings = JSON.parse(history.pop());
        done.push("Undid the last change");
        changed = true;
      } else done.push("Nothing to undo");
    } else if (r.action === "reset") {
      snapshot();
      s.edits = [];
      done.push("Removed all tweaks");
      changed = true;
    }
    const st = r.settings;
    const lockKeys = Object.keys(LOCKS).filter((k) => st[k] !== undefined);
    const blendAsked = st.blend !== undefined;
    if (r.editsChanged || st.smoothing || st.root || st.visibleOnly !== undefined || lockKeys.length || blendAsked) {
      if (r.action !== "reset") snapshot();
      if (r.editsChanged) s.edits = r.edits;
      done.push(...r.done);
      if (st.smoothing) {
        const v = st.smoothing.value ?? s.smoothing + st.smoothing.delta;
        s.smoothing = Math.round(Math.max(0, Math.min(1, v)) * 20) / 20;
        done.push(`Smoothing: ${smoothText(s.smoothing)}`);
      }
      if (st.visibleOnly !== undefined) {
        s.visibleOnly = st.visibleOnly;
        done.push(st.visibleOnly ? "Parts out of view are kept still" : "Parts out of view are guessed");
      }
      if (st.root) {
        s.root = st.root;
        done.push(st.root === "track" ? "Movement: follows the person" : "Movement: in place");
      }
      if (blendAsked) {
        if (take.stock) done.push("(blending is for video captures: this take is already a stock animation)");
        else if (st.blend) {
          s.blend = st.blend;
          done.push(`Blended with ${STOCK[st.blend.stock].label}${people > 1 ? ` (${personName(st.blend.who)})` : ""}: ${BLEND_RULES[blendRule(st.blend.stock)].text}`);
        } else {
          s.blend = null;
          done.push("Whole body from the video again");
        }
      }
      for (const k of lockKeys) {
        s[k] = st[k];
        done.push(`${LOCKS[k][0]}: ${st[k] ? "on" : "off"}`);
        if (k === "footLock" && st[k] && s.root !== "track") done.push("(feet are locked when Movement is set to Follow movement)");
      }
      changed = true;
    }
    const lines = [];
    if (done.length) lines.push(`✓ ${done.join(" · ")}`);
    if (r.unknown.length) lines.push(`Didn't understand “${r.unknown.join("”, “")}”.`);
    lines.push(...r.notes);
    if (r.unknown.length && !r.notes.length) lines.push(`Try things like “${EXAMPLES[0]}”, “the arms are too low” or “make it look tired”. Type “help” for more.`);
    say(lines.join("\n"), r.unknown.length > 0 && !changed);
    if (changed) {
      promptInput.value = "";
      resolve(true);
      buildPanel();
      persist();
    }
  }

  function renderTweaks() {
    const edits = take.settings.edits || [];
    tweakList.replaceChildren(...(edits.length ? [
      h("div.kv", {}, h("span", {}, `${edits.length} tweak${edits.length > 1 ? "s" : ""} · used in exports`),
        h("span", { style: { whiteSpace: "nowrap" } }, history.length ? h("button.link", { onclick: () => applyPrompt("undo") }, "Undo") : null,
          h("button.link", { onclick: () => applyPrompt("reset") }, "Clear"))),
      ...edits.map((e, i) => h("div.tweak", {}, h("span", {}, describeEdit(e)),
        h("button.link", { "aria-label": `Remove ${describeEdit(e)}`, onclick: () => {
          snapshot();
          take.settings.edits = edits.filter((_, j) => j !== i);
          say(`Removed “${describeEdit(e)}”`);
          resolve(true);
          buildPanel();
          persist();
        } }, "✕"))),
    ] : history.length ? [h("div.kv", {}, h("span", {}, "No tweaks"), h("button.link", { onclick: () => applyPrompt("undo") }, "Undo"))] : []));
  }

  function buildPanel() {
    renderTweaks();
    renderPersonPick();
    const s = take.settings;
    const stock = !!take.stock;
    const n = take.frames.length;
    const startLabel = h("span");
    const endLabel = h("span");
    const startIn = h("input", { type: "range", min: 0, max: n - 2, step: 1, value: s.start });
    const endIn = h("input", { type: "range", min: 1, max: n, step: 1, value: s.end ?? n });
    const labels = () => {
      startLabel.textContent = formatSeconds(s.start / take.fps);
      endLabel.textContent = formatSeconds((s.end ?? n) / take.fps);
    };
    startIn.oninput = () => {
      s.start = Math.min(+startIn.value, (s.end ?? n) - 2);
      startIn.value = s.start;
      labels();
    };
    endIn.oninput = () => {
      s.end = Math.max(+endIn.value, s.start + 2);
      endIn.value = s.end;
      labels();
    };
    startIn.onchange = endIn.onchange = () => {
      resolve(false);
      persist();
    };
    const smoothLabel = h("span", {}, smoothText(s.smoothing));
    const smoothIn = h("input", { type: "range", min: 0, max: 1, step: 0.05, value: s.smoothing,
      oninput: () => (smoothLabel.textContent = smoothText(+smoothIn.value)),
      onchange: () => {
        s.smoothing = +smoothIn.value;
        resolve();
        persist();
      } });
    labels();
    const rate = detectionRate(take);
    const rates = Array.from({ length: people }, (_, i) => detectionRate(take, i));
    const stats = (i) => (people > 1 ? clip?.people?.[i]?.stats : clip?.stats);
    panel.replaceChildren(...[
      promptBox,
      h("h2", {}, "Trim"),
      h("div.kv", {}, h("span", {}, "Start"), startLabel), startIn,
      h("div.kv", {}, h("span", {}, "End"), endLabel), endIn,
      ...(stock ? [] : [h("h2", {}, "Smoothing"),
        h("div.kv", {}, h("span", {}, "Less jitter vs. more detail"), smoothLabel), smoothIn]),
      h("h2", {}, "Movement"),
      segmented([["inplace", "In place"], ["track", "Follow movement"]], s.root, (v) => {
        s.root = v;
        resolve();
        buildPanel();
        persist();
      }),
      h("p.dim.small", {}, stock ? (s.root === "track"
        ? "Walks and runs travel forward at the speed of their steps."
        : "The character stays on the spot (best for game loops: the engine moves it).") : s.root === "track"
        ? "The character travels and jumps like the person did: across the picture, toward and away from the camera, and up for jumps."
        : "The character stays on the spot with its feet on the floor (best for loops and game moves)."),
      h("h2", {}, "Clean-up"),
      ...Object.entries(LOCKS).filter(([k]) => !(stock && k === "footLock")).map(([k, [label, hint]]) => {
        const on = ON_BY_DEFAULT.has(k) ? s[k] !== false : !!s[k];
        const disabled = k === "footLock" && s.root !== "track";
        return h(`label.switch${disabled ? ".disabled" : ""}`, { title: hint },
          h("span", {}, h("b", {}, label), h("small.dim", {}, disabled ? "Used with Follow movement" : hint)),
          h("input", { type: "checkbox", checked: on, disabled, "aria-label": label, onchange: (e) => {
            snapshot();
            s[k] = e.target.checked;
            resolve(true);
            persist();
          } }));
      }),
      ...(stock ? [] : blendSection(s)),
      h("h2", {}, "Playback"),
      segmented([[0.25, "¼×"], [0.5, "½×"], [1, "1×"]], speed, (v) => (speed = v)),
      ...(stock ? [
        h("h2", {}, "Stock animation"),
        h("p.dim.small", {}, `${STOCK[take.stock]?.description || ""} Made in the app, not captured: tweak it with words, e.g. “raise the arms”, “slower”, “mirror it”.`),
      ] : [
        h("h2", {}, "Body in view"),
        ...(people > 1
          ? Array.from({ length: people }, (_, i) => [h("div.small", { style: { fontWeight: 600, marginTop: "6px" } }, `Person ${i + 1}`), ...bodyInView(stats(i)?.seen)]).flat()
          : bodyInView(clip?.stats?.seen)),
        segmented([["still", "Keep hidden parts still"], ["guess", "Guess them"]], s.visibleOnly === false ? "guess" : "still", (v) => {
          snapshot();
          s.visibleOnly = v === "still";
          resolve();
          buildPanel();
          persist();
        }),
        h("p.dim.small", {}, s.visibleOnly === false
          ? "Parts the camera couldn't see follow the detector's guess (can be wrong or jittery)."
          : "Only what the camera saw is animated. Parts out of view stand relaxed (legs straight, arms at the sides, head level)."),
        h("h2", {}, "Capture"),
        ...(people > 1
          ? rates.map((r, i) => h("div.kv", {}, h("span", {}, `Person ${i + 1} found`), h("span", { style: { color: r < 0.8 ? "var(--accent)" : "var(--ok)" } }, `${Math.round(r * 100)}% of frames`)))
          : [h("div.kv", {}, h("span", {}, "Person found"), h("span", { style: { color: rate < 0.8 ? "var(--accent)" : "var(--ok)" } }, `${Math.round(rate * 100)}% of frames`))]),
        h("div.kv", {}, h("span", {}, "Frames"), h("span", {}, `${n} at ${take.fps} fps`)),
        h("div.kv", {}, h("span", {}, "Longest gap filled"), h("span", {}, `${Math.max(...Array.from({ length: people }, (_, i) => stats(i)?.longestGap ?? 0))} frames`)),
        Math.min(...rates) < 0.8 ? h("p.small", { style: { color: "var(--accent)" } }, people > 1
          ? "Someone was out of view (or hidden behind the other person) for part of the video; those stretches are filled in and may look smooth or floaty."
          : "Some frames had no person in view; those parts are filled in and may look smooth or floaty. Trim them off if they look wrong.") : null,
      ]),
    ].filter(Boolean));
  }

  /** "Blend with a stock animation": a stock pose or loop under the capture, chosen parts from each. */
  function blendSection(s) {
    const b = s.blend?.stock ? s.blend : null;
    const forWho = (blend) => (blend && people > 1 && person !== null ? { ...blend, who: person } : blend);
    const select = h("select.blend-select", { "aria-label": "Stock animation to blend with", onchange: () => {
      snapshot();
      s.blend = forWho(select.value ? defaultBlend(select.value) : null);
      resolve(true);
      buildPanel();
      persist();
    } },
    h("option", { value: "" }, "None: the whole body from the video"),
    ...STOCK_GROUPS.map((g) => h("optgroup", { label: g }, ...Object.entries(STOCK).filter(([, d]) => d.group === g)
      .map(([k, d]) => h("option", { value: k, selected: b?.stock === k }, d.label)))));
    const out = [h("h2", {}, "Blend with a stock animation"), select];
    if (!b) {
      out.push(h("p.dim.small", {}, "Put your capture on top of a stock pose or loop, e.g. sitting: the seated legs stay while your video moves the torso, arms and head."));
      return out;
    }
    const parts = new Set(b.parts || defaultBlend(b.stock).parts);
    out.push(h("p.dim.small", {}, `${people > 1 ? `For ${personName(b.who)}: ` : ""}${STOCK[b.stock].label} ${BLEND_RULES[blendRule(b.stock)].text}. Tap a part to switch where it comes from.`),
      h("div.blend-parts", {}, ...Object.entries(BLEND_PARTS).map(([key, part]) => {
        const fromStock = parts.has(key);
        return h(`button.chip.blend-part${fromStock ? ".stock" : ""}`, { type: "button", "aria-pressed": String(fromStock), title: fromStock ? "From the stock animation" : "From your video",
          onclick: () => {
            snapshot();
            if (fromStock) parts.delete(key);
            else parts.add(key);
            s.blend = { stock: b.stock, parts: Object.keys(BLEND_PARTS).filter((k) => parts.has(k)), ...(Number.isInteger(b.who) ? { who: b.who } : {}) };
            resolve(true);
            buildPanel();
            persist();
          } }, h("b", {}, part.label), h("small", {}, fromStock ? "stock" : "video"));
      })));
    return out;
  }

  /** "In view: head, torso, arms" / "Out of view: legs, feet" rows from the share of frames each part was seen. */
  function bodyInView(seen) {
    if (!seen) return [];
    const groups = [["head", "head"], ["torso", "torso"], ["hips", "hips"], ["arms", "leftArm", "rightArm"], ["hands", "leftHand", "rightHand"],
      ["legs", "leftLeg", "rightLeg"], ["feet", "leftFoot", "rightFoot"]];
    const singular = { arms: "arm", hands: "hand", legs: "leg", feet: "foot" };
    const kind = (v) => (v >= 0.9 ? "in" : v <= 0.1 ? "out" : "part");
    const lists = { in: [], part: [], out: [] };
    const pct = (v) => ` (${Math.round(v * 100)}%)`;
    for (const [name, a, b] of groups) {
      if (seen[a] === undefined) continue;
      if (!b || kind(seen[a]) === kind(seen[b])) {
        const v = b ? (seen[a] + seen[b]) / 2 : seen[a];
        lists[kind(v)].push(name + (kind(v) === "part" ? pct(v) : ""));
      } else {
        for (const [side, key] of [["left", a], ["right", b]]) lists[kind(seen[key])].push(`${side} ${singular[name]}${kind(seen[key]) === "part" ? pct(seen[key]) : ""}`);
      }
    }
    const row = (label, items, color) => (items.length ? h("div.kv", {}, h("span", {}, label), h("span", { style: { color, textAlign: "right" } }, items.join(", "))) : null);
    return [row("In view", lists.in, "var(--ok)"), row("Partly in view", lists.part, "var(--text)"), row("Out of view", lists.out, "var(--accent)")];
  }

  const smoothText = (v) => (v === 0 ? "Raw" : v < 0.35 ? "Light" : v < 0.7 ? "Medium" : "Strong");

  loadTake(id).then((t) => {
    if (!t) {
      toast("That take couldn't be loaded.");
      nav.back();
      return;
    }
    take = t;
    people = peopleCount(t);
    nameInput.value = t.name;
    let avatar = getPref("avatar", "mannequin");
    if (!AVATARS[avatar]) avatar = "mannequin";
    viewer = new Viewer(canvas, { avatar, background: viewerBackground() });
    const pick = h("div.avatar-pick", { role: "group", "aria-label": "Character" });
    const renderPick = () => pick.replaceChildren(...Object.entries(AVATARS).map(([k, v]) => h(`button.chip${k === avatar ? ".on" : ""}`, {
      type: "button",
      "aria-pressed": String(k === avatar),
      onclick: () => {
        avatar = k;
        setPref("avatar", k);
        viewer.setAvatar(k);
        renderPick();
      },
    }, v.label)));
    renderPick();
    viewerBox.append(pick);
    if (t.video) {
      pipVideo = h("video", { muted: true, playsInline: true, src: URL.createObjectURL(t.video) });
      pipCanvas = h("canvas");
      pipBox = h("div.pip", { role: "button", "aria-label": "Hide the video", title: "Tap to hide the video", onclick: () => showPip(false) },
        pipVideo, pipCanvas, h("span.pip-x", { "aria-hidden": "true" }, "✕"));
      const pipButton = h("button.chip.pip-show", { type: "button", "aria-label": "Show the video", onclick: () => showPip(true) }, "▶ Video");
      const showPip = (on) => {
        pipBox.hidden = !on;
        pipButton.hidden = on;
        setPref("pip", on ? "shown" : "hidden"); // remembered on this device
        if (on) showFrame();
      };
      viewerBox.append(pipBox, pipButton);
      showPip(getPref("pip", "shown") !== "hidden");
    }
    resolve(false);
    buildPanel();
    raf = requestAnimationFrame(loop);
  }).catch((e) => {
    // Never leave a blank editor: say what happened.
    console.error(e);
    panel.replaceChildren(h("h2", {}, "This take couldn't be opened"),
      h("p.dim.small", {}, `${e.message}. Try recording again with your whole body in view.`));
  });

  return {
    el,
    onShow() {
      viewer?.resize();
    },
    destroy() {
      cancelAnimationFrame(raf);
      viewer?.dispose();
      if (pipVideo) URL.revokeObjectURL(pipVideo.src);
    },
  };
}
