// The layers over everything else: the loading lantern (its glow fills a crooked bar as the
// stage and the cast load), the notice shown when the picture is lost (WebGL context loss) or
// the device cannot draw at all, and the curtain (two torn paper flats that slide together)
// that closes when a screen change has to move everyone at once. The loading markup is in
// index.html so it shows before any script has run.

/**
 * The loading overlay (#loading in index.html).
 * @param {HTMLElement} el
 */
export function createLoading(el) {
  const bar = el.querySelector(".bar span"), label = el.querySelector(".label");
  let shown = 0;
  return {
    /** Set the progress (0..1, never goes backwards) and optionally the line under the bar. */
    progress(p, text) {
      shown = Math.max(shown, Math.min(1, p));
      bar.style.transform = `scaleX(${shown.toFixed(3)})`;
      el.setAttribute("aria-valuenow", String(Math.round(shown * 100)));
      if (text) label.textContent = text;
    },
    /** Fade the overlay out, then take it away (display: none stops its looping animations). */
    done() {
      this.progress(1);
      el.classList.add("gone");
      setTimeout(() => {
        el.hidden = true;
        el.style.display = "none"; // in case a stylesheet ever overrides [hidden]
      }, 700);
    },
    /** Loading failed: say so plainly, and keep the overlay up. */
    fail(title, text) {
      el.classList.add("failed");
      label.textContent = title;
      const p = document.createElement("p");
      p.className = "detail";
      p.textContent = text;
      el.append(p);
    },
  };
}

/**
 * The notice (#notice): a short message over a dimmed screen, e.g. while the WebGL context is
 * being restored.
 * @param {HTMLElement} el
 */
export function createNotice(el) {
  const title = el.querySelector(".title"), text = el.querySelector(".text");
  return {
    show(heading, body) {
      title.textContent = heading;
      text.textContent = body;
      el.hidden = false;
      document.body.dataset.notice = "1";
    },
    hide() {
      el.hidden = true;
      delete document.body.dataset.notice;
    },
    get visible() {
      return !el.hidden;
    },
  };
}

/**
 * The curtain (.curtain): close(fn) slides the flats together, runs fn while the stage is
 * hidden, then opens again.
 * With `instant` (still pictures, tests that want no waiting) fn runs at once.
 * @param {HTMLElement} el
 */
export function createCurtain(el, { instant = false } = {}) {
  let busy = 0;
  return {
    close(fn, { hold = 0.08 } = {}) {
      if (instant) {
        fn();
        return;
      }
      busy++;
      el.classList.add("down");
      setTimeout(() => {
        try {
          fn();
        } finally {
          setTimeout(() => {
            el.classList.remove("down");
            busy--;
          }, hold * 1000);
        }
      }, 280);
    },
    get busy() {
      return busy > 0;
    },
  };
}
