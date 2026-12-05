// Tiny DOM helpers: element builder, toast messages, confirm dialog.

/** h("button.primary", { onclick }, "Text", child...) — tag with optional .classes / #id. */
export function h(spec, attrs = {}, ...children) {
  const [tagPart, ...rest] = spec.split(/(?=[.#])/);
  const el = document.createElement(tagPart || "div");
  for (const r of rest) {
    if (r[0] === ".") el.classList.add(r.slice(1));
    else if (r[0] === "#") el.id = r.slice(1);
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

let toastTimer = 0;
export function toast(text, ms = 2600) {
  const el = document.getElementById("toast");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

/** A segmented control: options = [[value, label]...]; onChange(value). */
export function segmented(options, value, onChange) {
  const el = h("div.seg");
  const render = () => {
    el.replaceChildren(...options.map(([v, label]) => h(`button${v === value ? ".on" : ""}`, {
      type: "button",
      onclick: () => {
        value = v;
        render();
        onChange(v);
      },
    }, label)));
  };
  render();
  return el;
}

export const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
