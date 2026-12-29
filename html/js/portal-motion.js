/* Homelab Portal — Crafted Motion Engine (v3.9.0)
 * Pure Web Animations API · Zero inline styles · Strict CSP · Zero idle CPU
 * Implements:
 *   1. React Bits Spotlight Card (desktop fine-pointer radial follow)
 *   3. Motion Primitives Sliding Number (telemetry odometer roll)
 *   4. Motion Primitives Blur-Reveal (tab & drawer heading reveal)
 *   5. Aceternity Floating Liquid Pill (mobile Dock & PC Rail FLIP glide)
 *   6. Cult UI Smooth Disclosure (<details> & section smooth reveal)
 *   7. Animate UI Micro-Animated Icons (refresh spin, theme morph, spring ctx)
 */
(function (global) {
  "use strict";

  const reducedMQ = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointerMQ = global.matchMedia && global.matchMedia("(hover: hover) and (pointer: fine)");

  function getMotionTier() {
    if (reducedMQ && reducedMQ.matches) return "off";
    const t = document.body && document.body.dataset ? document.body.dataset.motion : "standard";
    return t || "standard";
  }

  function canAnimate(minTier) {
    const t = getMotionTier();
    if (t === "off") return false;
    if (minTier === "standard") return t === "standard" || t === "enhanced";
    return true;
  }

  function safeAnimate(el, frames, opts) {
    if (!el || typeof el.animate !== "function") return null;
    try {
      return el.animate(frames, opts);
    } catch {
      return null;
    }
  }

  /* =========================================================================
     1. React Bits · Spotlight Card (Desktop fine-pointer only, zero inline CSS)
     ========================================================================= */
  const SPOT_SEL = ".u-card, .infra-card, .rack-card";
  let activeSpotCard = null;
  let activeSpotOrb = null;
  let spotAnim = null;
  let spotRaf = 0;
  let spotPending = null;

  function clearSpotlight() {
    if (spotRaf) {
      cancelAnimationFrame(spotRaf);
      spotRaf = 0;
    }
    spotPending = null;
    if (activeSpotOrb) {
      const orb = activeSpotOrb;
      activeSpotOrb = null;
      const fade = safeAnimate(orb, [{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "forwards", easing: "ease-out" });
      if (fade) {
        fade.onfinish = () => { if (orb.parentNode) orb.parentNode.removeChild(orb); };
      } else if (orb.parentNode) {
        orb.parentNode.removeChild(orb);
      }
    }
    if (spotAnim) {
      try { spotAnim.cancel(); } catch {}
      spotAnim = null;
    }
    activeSpotCard = null;
  }

  const SPOTLIGHT_ENABLED = false;

  function flushSpotlight() {
    spotRaf = 0;
    if (!spotPending || !activeSpotOrb || !activeSpotCard) return;
    const { x, y } = spotPending;
    spotPending = null;
    if (spotAnim) {
      try { spotAnim.cancel(); } catch {}
      spotAnim = null;
    }
    spotAnim = safeAnimate(
      activeSpotOrb,
      [{ transform: `translate3d(${x}px, ${y}px, 0)`, opacity: 1 }],
      { duration: 95, fill: "forwards", easing: "cubic-bezier(0.2, 0, 0, 1)" }
    );
  }

  function initSpotlight() {
    if (!SPOTLIGHT_ENABLED) return;
    if (!finePointerMQ || !finePointerMQ.matches) return;
    document.addEventListener("pointerover", (e) => {
      if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      if (!canAnimate("standard")) return;
      const card = e.target && e.target.closest ? e.target.closest(SPOT_SEL) : null;
      if (!card || card === activeSpotCard) return;
      clearSpotlight();
      activeSpotCard = card;
      const orb = document.createElement("span");
      orb.className = "hl-spot-orb";
      orb.setAttribute("aria-hidden", "true");
      card.insertBefore(orb, card.firstChild);
      activeSpotOrb = orb;
      const rect = card.getBoundingClientRect();
      const x = Math.round(e.clientX - rect.left);
      const y = Math.round(e.clientY - rect.top);
      safeAnimate(
        orb,
        [
          { transform: `translate3d(${x}px, ${y}px, 0) scale(0.82)`, opacity: 0 },
          { transform: `translate3d(${x}px, ${y}px, 0) scale(1)`, opacity: 1 }
        ],
        { duration: 200, fill: "forwards", easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      );
    }, { passive: true });

    document.addEventListener("pointermove", (e) => {
      if (!activeSpotCard || !activeSpotOrb) return;
      if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      if (!canAnimate("standard")) { clearSpotlight(); return; }
      const inside = e.target && e.target.closest ? e.target.closest(SPOT_SEL) : null;
      if (inside !== activeSpotCard) {
        clearSpotlight();
        return;
      }
      const rect = activeSpotCard.getBoundingClientRect();
      spotPending = {
        x: Math.round(e.clientX - rect.left),
        y: Math.round(e.clientY - rect.top)
      };
      if (!spotRaf) spotRaf = requestAnimationFrame(flushSpotlight);
    }, { passive: true });

    document.addEventListener("pointerleave", () => clearSpotlight(), { passive: true });
    document.addEventListener("visibilitychange", () => { if (document.hidden) clearSpotlight(); });
  }

  /* =========================================================================
     3. Precision Odometer · True Per-Digit Rolling Strip (zero inline styles)
     ========================================================================= */
  // inetDownVal / inetUpVal are animated by app.js animateRateValue (single driver — no rAF + MO collision)
  const NUM_IDS = [
    "homeSumDown", "homeSumUp", "homeSumLatency",
    "htsDevVal", "htsInfraVal", "devBriefCount"
  ];
  const lastNumState = new WeakMap();
  const odoObservers = new WeakMap();

  function parseLeadingNum(txt) {
    const m = String(txt || "").match(/-?\d+(?:\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  }

  function renderOdometerDiff(el, prevRaw, nextRaw, dir) {
    // Only split simple single-text telemetry nodes so we never disturb complex nested subtrees
    const hasNonOdoElement = Array.from(el.children).some(
      (c) => !c.classList.contains("hl-odo-slot") && !c.classList.contains("hl-odo-unit")
    );
    if (hasNonOdoElement) {
      safeAnimate(
        el,
        [
          { transform: `translate3d(0, ${dir * 6}px, 0)`, opacity: 0.4 },
          { transform: "translate3d(0, 0, 0)", opacity: 1 }
        ],
        { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
      );
      return;
    }

    const mo = odoObservers.get(el);
    if (mo) mo.disconnect();

    const frag = document.createDocumentFragment();
    const prevChars = Array.from(prevRaw);
    const nextChars = Array.from(nextRaw);
    const lenDiff = nextChars.length - prevChars.length;
    let changedIdx = 0;

    nextChars.forEach((ch, idx) => {
      const isDigit = ch >= "0" && ch <= "9";
      if (!isDigit) {
        const u = document.createElement("span");
        u.className = "hl-odo-unit";
        u.textContent = ch === " " ? "\u00A0" : ch;
        frag.appendChild(u);
        return;
      }
      const slot = document.createElement("span");
      slot.className = "hl-odo-slot";
      const glyph = document.createElement("span");
      glyph.className = "hl-odo-char";
      glyph.textContent = ch;
      slot.appendChild(glyph);
      frag.appendChild(slot);

      const prevCh = prevChars[idx - lenDiff];
      if (prevCh !== ch) {
        const delay = Math.min(changedIdx * 18, 72);
        changedIdx++;
        safeAnimate(
          glyph,
          [
            { transform: `translate3d(0, ${dir * 75}%, 0)`, opacity: 0.25 },
            { transform: "translate3d(0, 0, 0)", opacity: 1 }
          ],
          { duration: 250, delay, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" }
        );
      }
    });

    el.textContent = "";
    el.appendChild(frag);

    if (mo) mo.observe(el, { childList: true, characterData: true, subtree: true });
  }

  function triggerNumberRoll(el) {
    if (!canAnimate("light") || document.hidden || !el || el.offsetParent === null) return;
    const raw = (el.textContent || "").replace(/\u00A0/g, " ").trim();
    if (!raw || raw === "—" || raw === "--") return;
    const prev = lastNumState.get(el);
    const now = Date.now();
    const num = parseLeadingNum(raw);
    if (!prev) {
      lastNumState.set(el, { raw, num, ts: now });
      return;
    }
    if (prev.raw === raw) return;
    lastNumState.set(el, { raw, num, ts: now });
    if (now - prev.ts < 300) return;

    const dir = (num !== null && prev.num !== null && num < prev.num) ? -1 : 1;
    renderOdometerDiff(el, prev.raw, raw, dir);
  }

  function initSlidingNumbers() {
    if (typeof MutationObserver !== "function") return;
    const attach = (el) => {
      if (!el || el.dataset.hlRollBound === "1") return;
      el.dataset.hlRollBound = "1";
      el.classList.add("hl-num-roll-host");
      const initRaw = (el.textContent || "").replace(/\u00A0/g, " ").trim();
      lastNumState.set(el, { raw: initRaw, num: parseLeadingNum(initRaw), ts: 0 });
      const mo = new MutationObserver(() => triggerNumberRoll(el));
      odoObservers.set(el, mo);
      mo.observe(el, { childList: true, characterData: true, subtree: true });
    };
    for (const id of NUM_IDS) attach(document.getElementById(id));
  }

  /* =========================================================================
     3b. Precision Segmented Sweep · 24h Internet Health Left-to-Right Fill
     ========================================================================= */
  function initHealthBarSweep() {
    const bar = document.getElementById("inetHealthBar");
    if (!bar || typeof MutationObserver !== "function") return;
    let sweptSig = "";
    const runSweep = () => {
      if (!canAnimate("standard") || document.hidden) return;
      const slots = Array.from(bar.children);
      if (slots.length < 8) return;
      const populated = slots.filter((s) => !s.classList.contains("nodata")).length;
      if (!populated) return;
      const sig = `${slots.length}:${populated}`;
      if (sig === sweptSig) return;
      sweptSig = sig;
      slots.forEach((slot, idx) => {
        safeAnimate(
          slot,
          [
            { transform: "scaleY(0.32)", opacity: 0.2 },
            { transform: "scaleY(1)", opacity: 1 }
          ],
          {
            duration: 240,
            delay: Math.min(idx * 10, 460),
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            fill: "backwards"
          }
        );
      });
    };
    const mo = new MutationObserver(() => runSweep());
    mo.observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    runSweep();
  }

  /* =========================================================================
     4. Motion Primitives · Blur-Reveal (Tab Switch & Drawer Title Reveal)
     ========================================================================= */
  function runBlurReveal(el, delayMs) {
    if (!el || !canAnimate("light")) return;
    const useBlur = canAnimate("standard");
    const frames = useBlur
      ? [
          { opacity: 0, transform: "translate3d(0, 5px, 0)", filter: "blur(4px)" },
          { opacity: 1, transform: "translate3d(0, 0, 0)", filter: "blur(0px)" }
        ]
      : [
          { opacity: 0, transform: "translate3d(0, 3px, 0)" },
          { opacity: 1, transform: "translate3d(0, 0, 0)" }
        ];
    safeAnimate(el, frames, {
      duration: useBlur ? 240 : 160,
      delay: delayMs || 0,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "backwards"
    });
  }

  function initBlurReveal() {
    if (typeof MutationObserver !== "function") return;
    const panes = document.querySelectorAll(".view-pane");
    const scheduledPanes = new WeakSet();
    panes.forEach((pane) => {
      let wasActive = pane.classList.contains("active");
      const mo = new MutationObserver(() => {
        const isActive = pane.classList.contains("active");
        if (isActive && !wasActive && !scheduledPanes.has(pane)) {
          scheduledPanes.add(pane);
          requestAnimationFrame(() => {
            scheduledPanes.delete(pane);
            if (!pane.classList.contains("active")) return;
            const title = pane.querySelector(".view-title");
            if (title) runBlurReveal(title, 0);
            const hero = pane.querySelector(".home-top-summary, .dev-brief-bar, .net-env-bar");
            if (hero && !hero.hidden) runBlurReveal(hero, 35);
            if (canAnimate("standard")) {
              const charts = pane.querySelectorAll(".ov-chart-host svg, .rack-svg");
              charts.forEach((svg, idx) => {
                safeAnimate(
                  svg,
                  [
                    { opacity: 0.25, transform: "translate3d(0, 6px, 0)" },
                    { opacity: 1, transform: "translate3d(0, 0, 0)" }
                  ],
                  { duration: 260, delay: Math.min(idx * 40, 120), easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" }
                );
              });
            }
          });
        }
        wasActive = isActive;
      });
      mo.observe(pane, { attributes: true, attributeFilter: ["class"] });
    });

    const drawer = document.getElementById("detailDrawer");
    if (drawer) {
      let drawerWasOpen = drawer.classList.contains("open");
      const dmo = new MutationObserver(() => {
        const isOpen = drawer.classList.contains("open");
        if (isOpen && !drawerWasOpen) {
          const dt = document.getElementById("drawerTitle");
          if (dt) runBlurReveal(dt, 30);
        }
        drawerWasOpen = isOpen;
      });
      dmo.observe(drawer, { attributes: true, attributeFilter: ["class"] });
    }
  }

  /* =========================================================================
     5. Aceternity UI · Floating Liquid Pill Glide (Mobile Dock & PC Rail)
     ========================================================================= */
  function bindFloatingPillGlide(containerSel, itemSel, isRail) {
    const container = document.querySelector(containerSel);
    if (!container) return;

    // Capture phase reads the exact previously active tab before app.js switches .active
    container.addEventListener("click", (e) => {
      const target = e.target && e.target.closest ? e.target.closest(itemSel) : null;
      if (!target || !container.contains(target)) return;
      if (!canAnimate("standard")) return;
      const prev = container.querySelector(`${itemSel}.active`);
      if (!prev || prev === target) return;

      const cRect = container.getBoundingClientRect();
      const fromR = prev.getBoundingClientRect();
      const toR = target.getBoundingClientRect();
      if (fromR.width <= 0 || toR.width <= 0) return;

      const oldGhost = container.querySelector(".hl-nav-pill-ghost");
      if (oldGhost && oldGhost.parentNode) oldGhost.parentNode.removeChild(oldGhost);
      container.querySelectorAll(".hl-pill-gliding").forEach((el) => el.classList.remove("hl-pill-gliding"));

      const ghost = document.createElement("span");
      ghost.className = "hl-nav-pill-ghost" + (isRail ? " is-rail" : "");
      ghost.setAttribute("aria-hidden", "true");
      container.insertBefore(ghost, container.firstChild);

      target.classList.add("hl-pill-gliding");
      const bl = container.clientLeft || 0;
      const bt = container.clientTop || 0;
      const fx = Math.round(fromR.left - cRect.left - bl);
      const fy = Math.round(fromR.top - cRect.top - bt);
      const tx = Math.round(toR.left - cRect.left - bl);
      const ty = Math.round(toR.top - cRect.top - bt);

      const anim = safeAnimate(
        ghost,
        [
          {
            transform: `translate3d(${fx}px, ${fy}px, 0)`,
            width: `${Math.round(fromR.width)}px`,
            height: `${Math.round(fromR.height)}px`
          },
          {
            transform: `translate3d(${tx}px, ${ty}px, 0)`,
            width: `${Math.round(toR.width)}px`,
            height: `${Math.round(toR.height)}px`
          }
        ],
        { duration: 290, easing: "cubic-bezier(0.32, 1.18, 0.56, 1)", fill: "forwards" }
      );

      // Subtle spring settle on target icon
      const ico = target.querySelector("svg");
      if (ico) {
        safeAnimate(
          ico,
          [
            { transform: "scale(0.88)" },
            { transform: "scale(1.08)" },
            { transform: "scale(1)" }
          ],
          { duration: 280, easing: "cubic-bezier(0.34, 1.32, 0.64, 1)" }
        );
      }

      const cleanup = () => {
        target.classList.remove("hl-pill-gliding");
        if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
      };
      if (anim) {
        anim.onfinish = cleanup;
        anim.oncancel = cleanup;
      } else {
        cleanup();
      }
    }, true);
  }

  /* =========================================================================
     6. Cult UI · Smooth Disclosure (<details> smooth reveal)
     ========================================================================= */
  function initSmoothDisclosure() {
    document.addEventListener("toggle", (e) => {
      const det = e.target;
      if (!det || det.tagName !== "DETAILS" || !det.open) return;
      if (!canAnimate("light")) return;
      const children = Array.from(det.children).filter((c) => c.tagName !== "SUMMARY");
      children.forEach((child, idx) => {
        safeAnimate(
          child,
          [
            { opacity: 0, transform: "translate3d(0, -6px, 0)" },
            { opacity: 1, transform: "translate3d(0, 0, 0)" }
          ],
          {
            duration: 210,
            delay: Math.min(idx * 24, 72),
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            fill: "backwards"
          }
        );
      });
    }, true);
  }

  /* =========================================================================
     7. Animate UI · Micro-Animated Icons (Refresh spin, Theme morph, Ctx pop)
     ========================================================================= */
  const REFRESH_IDS = new Set([
    "globalRefreshBtn",
    "inetRefreshBtn",
    "ipEgressRefreshBtn",
    "infraRefreshBtn",
    "mobileRefreshBtn"
  ]);

  function initMicroIcons() {
    document.addEventListener("click", (e) => {
      if (!canAnimate("light")) return;
      const btn = e.target && e.target.closest ? e.target.closest("button") : null;
      if (!btn) return;
      if (REFRESH_IDS.has(btn.id)) {
        const svg = btn.querySelector("svg");
        if (svg) {
          safeAnimate(
            svg,
            [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }],
            { duration: 460, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
          );
        }
      } else if (btn.id === "quickThemeBtn") {
        const svg = btn.querySelector("svg");
        if (svg) {
          safeAnimate(
            svg,
            [
              { transform: "rotate(-90deg) scale(0.75)", opacity: 0.4 },
              { transform: "rotate(0deg) scale(1)", opacity: 1 }
            ],
            { duration: 320, easing: "cubic-bezier(0.34, 1.32, 0.64, 1)" }
          );
        }
      }
    });

    // Context menu, modal & command-palette spring pop-in
    const ctxMenu = document.getElementById("devContextMenu");
    if (ctxMenu && typeof MutationObserver === "function") {
      const mo = new MutationObserver(() => {
        if (!ctxMenu.hidden && canAnimate("light")) {
          safeAnimate(
            ctxMenu,
            [
              { opacity: 0, transform: "scale(0.94) translate3d(0, -4px, 0)" },
              { opacity: 1, transform: "scale(1) translate3d(0, 0, 0)" }
            ],
            { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
          );
        }
      });
      mo.observe(ctxMenu, { attributes: true, attributeFilter: ["hidden"] });
    }

    if (typeof MutationObserver === "function") {
      document.querySelectorAll(".modal-mask, .cmd-mask").forEach((mask) => {
        const mmo = new MutationObserver(() => {
          if (!mask.classList.contains("open") || !canAnimate("light")) return;
          const box = mask.querySelector(".modal-box, .cmd-box");
          if (!box) return;
          safeAnimate(
            box,
            [
              { opacity: 0, transform: "translate3d(0, 10px, 0) scale(0.968)" },
              { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" }
            ],
            { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
          );
        });
        mmo.observe(mask, { attributes: true, attributeFilter: ["class"] });
      });
    }
  }

  function boot() {
    initSpotlight();
    initSlidingNumbers();
    initHealthBarSweep();
    initBlurReveal();
    bindFloatingPillGlide(".mobile-tabbar", ".mob-tab", false);
    bindFloatingPillGlide(".rail-items", ".rail-btn", true);
    initSmoothDisclosure();
    initMicroIcons();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})(window);
