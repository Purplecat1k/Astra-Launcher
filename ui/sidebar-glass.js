(() => {
  "use strict";

  const nav = document.querySelector(".sidebar .nav-list");
  const lens = nav?.querySelector(".nav-glass");
  if (!lens) return;
  const buttons = [...nav.querySelectorAll("button[data-page]")];
  if (!buttons.length) return;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // Sample a capsule with a rounded glass rim. Encode the inward ray offset in
  // R/G for feDisplacementMap. The map is shared by all tabs and only rebuilt
  // when the menu's dimensions change, never during an animation frame.
  const map = document.querySelector("#sidebar-refraction feImage");
  let mapSize = "";
  function makeLensMap(width, height) {
    const w = Math.round(width), h = Math.round(height);
    if (!map || !w || !h || mapSize === w + "x" + h ||
        !CSS.supports("backdrop-filter", "url(#sidebar-refraction)")) return;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(w, h);
    const radius = Math.min(w, h) / 2;
    const rim = radius * .58;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x + .5 - clamp(x + .5, radius, w - radius);
        const dy = y + .5 - h / 2;
        const distance = Math.hypot(dx, dy);
        // The normal tilts from 0 to 90 degrees across a circular bevel.
        // Snell's law for air -> glass, n = 1.48.
        const s = clamp(1 - (radius - distance) / rim, 0, 1);
        const bend = Math.asin(s) - Math.asin(s / 1.48);
        const depth = rim * (.33 + .67 * Math.sqrt(1 - s * s));
        const offset = depth * Math.tan(bend) / (distance || 1);
        const i = (y * w + x) * 4;
        image.data[i] = 127.5 - dx * offset * 255 / 20;
        image.data[i + 1] = 127.5 - dy * offset * 255 / 20;
        image.data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    mapSize = w + "x" + h;
    map.setAttribute("href", canvas.toDataURL());
    lens.classList.add("refractive");
  }

  // Exact critically damped spring for a constant target between samples.
  // x'' + 2ω x' + ω²(x - target) = 0. Time in seconds, position in CSS px.
  function spring(initial) {
    return { value: initial, target: initial, speed: 0 };
  }

  function advance(axis, omega, dt) {
    const distance = axis.value - axis.target;
    const momentum = axis.speed + omega * distance;
    const decay = Math.exp(-omega * dt);
    axis.value = axis.target + (distance + momentum * dt) * decay;
    axis.speed = (axis.speed - omega * momentum * dt) * decay;
    if (!reduced.matches && (Math.abs(axis.value - axis.target) > .005 || Math.abs(axis.speed) > .1)) return true;
    axis.value = axis.target;
    axis.speed = 0;
    return false;
  }

  const y = spring(0), x = spring(0), lift = spring(0), light = spring(25);
  let rows = [], baseHeight = 0, drag = null;
  let frame = 0, last = 0, consumeClick = false;

  function draw() {
    const stretch = Math.tanh(Math.abs(y.speed) / 1650);
    const sx = 1 + lift.value * .035 - stretch * .045;
    const sy = 1 + lift.value * .115 + stretch * .31;
    lens.style.transform = `translate3d(${x.value}px,${y.value - baseHeight / 2}px,0) scale(${sx},${sy})`;
    lens.style.setProperty("--light", light.value.toFixed(2) + "%");
  }

  function tick(now) {
    const dt = Math.max(0, (now - last) / 1000);
    last = now;
    const sliding = advance(y, drag?.moved ? 54 : 27, dt);
    const leaning = advance(x, 34, dt);
    const pressing = advance(lift, 30, dt);
    const shining = advance(light, 25, dt);
    draw();
    frame = sliding || leaning || pressing || shining ? requestAnimationFrame(tick) : 0;
  }

  function animate() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function selected() {
    return rows.find(row => row.button.getAttribute("aria-current") === "page") || rows[0];
  }

  function settle() {
    y.target = selected().center;
    x.target = lift.target = 0;
    light.target = 25;
    animate();
  }

  function measure() {
    const rect = nav.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    rows = buttons.filter(b => !b.disabled && b.offsetHeight).map(button => {
      const box = button.getBoundingClientRect();
      return { button, center: box.top - rect.top + box.height / 2, height: box.height };
    });
    if (!rows.length) return;
    baseHeight = rows[0].height;
    lens.style.height = baseHeight + "px";
    if (drag) track();
    else y.value = y.target = selected().center;
    y.speed = 0;
    draw();
    makeLensMap(rect.width, baseHeight);
  }

  function track() {
    const rect = nav.getBoundingClientRect();
    const py = drag.y - rect.top;
    const px = (drag.x - rect.left) / rect.width;
    const nearest = rows.reduce((best, row) =>
      Math.abs(py - row.center) < Math.abs(py - best.center) ? row : best);
    drag.inside = px >= 0 && px <= 1 && py >= 0 && py <= rect.height;
    if (drag.row !== nearest) {
      drag.row?.button.classList.remove("is-target");
      drag.row = nearest;
      nearest.button.classList.add("is-target");
    }
    const dy = drag.y - drag.startY;
    // Keep the point of contact on press, then let the lens center follow the cursor.
    const grip = drag.offset * Math.max(0, 1 - Math.abs(dy) / baseHeight);
    const raw = py - grip;
    const bounded = clamp(raw, rows[0].center, rows.at(-1).center);
    y.target = bounded + 4 * Math.tanh((raw - bounded) / 32);
    x.target = reduced.matches ? 0 : 4 * Math.tanh((px - .5) * 2);
    light.target = clamp(px * 100, 5, 95);
    lift.target = reduced.matches ? 0 : 1;
    animate();
  }

  function finish(cancelled) {
    if (!drag) return;
    const { id, source, moved, inside, row } = drag;
    drag = null;
    nav.classList.remove("is-held");
    row.button.classList.remove("is-target");
    consumeClick = moved || cancelled || !inside;
    if (cancelled && source.hasPointerCapture(id)) source.releasePointerCapture(id);
    if (!cancelled && moved && inside) {
      // Reuse the same handler as a keyboard click. No intermediate page loads.
      row.button.focus({ preventScroll: true });
      row.button.click();
    }
    settle();
  }

  nav.addEventListener("pointerdown", event => {
    const source = event.target.closest("button[data-page]");
    if (!source || !event.isPrimary || event.button !== 0 || drag) return;
    const row = rows.find(r => r.button === source);
    if (!row) return;
    source.setPointerCapture(event.pointerId);
    consumeClick = false;
    drag = {
      id: event.pointerId, source, moved: false,
      x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY,
      offset: event.clientY - nav.getBoundingClientRect().top - row.center
    };
    nav.classList.add("is-held");
    track();
  });

  function move(event) {
    if (!drag && !event.buttons && event.pointerType === "mouse" && !reduced.matches) {
      const active = event.target.closest(".nav-item.active");
      const rect = active?.getBoundingClientRect();
      const at = rect ? clamp((event.clientX - rect.left) / rect.width * 100, 5, 95) : 25;
      if (at !== light.target) {
        light.target = at;
        animate();
      }
      return;
    }
    if (event.pointerId !== drag?.id) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.moved ||= Math.hypot(drag.x - drag.startX, drag.y - drag.startY) >= 4;
    track();
  }

  nav.addEventListener("pointermove", move);
  nav.addEventListener("pointerleave", () => {
    if (!drag && light.target !== 25) {
      light.target = 25;
      animate();
    }
  });
  nav.addEventListener("pointerup", event => {
    if (event.pointerId !== drag?.id) return;
    move(event);
    finish(false);
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    nav.addEventListener(type, event => {
      if (event.pointerId === drag?.id) finish(true);
    });
  }
  // Pointer capture also delivers a native click to the starting button after
  // a drag. Keep plain clicks, keyboard activation and programmatic clicks intact.
  nav.addEventListener("click", event => {
    if (consumeClick && event.detail > 0) {
      consumeClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("blur", () => finish(true));
  window.addEventListener("keydown", event => {
    if (event.key === "Escape") finish(true);
  });
  nav.closest(".sidebar").addEventListener("scroll", () => {
    if (drag) track();
  }, { passive: true });

  nav.classList.add("glass-ready");
  measure();
  lens.hidden = false;
  const geometry = new ResizeObserver(measure);
  geometry.observe(nav);
  for (const button of buttons) geometry.observe(button);
  // switchPage also runs from instance details and shortcuts outside the rail.
  new MutationObserver(() => {
    if (drag) finish(true);
    else settle();
  }).observe(nav, { subtree: true, attributes: true, attributeFilter: ["aria-current"] });
})();
