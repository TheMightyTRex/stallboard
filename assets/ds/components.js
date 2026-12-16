/*
 * Shared component behaviour (version 1, 2 November 2026). Plain JavaScript, no libraries.
 * Starboard can use it as it is. Each part
 * below says what the behaviour must be, so every app keeps to it.
 */
(() => {
  const focusable =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /* Menu: a button with aria-haspopup="menu" and aria-controls. Opens with focus on the first item;
     Arrow keys, Home and End move; Escape closes and returns focus to the button; a press outside
     closes it; choosing an item closes it. */
  function setupMenus(root = document) {
    root.querySelectorAll('[aria-haspopup="menu"][aria-controls]').forEach((button) => {
      if (button.dataset.ready) return;
      button.dataset.ready = "1";
      const menu = document.getElementById(button.getAttribute("aria-controls"));
      const items = () => [...menu.querySelectorAll('[role^="menuitem"]:not([disabled])')];
      const close = (refocus = true) => {
        menu.hidden = true;
        button.setAttribute("aria-expanded", "false");
        if (refocus) button.focus();
      };
      const open = () => {
        menu.hidden = false;
        // A menu inside a shelf that scrolls sideways is fixed over the page, under its button.
        if (menu.hasAttribute("data-fixed")) {
          const r = button.getBoundingClientRect();
          menu.style.top = `${r.bottom + 4}px`;
          menu.style.left = `${Math.max(8, Math.min(r.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8))}px`;
        }
        button.setAttribute("aria-expanded", "true");
        items()[0]?.focus();
      };
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", () => (menu.hidden ? open() : close()));
      button.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" && menu.hidden) {
          event.preventDefault();
          open();
        }
      });
      menu.addEventListener("keydown", (event) => {
        const list = items();
        const at = list.indexOf(document.activeElement);
        const go = (index) => list[(index + list.length) % list.length]?.focus();
        if (event.key === "Escape") close();
        else if (event.key === "ArrowDown") go(at + 1);
        else if (event.key === "ArrowUp") go(at - 1);
        else if (event.key === "Home") go(0);
        else if (event.key === "End") go(list.length - 1);
        else if (event.key === "Tab") close(false);
        else return;
        event.preventDefault();
      });
      menu.addEventListener("click", (event) => {
        const item = event.target.closest('[role^="menuitem"]');
        if (!item) return;
        if (item.getAttribute("role") === "menuitemradio") {
          menu
            .querySelectorAll('[role="menuitemradio"]')
            .forEach((radio) => radio.setAttribute("aria-checked", String(radio === item)));
        }
        close();
      });
      document.addEventListener("pointerdown", (event) => {
        if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target))
          close(false);
      });
    });
  }

  /* Slide-out and phone menu: a layer opened by a button with data-opens="<id>". Focus moves to the
     close button; Tab stays inside; Escape, the close button and a press on the backdrop close it,
     and focus goes back to the button that opened it. The page behind cannot scroll and is inert (cannot be
     reached by keyboard, pointer or screen reader), except toasts and live regions, so a message still gets through.
     A button with data-autofocus inside the panel takes focus first. */
  function setupLayers(root = document) {
    root.querySelectorAll("[data-opens]").forEach((opener) => {
      if (opener.dataset.ready) return;
      opener.dataset.ready = "1";
      opener.addEventListener("click", () => openLayer(opener.dataset.opens, opener));
    });
  }
  function openLayer(id, opener, onClose) {
    const layer = typeof id === "string" ? document.getElementById(id) : id;
    if (!layer) return () => {};
    layer.closeLayer?.(false); // already open: start again
    layer.hidden = false;
    opener?.setAttribute("aria-expanded", "true");
    document.body.classList.add("is-layer-open");
    const inerted = [];
    for (const child of document.body.children) {
      if (child !== layer && !child.contains(layer) && !child.inert && !child.matches(".toasts, [aria-live], [role=status], [role=alert]")) {
        child.inert = true;
        inerted.push(child);
      }
    }
    const panel = layer.querySelector("[role=dialog], nav, aside") || layer;
    if (!panel.hasAttribute("tabindex")) panel.setAttribute("tabindex", "-1");
    (panel.querySelector("[data-autofocus]") || panel.querySelector("[data-closes]") || panel.querySelector(focusable) || panel)?.focus();
    const onKey = (event) => {
      if (event.key === "Escape") return close();
      if (event.key !== "Tab") return;
      const list = [...panel.querySelectorAll(focusable)].filter((el) => el.offsetParent);
      if (!list.length) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const onClick = (event) => {
      if (event.target.closest("[data-closes]") || event.target.classList.contains("side-panel-backdrop")) close();
    };
    function close(refocus = true) {
      layer.hidden = true;
      layer.closeLayer = null;
      inerted.forEach((child) => { child.inert = false; });
      if (!document.querySelector(".side-panel-layer:not([hidden])")) {
        document.body.classList.remove("is-layer-open");
      }
      opener?.setAttribute("aria-expanded", "false");
      layer.removeEventListener("keydown", onKey);
      layer.removeEventListener("click", onClick);
      if (refocus && opener?.isConnected) opener.focus();
      onClose?.();
    }
    layer.addEventListener("keydown", onKey);
    layer.addEventListener("click", onClick);
    layer.closeLayer = close;
    return close;
  }

  /* Dialog: a native <dialog> opened with showModal() by a button with data-dialog="<id>". The
     browser keeps focus inside; Escape closes; focus returns to the button that opened it, even when
     several buttons open the same dialog. With data-close-outside (help, never a dialog with fields),
     a press on the dimmed page outside it closes it too. */
  function setupDialogs(root = document) {
    root.querySelectorAll("[data-dialog]").forEach((opener) => {
      if (opener.dataset.ready) return;
      opener.dataset.ready = "1";
      const dialog = document.getElementById(opener.dataset.dialog);
      if (!dialog) return;
      opener.addEventListener("click", () => {
        dialog.opener = opener;
        dialog.showModal();
      });
      if (dialog.dataset.ready) return;
      dialog.dataset.ready = "1";
      dialog.addEventListener("close", () => dialog.opener?.focus());
      dialog.querySelectorAll("[data-closes]").forEach((el) =>
        el.addEventListener("click", () => dialog.close()),
      );
      if (dialog.hasAttribute("data-close-outside")) {
        dialog.addEventListener("click", (event) => {
          if (event.target !== dialog) return;
          const box = dialog.getBoundingClientRect();
          const inside = event.clientX >= box.left && event.clientX <= box.right &&
            event.clientY >= box.top && event.clientY <= box.bottom;
          if (!inside) dialog.close();
        });
      }
    });
  }

  /* Search buttons: data-search-open on a button names the header search form (aria-controls). Where the
     box is visible (computers), the button moves focus into it. Where it is hidden (phones), the button
     opens it as a row under the header; Escape, or a press outside, closes it and returns focus. */
  // Search icon (owner, 12 November 2026: "add the search icon to all searches, make it the default"): every
  // input type="search" gets a Search button with the icon, at the right inside the box. In a form it submits the
  // form; a box that filters as you type gets a button that searches now (Enter's "search" event) and keeps focus.
  // Boxes added later (slide-outs, dialogs) get theirs too. A box can opt out with data-no-search-icon.
  const SEARCH_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';
  function addSearchIcon(input) {
    if (input.dataset.searchIcon || input.hasAttribute("data-no-search-icon")) return;
    input.dataset.searchIcon = "1";
    const parent = input.parentElement;
    if (!parent || parent.querySelector(":scope > .search-field__btn")) return;  // it has one already (the header's)
    let box = parent;
    if (!parent.classList.contains("search-box") && !(parent.classList.contains("search-field") && parent.children.length <= 2)) {
      box = document.createElement("span");
      box.className = "search-box";
      parent.insertBefore(box, input);
      box.append(input);
    } else {
      box.classList.add("search-box");
    }
    const form = input.form;
    const words = input.getAttribute("aria-label") || (input.labels && input.labels[0] && input.labels[0].textContent.trim()) || "";
    const button = document.createElement("button");
    button.type = form ? "submit" : "button";
    button.className = "search-field__btn";
    button.innerHTML = SEARCH_ICON;
    const label = document.createElement("span");
    label.className = "visually-hidden";
    label.textContent = words && /^search/i.test(words) ? words : "Search";
    button.append(label);
    if (!form) {
      button.addEventListener("click", () => {
        input.focus();
        input.dispatchEvent(new Event("search", { bubbles: true }));
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    box.append(button);
  }
  let searchWatch = null;
  function setupSearchIcons(root = document) {
    root.querySelectorAll('input[type="search"]').forEach(addSearchIcon);
    if (searchWatch || !document.body) return;
    searchWatch = new MutationObserver((changes) => {
      for (const c of changes) {
        for (const n of c.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.matches('input[type="search"]')) addSearchIcon(n);
          else if (n.querySelector) n.querySelectorAll('input[type="search"]').forEach(addSearchIcon);
        }
      }
    });
    searchWatch.observe(document.body, { childList: true, subtree: true });
  }

  function setupSearch(root = document) {
    setupSearchIcons(root);
    root.querySelectorAll("[data-search-open]").forEach((button) => {
      if (button.dataset.ready) return;
      button.dataset.ready = "1";
      const form = document.getElementById(button.getAttribute("aria-controls"));
      const header = form?.closest(".site-header");
      const input = form?.querySelector("input");
      if (!form || !header || !input) return;
      const close = (refocus) => {
        if (!header.classList.contains("is-search-open")) return;
        header.classList.remove("is-search-open");
        document.querySelectorAll(`[data-search-open][aria-controls="${form.id}"]`).forEach((b) =>
          b.setAttribute("aria-expanded", "false"),
        );
        if (refocus) (form.searchOpener || button).focus();
      };
      button.addEventListener("click", () => {
        form.searchOpener = button;
        if (form.offsetParent === null) {
          header.classList.add("is-search-open");
          button.setAttribute("aria-expanded", "true");
        }
        input.focus();
      });
      if (!form.dataset.searchReady) {
        form.dataset.searchReady = "1";
        form.addEventListener("keydown", (event) => {
          if (event.key === "Escape") close(true);
        });
        document.addEventListener("pointerdown", (event) => {
          if (!form.contains(event.target) && !event.target.closest("[data-search-open]")) close(false);
        });
      }
    });
  }

  /* Phone menu sections fold open; the section you are in starts open. */
  function setupFolds(root = document) {
    root.querySelectorAll(".phone-menu__section > button[aria-controls]").forEach((button) => {
      if (button.dataset.ready) return;
      button.dataset.ready = "1";
      button.addEventListener("click", () => {
        const list = document.getElementById(button.getAttribute("aria-controls"));
        const open = button.getAttribute("aria-expanded") !== "true";
        button.setAttribute("aria-expanded", String(open));
        list.hidden = !open;
      });
    });
  }

  /* Filter chips toggle aria-pressed. Help buttons show and hide their text. */
  function setupToggles(root = document) {
    root.querySelectorAll(".filter-chip").forEach((chip) => {
      if (chip.dataset.ready) return;
      chip.dataset.ready = "1";
      chip.addEventListener("click", () =>
        chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true")),
      );
    });
    root.querySelectorAll(".help > button[aria-controls]").forEach((button) => {
      if (button.dataset.ready) return;
      button.dataset.ready = "1";
      const text = document.getElementById(button.getAttribute("aria-controls"));
      text.hidden = true;
      button.addEventListener("click", () => {
        text.hidden = !text.hidden;
        button.setAttribute("aria-expanded", String(!text.hidden));
      });
      button.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          text.hidden = true;
          button.setAttribute("aria-expanded", "false");
        }
      });
    });
  }

  /* Copy: copies data-copy and says so in a toast (data-copied names it, such as "Address copied").
     Browsers only open the clipboard to https and localhost, and home servers are often plain http,
     so when it is refused, copy from a hidden text box instead. */
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const box = document.createElement("textarea");
      box.value = text;
      box.setAttribute("readonly", "");
      box.className = "visually-hidden";
      const back = document.activeElement;
      document.body.append(box);
      box.select();
      let done = false;
      try {
        done = document.execCommand("copy");
      } catch {
        done = false;
      }
      box.remove();
      back?.focus();
      return done;
    }
  }
  /* Go back (DASH-697): a button with data-history-back goes to the page before this one, and is hidden when there
     is none (a page opened in a new tab). It is a button, never a javascript: link. */
  function setupHistoryBack(root = document) {
    root.querySelectorAll("[data-history-back]").forEach((button) => {
      if (button.dataset.ready) return;
      button.dataset.ready = "1";
      if (history.length < 2) button.hidden = true;
      button.addEventListener("click", () => history.back());
    });
  }
  function setupCopy(root = document) {
    root.querySelectorAll("[data-copy]").forEach((button) => {
      if (button.dataset.ready) return;
      button.dataset.ready = "1";
      button.addEventListener("click", async () => {
        const text = button.dataset.copy;
        if (await copyText(text)) toast(button.dataset.copied || "Copied to the clipboard", { detail: button.dataset.copied ? text : undefined });
        else toast("Your browser did not allow copying", { tone: "warning", detail: `Select the text and copy it instead: ${text}` });
      });
    });
  }
  /* Toast (option C): toast("Follow saved", { detail, tone, action: { label, run } }).
     Tones: "success" (the default), "info", "warning" and "danger" (an error). Up to three stack in the
     corner, newest at the bottom; a new one pushes out the oldest that is not an error. Success and
     information stay 5 seconds (10 with an action), a warning 10, and an error until it is closed. Each
     waits while the pointer or keyboard focus is on it. Errors are read out at once (role="alert"), the
     rest politely (role="status"). Shortcuts: toast.error(message, options), toast.warning(...).
     Returns a function that closes it. Settings pages use savedNote() for success instead. */
  // Icons come from the page's own sprite (<use href="#i-name">) unless the app names a sprite file:
  // data-sprite="/icons/sprite.svg" on this script tag, or window.SharedComponentsSprite (Starboard sets it).
  const scriptSprite = document.currentScript?.dataset.sprite || "";
  // Words from an app or the page, made safe to put inside HTML.
  const escapeHtml = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const sprite = (name) =>
    `<svg class="i" aria-hidden="true" focusable="false"><use href="${window.SharedComponentsSprite || scriptSprite}#i-${name}"/></svg>`;
  const TONES = {
    success: { icon: "circle-check", time: 5000 },
    info: { icon: "info", time: 5000 },
    warning: { icon: "triangle-alert", time: 10000 },
    danger: { icon: "circle-alert", time: 0 },
  };
  function announcer(id, role) {
    let region = document.getElementById(id);
    if (!region) {
      region = document.createElement("div");
      region.id = id;
      region.className = "visually-hidden";
      region.setAttribute("role", role);
      document.body.append(region);
    }
    return region;
  }
  function toast(message, options = {}) {
    let stack = document.getElementById("toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "toast-stack";
      stack.className = "toasts";
      document.body.append(stack);
    }
    const tone = TONES[options.tone] ? options.tone : "success";
    const item = document.createElement("div");
    item.className = "toast";
    item.dataset.tone = tone;
    item.innerHTML = `${sprite(TONES[tone].icon)}<span class="toast__text"><span class="toast__title"></span></span>`;
    item.querySelector(".toast__title").textContent = message;
    if (options.detail) {
      const detail = document.createElement("span");
      detail.className = "toast__detail";
      detail.textContent = options.detail;
      item.querySelector(".toast__text").append(detail);
    }
    if (options.action) {
      const action = document.createElement("button");
      action.type = "button";
      action.className = "btn btn--quiet btn--compact toast__action";
      action.textContent = options.action.label;
      action.addEventListener("click", () => {
        options.action.run?.();
        close();
      });
      item.append(action);
    }
    const shut = document.createElement("button");
    shut.type = "button";
    shut.className = "icon-btn icon-btn--bare toast__close";
    shut.setAttribute("aria-label", `Close message: ${message}`);
    shut.innerHTML = sprite("x");
    shut.addEventListener("click", () => close());
    item.append(shut);
    stack.append(item);
    while (stack.children.length > 3)
      (stack.querySelector('.toast:not([data-tone="danger"])') || stack.firstElementChild).remove();

    // Read out through a separate region, so the toast's own buttons stay out of the announcement.
    const region = announcer(tone === "danger" ? "toast-alert" : "toast-status", tone === "danger" ? "alert" : "status");
    region.textContent = "";
    setTimeout(() => (region.textContent = [message, options.detail].filter(Boolean).join(". ")), 50);

    let left = tone === "danger" ? 0 : Math.max(TONES[tone].time, options.action ? 10000 : 0);
    let started = Date.now();
    let timer = left ? setTimeout(close, left) : null;
    const pause = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      left -= Date.now() - started;
    };
    const resume = () => {
      if (!left || timer || item.matches(":hover, :focus-within")) return;
      started = Date.now();
      timer = setTimeout(close, Math.max(left, 2000));
    };
    item.addEventListener("pointerenter", pause);
    item.addEventListener("focusin", pause);
    item.addEventListener("pointerleave", resume);
    item.addEventListener("focusout", () => setTimeout(resume));
    function close() {
      clearTimeout(timer);
      const hadFocus = item.contains(document.activeElement);
      item.remove();
      if (hadFocus) document.querySelector("main")?.focus();
    }
    return close;
  }
  toast.error = (message, options = {}) => toast(message, { ...options, tone: "danger" });
  toast.warning = (message, options = {}) => toast(message, { ...options, tone: "warning" });

  /* Saved note (option D): savedNote(note) shows "Saved at 16:31" in a .saved-note beside the button that
     saved, and hides it at the next change in the same form or settings section. */
  function savedNote(note, text) {
    if (typeof note === "string") note = document.getElementById(note);  // a note found by its id, as a page drawn again keeps it
    if (!note) return;
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    note.setAttribute("role", "status");
    note.innerHTML = `${sprite("circle-check")}<span></span>`;
    note.querySelector("span").textContent = text || `Saved at ${time}`;
    note.hidden = false;
    const scope = note.closest("form, .settings-section") || document;
    const hide = () => {
      note.hidden = true;
      scope.removeEventListener("input", hide);
      scope.removeEventListener("change", hide);
    };
    scope.addEventListener("input", hide);
    scope.addEventListener("change", hide);
  }

  /* The note's place: savedSlot(id) is the empty .saved-note to put beside a button (hidden until savedNote(id, text) or
     savedHere(id, text) shows it). One way to make it and one way to show it, on every settings page. */
  function savedSlot(id) {
    const note = document.createElement("span");
    note.className = "saved-note";
    if (id) note.id = id;
    note.hidden = true;
    return note;
  }
  const savedHere = savedNote;

  /* Display and accessibility: theme, text size and reading aids are classes on <html>. Inputs carry
     data-display="theme|text|motion|contrast|underline|spacing|shadows" (shadows: a switch that sets data-shadows="off" on <html>). Light is the default (owner, 18 November 2026);
     theme "system" (Match device) sets data-theme to the device's choice and follows it when it changes.
     Reduce motion is a switch, or radios valued "device" (follows the device), "on" (always still) and
     "off" (full movement, even when the device asks for less). A form with data-display-save="<key>" keeps the choices in
     this browser and restores them; a [data-display-reset] button inside it, or one anywhere with
     data-display-reset="<key>", goes back to the defaults written in the markup. An app that saves to the person's account leaves data-display-save off. */
  /* Whether to keep still: Reduce motion On (pref-motion) always; Off (pref-motion-off) never, even when the device
     asks for less movement; Match device (neither class) follows the device (DASH-437). Every movement in the
     library asks this, never the media query alone. */
  const motionStill = () => {
    const html = document.documentElement;
    if (html.classList.contains("pref-motion")) return true;
    if (html.classList.contains("pref-motion-off")) return false;
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  };
  /* The theme on <html>: light, dark, soft-dark, or the device's choice for "system". Exported as SharedComponents.applyTheme. */
  const darkQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
  let followDevice = false;
  function applyTheme(value) {
    const html = document.documentElement;
    followDevice = value === "system";
    // "soft-dark" is Dark with a softer set of colours (DASH-716): data-theme stays "dark" and data-dark="soft" is added.
    html.dataset.theme = followDevice ? (darkQuery?.matches ? "dark" : "light") : value === "dark" || value === "soft-dark" ? "dark" : "light";
    if (value === "soft-dark") html.dataset.dark = "soft";
    else delete html.dataset.dark;
  }
  darkQuery?.addEventListener?.("change", () => followDevice && applyTheme("system"));
  function applyDisplay(input) {
    const html = document.documentElement;
    const kind = input.dataset.display;
    if (input.type === "radio" && !input.checked) return;
    if (kind === "theme") applyTheme(input.value);
    if (kind === "text")
      ["125", "150", "175"].forEach((size) =>
        html.classList.toggle(`pref-text-${size}`, input.value === size),
      );
    if (kind === "motion" && input.type === "radio") {
      html.classList.toggle("pref-motion", input.value === "on");
      html.classList.toggle("pref-motion-off", input.value === "off");
    }
    else if (kind === "shadows") {
      if (input.checked) html.dataset.shadows = "off";
      else delete html.dataset.shadows;
    }
    else if (["contrast", "spacing", "motion", "underline"].includes(kind))
      html.classList.toggle(`pref-${kind}`, input.checked);
  }
  function setupDisplay(root = document) {
    root.querySelectorAll("[data-display]").forEach((input) => {
      if (input.dataset.ready) return;
      input.dataset.ready = "1";
      input.addEventListener("change", () => applyDisplay(input));
    });
    root.querySelectorAll("[data-display-save]").forEach((form) => {
      if (form.dataset.displayReady) return;
      form.dataset.displayReady = "1";
      const key = form.dataset.displaySave;
      const inputs = [...form.querySelectorAll("[data-display]")];
      const save = () => {
        const prefs = {};
        for (const el of inputs) {
          if (el.type === "radio" && el.checked) prefs[el.dataset.display] = el.value;
          if (el.type === "checkbox") prefs[el.dataset.display] = el.checked;
        }
        try {
          localStorage.setItem(key, JSON.stringify(prefs));
        } catch {}
      };
      let prefs = {};
      try {
        prefs = JSON.parse(localStorage.getItem(key) || "{}");
      } catch {}
      for (const el of inputs) {
        const value = prefs[el.dataset.display];
        if (value === undefined) continue;
        if (el.type === "radio") el.checked = el.value === value;
        if (el.type === "checkbox") el.checked = value;
      }
      inputs.forEach(applyDisplay);
      form.addEventListener("change", save);
      const reset =
        form.querySelector("[data-display-reset]") ||
        document.querySelector(`[data-display-reset="${key}"]`);
      reset?.addEventListener("click", () => {
        for (const el of inputs) el.checked = el.defaultChecked;
        try {
          localStorage.removeItem(key);
        } catch {}
        inputs.forEach(applyDisplay);
      });
    });
  }

  /* Shelf (UX-30): a .shelf-scroller with a .shelf-track and two .shelf-edge arrows. An edge shows
     only when there are more books that way; each arrow press moves one screen less one cover (a jump
     with reduced motion); tabbing to a book scrolls it fully into view. */
  function setupShelves(root = document) {
    root.querySelectorAll(".shelf-scroller").forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = "1";
      const track = box.querySelector(".shelf-track");
      const start = box.querySelector(".shelf-edge--start");
      const end = box.querySelector(".shelf-edge--end");
      const update = () => {
        const from = Math.abs(track.scrollLeft);  // from the start edge: scrollLeft counts back from 0 when the row reads right to left
        start.hidden = from <= 2;
        end.hidden = from + track.clientWidth >= track.scrollWidth - 2;
      };
      box.addEventListener("click", (event) => {
        const arrow = event.target.closest(".shelf-arrow");
        if (!arrow) return;
        const first = track.firstElementChild;
        const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
        const step = Math.max(track.clientWidth - (first ? first.getBoundingClientRect().width + gap : 0), 100);
        const still = motionStill();
        const way = getComputedStyle(track).direction === "rtl" ? -1 : 1;
        track.scrollBy({ left: way * (arrow.closest(".shelf-edge--start") ? -1 : 1) * step, behavior: still ? "instant" : "smooth" });
      });
      track.addEventListener("focusin", (event) => event.target.closest(".shelf-track > *")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
      track.addEventListener("scroll", update, { passive: true });
      new ResizeObserver(update).observe(track);
      update();
    });
  }

  /* A to Z jump list (.az-jump). Letters come from the sort title ("The Expanse" under E, "Émile" under E,
     "24" under #): azLetter(title). azJump(nav, letters, noun) draws # and A to Z into the nav, with the letters
     not in the Set shown but not choosable, named "M, no books" from the noun (or the nav's data-noun), or
     "M, none" without one. The row is one Tab stop: Arrow keys, Home and End move between
     the letters that have titles, Enter jumps. A jump scrolls to the heading (#letter-a) and moves focus to it.
     When the heading is not on the page yet (a wall that shows 40 at a time), the nav fires a cancelable
     "az-jump" event with detail.letter: the app shows more, then calls azGo(nav, letter). The letter in
     view gets aria-current="location". */
  const AZ = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  const ARTICLES = /^(the|a|an)\s+/i;
  function azLetter(title) {
    const first = String(title || "").trim().replace(ARTICLES, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^[^\p{L}\p{N}]+/u, "").charAt(0).toUpperCase();
    return first >= "A" && first <= "Z" ? first : "#";
  }
  const azId = (letter) => (letter === "#" ? "letter-num" : `letter-${letter.toLowerCase()}`);
  function azJump(nav, letters, noun = nav.dataset.noun) {
    const list = nav.querySelector("ol") || nav.appendChild(document.createElement("ol"));
    list.replaceChildren(...AZ.map((letter) => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.className = "az-jump__letter";
      a.textContent = letter;
      a.dataset.letter = letter;
      if (letters.has(letter)) a.href = `#${azId(letter)}`;
      else {
        a.setAttribute("aria-disabled", "true");
        a.setAttribute("role", "link");
        a.setAttribute("aria-label", `${letter === "#" ? "Numbers" : letter}, ${noun ? `no ${noun}` : "none"}`);
      }
      li.append(a);
      return li;
    }));
    setupAzJump(nav.parentNode || document);
  }
  function azGo(nav, letter) {
    const heading = document.getElementById(azId(letter));
    if (!heading) return false;
    const still = motionStill();
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.scrollIntoView({ block: "start", behavior: still ? "instant" : "smooth" });
    heading.focus({ preventScroll: true });
    azCurrent(nav, letter);
    return true;
  }
  function azCurrent(nav, letter) {
    nav.querySelectorAll(".az-jump__letter").forEach((a) => {
      if ((a.dataset.letter || a.textContent.trim()) === letter) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    });
  }
  function setupAzJump(root = document) {
    const navs = root.matches?.(".az-jump") ? [root] : root.querySelectorAll(".az-jump");
    navs.forEach((nav) => {
      const live = () => [...nav.querySelectorAll(".az-jump__letter[href]")];
      const rove = (target) => live().forEach((a) => a.setAttribute("tabindex", a === target ? "0" : "-1"));
      rove(nav.querySelector('.az-jump__letter[aria-current="location"][href]') || live()[0]);
      if (nav.dataset.ready) return;
      nav.dataset.ready = "1";
      nav.addEventListener("keydown", (event) => {
        const list = live();
        const at = list.indexOf(document.activeElement);
        if (at < 0) return;
        const go = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[event.key];
        if (go === undefined) return;
        event.preventDefault();
        const next = list[Math.max(0, Math.min(list.length - 1, go))];
        rove(next);
        next.focus();
        next.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
      nav.addEventListener("click", (event) => {
        const a = event.target.closest(".az-jump__letter");
        if (!a) return;
        event.preventDefault();
        if (!a.hasAttribute("href")) return;
        rove(a);
        const letter = a.dataset.letter || a.textContent.trim();
        if (azGo(nav, letter)) return;
        nav.dispatchEvent(new CustomEvent("az-jump", { bubbles: true, cancelable: true, detail: { letter } }));
      });
      // The letter in view: the last heading above the middle of the screen.
      let raf = 0;
      const track = () => {
        raf = 0;
        const line = nav.getBoundingClientRect().bottom + 8;
        const headings = [...document.querySelectorAll(".wall-letter[id^='letter-']")];
        let current = headings[0] || null; // at the top of a wall, its first letter
        headings.forEach((h) => {
          if (h.getBoundingClientRect().top <= line + 40) current = h;
        });
        const letter = current ? (current.id === "letter-num" ? "#" : current.id.slice(7).toUpperCase()) : null;
        if (letter && nav.querySelector('[aria-current="location"]')?.textContent.trim() !== letter) azCurrent(nav, letter);
      };
      addEventListener("scroll", () => { raf ||= requestAnimationFrame(track); }, { passive: true });
      raf = requestAnimationFrame(track);
    });
  }


  /* Sortable list (UX-51): rows put in order, such as qualities best first. Each row has Move up and Move down
     buttons (the keyboard and screen reader way, and the way on a phone), and a handle to drag with a mouse or a
     finger. A row can be a marker, such as "Stop upgrading here", moved the same way. Each move says where the row is
     now, keeps the keyboard on the button pressed, and sends a "sortable-change" event with the new order (each
     row's data-value) for the app to save. Buttons are never disabled: at an end they say so instead. */
  function sortableLabel(row) {
    return (row.querySelector(".sortable__label")?.textContent || row.textContent).trim();
  }
  function sortableMoved(list, row, said) {
    const rows = [...list.querySelectorAll(":scope > .sortable__row")];
    const where = rows.indexOf(row) + 1;
    announcer("sortable-status", "status").textContent = said || `${sortableLabel(row)}: ${where} of ${rows.length}`;
    list.dispatchEvent(new CustomEvent("sortable-change", { bubbles: true, detail: { order: rows.map((r) => r.dataset.value), moved: row.dataset.value } }));
  }
  function sortableMove(list, row, by) {
    const sibling = by < 0 ? row.previousElementSibling : row.nextElementSibling;
    if (!sibling || !sibling.classList.contains("sortable__row")) {
      announcer("sortable-status", "status").textContent = `${sortableLabel(row)} is already ${by < 0 ? "first" : "last"}`;
      return;
    }
    if (by < 0) sibling.before(row);
    else sibling.after(row);
    sortableMoved(list, row);
  }
  function setupSortables(root = document) {
    root.querySelectorAll(".sortable").forEach((list) => {
      if (list.dataset.ready) return;
      list.dataset.ready = "1";
      list.addEventListener("click", (event) => {
        const button = event.target.closest("[data-move]");
        if (!button || !list.contains(button)) return;
        sortableMove(list, button.closest(".sortable__row"), button.dataset.move === "up" ? -1 : 1);
        button.focus();
      });
      // Dragging by the handle: the row follows the pointer and settles between the rows either side.
      let dragging = null;
      list.addEventListener("pointerdown", (event) => {
        const handle = event.target.closest(".sortable__handle");
        if (!handle || !list.contains(handle) || event.button > 0) return;
        dragging = handle.closest(".sortable__row");
        dragging.classList.add("is-dragging");
        handle.setPointerCapture(event.pointerId);
        event.preventDefault();
      });
      list.addEventListener("pointermove", (event) => {
        if (!dragging) return;
        const rows = [...list.querySelectorAll(":scope > .sortable__row:not(.is-dragging)")];
        const after = rows.find((r) => { const box = r.getBoundingClientRect(); return event.clientY < box.top + box.height / 2; });
        if (after) { if (dragging.nextElementSibling !== after) after.before(dragging); }
        else if (list.lastElementChild !== dragging) list.append(dragging);
      });
      const drop = () => {
        if (!dragging) return;
        dragging.classList.remove("is-dragging");
        sortableMoved(list, dragging);
        dragging = null;
      };
      list.addEventListener("pointerup", drop);
      list.addEventListener("pointercancel", drop);
    });
  }

  /* Load more as the end comes into view (UX-52): infinite scroll that keeps a real Show more button.
     SharedComponents.loadMore(box, { load, items, noun, pageSize, auto, maxAuto, said }) wires one .load-more:
     - The button is always there and always works: keyboard and screen reader users, a setting that asks for the
       button, Reduce motion, a browser without IntersectionObserver, and a page whose script failed all use it.
       Pressing it moves focus to the first new item, so reading carries on there.
     - Otherwise one IntersectionObserver per list watches the box (no scroll handlers) and loads the next page as
       the box comes within 600px of the screen. Focus stays where it was.
     - After maxAuto pages in a row (3) it stops and waits for the button, so the footer stays in reach; the button
       starts a new run. reset() starts again (a new search, a filter or an A to Z jump).
     - While loading, a visible line says "Loading the next 40"; then a polite status says "40 more shown".
     load() fetches and adds the next page and returns how many it added (0 or nothing: nothing more, or busy).
     items: a selector or a function giving the list's items, to find the first new one after Show more.
     auto: true, false or a function read each time (such as the person's setting). Returns { more, reset, destroy }. */
  function loadMoreFocus(item) {
    if (!item) return;
    const to = item.matches("a[href], button") ? item : item.querySelector("a[href]") || item.querySelector("button") || item; // the title link first
    if (!to.matches("a[href], button, input, select, textarea, [tabindex]")) to.setAttribute("tabindex", "-1");
    to.focus();
  }
  function loadMore(box, options = {}) {
    if (!box) return null;
    box._loadMore?.destroy();
    const button = box.matches("button") ? box : box.querySelector("button");
    const holder = box.matches("button") ? box.parentNode : box;
    const size = options.pageSize || 40;
    const maxAuto = options.maxAuto ?? 3;
    const noun = options.noun ? ` ${options.noun}` : "";
    const said = options.said || ((n) => `${n.toLocaleString("en-GB")} more${noun} shown`);
    const items = () => [...(typeof options.items === "function" ? options.items() : options.items ? document.querySelectorAll(options.items) : [])];
    let line = holder?.querySelector(":scope > .load-more__status");
    if (!line && holder) {
      line = document.createElement("p");
      line.className = "load-more__status";
      line.hidden = true;
      if (button) button.before(line);
      else holder.append(line);
    }
    const show = (text) => {
      if (!line) return;
      line.textContent = text || "";
      line.hidden = !text;
    };
    const tell = (words) => {
      const region = announcer("load-more-status", "status");
      region.textContent = "";
      setTimeout(() => (region.textContent = words), 50);
    };
    let busy = false;
    let run = 0;
    let paused = false;
    let watch = null;
    const shown = () => box.isConnected && !box.hidden && !box.closest("[hidden]");
    const autoOn = () => (typeof options.auto === "function" ? options.auto() : options.auto !== false) && !motionStill();
    const look = () => {
      if (!watch) return;
      watch.unobserve(box);
      watch.observe(box);
    };

    async function more(byButton) {
      if (busy || !shown()) return 0;
      busy = true;
      const before = items().length;
      button?.setAttribute("aria-disabled", "true"); // not disabled, so focus stays on it
      show(`Loading the next ${size.toLocaleString("en-GB")}${noun}`);
      let n = 0;
      try {
        n = Number(await options.load?.()) || 0;
      } catch {
        busy = false;
        paused = true;
        button?.removeAttribute("aria-disabled");
        show(`The next ${size.toLocaleString("en-GB")}${noun} could not be loaded. Select Show more to try again.`);
        tell(`The next ${size.toLocaleString("en-GB")}${noun} could not be loaded`);
        return 0;
      }
      busy = false;
      button?.removeAttribute("aria-disabled");
      show("");
      if (!n) return 0;
      let words = said(n);
      if (byButton) {
        run = 0;
        paused = false;
        loadMoreFocus(items()[before]);
      } else {
        run += 1;
        if (run >= maxAuto && shown()) {
          paused = true;
          show("Paused here so you can reach the end of the page");
          words += ". Paused here so you can reach the end of the page";
        }
      }
      tell(words);
      if (!paused) look(); // still near the end (a short page, a tall screen): look again, with no scroll handler
      return n;
    }
    const onClick = (event) => {
      event.preventDefault();
      if (button.getAttribute("aria-disabled") !== "true") more(true);
    };
    button?.addEventListener("click", onClick);
    if ("IntersectionObserver" in window) {
      watch = new IntersectionObserver((seen) => {
        if (!paused && !busy && seen.some((s) => s.isIntersecting) && autoOn()) more(false);
      }, { rootMargin: options.rootMargin || "0px 0px 600px 0px" });
      watch.observe(box);
    }
    const handle = {
      more: () => more(true),
      reset() {
        run = 0;
        paused = false;
        show("");
        look();
      },
      destroy() {
        watch?.disconnect();
        button?.removeEventListener("click", onClick);
        delete box._loadMore;
      },
      get paused() {
        return paused;
      },
    };
    box._loadMore = handle;
    return handle;
  }

  /* Side tree (.side-tree): the folding side menu is details and summary, so it needs no script. This only makes
     sure the page you are on is shown: its area and group open, and the link in view inside a menu that scrolls
     (only the menu scrolls, never the page). */
  function setupSideTrees(root = document) {
    root.querySelectorAll(".side-tree").forEach((tree) => {
      if (tree.dataset.ready) return;
      tree.dataset.ready = "1";
      const here = tree.querySelector('a[aria-current="page"]');
      if (!here) return;
      for (let d = here.closest("details"); d; d = d.parentElement.closest("details")) d.open = true;
      const box = tree.closest("[data-side-scroll]") || tree;
      if (box.scrollHeight > box.clientHeight) box.scrollTop = here.offsetTop - box.offsetTop - box.clientHeight / 3;
    });
  }

  /* Problem solver (.solver[data-solver]): with no script, the whole tree of questions is a nested list of links.
     With it, one question at a time: each answer that leads to another question is a button, each that leads to an
     article is a link. The new question's heading takes the focus and a polite message says which question it is;
     Back returns to the last question with the focus on the answer chosen; Start again goes back to the first. */
  function setupSolvers(root = document) {
    root.querySelectorAll(".solver[data-solver]").forEach((solver) => {
      if (solver.dataset.ready) return;
      solver.dataset.ready = "1";
      const tree = solver.querySelector(".solver__node");
      if (!tree) return;
      const live = announcer("solver-announcer", "status");
      const step = document.createElement("div");
      step.className = "solver__step";
      const path = [];
      const show = (node, focusChoice) => {
        step.replaceChildren();
        const depth = path.length + 1;
        const progress = document.createElement("p");
        progress.className = "solver__progress";
        progress.textContent = `Question ${depth}`;
        const h = document.createElement("h2");
        h.tabIndex = -1;
        h.textContent = node.querySelector(":scope > .solver__question").textContent;
        const list = document.createElement("ul");
        list.className = "solver__options";
        let again = null;
        node.querySelectorAll(":scope > .solver__answers > li").forEach((li, i) => {
          const item = document.createElement("li");
          const link = li.querySelector(":scope > a");
          const next = li.querySelector(":scope > .solver__node");
          if (next) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "btn";
            b.textContent = li.querySelector(":scope > .solver__choice").textContent;
            b.addEventListener("click", () => { path.push([node, i]); show(next); });
            item.append(b);
            if (focusChoice === i) again = b;
          } else if (link) {
            const a = link.cloneNode(true);
            a.className = "btn";
            item.append(a);
            if (focusChoice === i) again = a;
          }
          list.append(item);
        });
        const nav = document.createElement("div");
        nav.className = "solver__nav";
        if (path.length) {
          const back = document.createElement("button");
          back.type = "button";
          back.className = "btn btn--quiet";
          back.textContent = "Back";
          back.addEventListener("click", () => { const [prev, i] = path.pop(); show(prev, i); });
          const restart = document.createElement("button");
          restart.type = "button";
          restart.className = "btn btn--quiet";
          restart.textContent = "Start again";
          restart.addEventListener("click", () => { path.length = 0; show(tree); });
          nav.append(back, restart);
        }
        step.append(progress, h, list, nav);
        if (focusChoice !== undefined && again) again.focus();
        else if (solver.classList.contains("is-live")) h.focus();
        if (solver.classList.contains("is-live")) {
          live.textContent = "";
          setTimeout(() => { live.textContent = `Question ${depth}: ${h.textContent}`; }, 50);
        }
      };
      tree.hidden = true;
      solver.append(step);
      show(tree);
      solver.classList.add("is-live");
    });
  }

  /* Header fit (DASH-437): the header gives way in steps when its items do not fit, instead of cutting menu items off
     or squeezing the search box to a few letters. Each step is tried only while something still does not fit:
       1. the level 1 menu shows icons only (.menu-tabs.is-compact; the names stay as tooltips and for screen readers);
       2. the search box becomes the Search button (.site-header.is-search-folded), opening it as a row under the header;
       3. Help and Display show their icons only (.is-actions-compact);
       4. the level 1 menu moves into the Menu button's slide-out (.is-crowded), as on phones.
     A level 2 menu (.site-header__tabs) shows icons only when its names do not fit. It measures again whenever
     anything in the header changes size: the window, the text size or spacing chosen in Display, a name arriving
     after the page loads, the font loading. One ResizeObserver, no timers. */
  /* A menu row that shows icons only (DASH-437, 26 November 2026): each icon-only tab gets the tooltip (data-tooltip, on hover and
     keyboard focus) except the current one, which shows its name; the current tab is brought into view when the row changes
     size; a fade shows which edge has more; the arrow keys, Home and End move between the tabs (Tab still reaches each one).
     The row's own listeners are added once. */
  function tabsEdges(nav) {
    const compact = nav.classList.contains("is-compact");
    for (const a of nav.querySelectorAll("a")) {
      if (compact && a.getAttribute("aria-current") !== "page" && a !== document.activeElement) a.dataset.tooltip = a.textContent.trim();
      else delete a.dataset.tooltip;
    }
    if (!nav.dataset.tabsReady) {
      nav.dataset.tabsReady = "1";
      nav.addEventListener("keydown", (e) => {
        const links = [...nav.querySelectorAll("a")], at = links.indexOf(document.activeElement);
        const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: links.length - 1 }[e.key];
        if (at < 0 || e.altKey || e.ctrlKey || e.metaKey || !links[to]) return;
        e.preventDefault();
        links[to].focus();
      });
      nav.addEventListener("focusin", (e) => {
        delete e.target.dataset.tooltip;
        requestAnimationFrame(() => {  // keep the tab with focus clear of the fade
          const r = document.activeElement.getBoundingClientRect(), b = nav.getBoundingClientRect(), pad = nav.matches(".can-scroll-start, .can-scroll-end") ? 28 : 0;
          if (r.left < b.left + pad) nav.scrollLeft += r.left - b.left - pad;
          else if (r.right > b.right - pad) nav.scrollLeft += r.right - b.right + pad;
        });
      });
      nav.addEventListener("focusout", () => tabsEdges(nav));
      nav.addEventListener("scroll", () => tabsFade(nav), { passive: true });
    }
    const cur = nav.querySelector('a[aria-current="page"]');
    if (compact && cur && !nav.contains(document.activeElement)) {  // the current tab comes into view
      const r = cur.getBoundingClientRect(), b = nav.getBoundingClientRect();
      if (r.left < b.left || r.right > b.right) nav.scrollLeft += r.left - b.left - (b.width - r.width) / 2;
    }
    tabsFade(nav);
  }
  function tabsFade(nav) {
    const max = nav.scrollWidth - nav.clientWidth;
    nav.classList.toggle("can-scroll-start", max > 1 && nav.scrollLeft > 1);
    nav.classList.toggle("can-scroll-end", max > 1 && nav.scrollLeft < max - 1);
  }
  const HEADER_STEPS = ["is-search-folded", "is-actions-compact", "is-crowded"];
  function fitHeader(header) {
    if (!header || header.classList.contains("is-search-open")) return;
    const bar = header.querySelector(".site-header__bar");
    const main = bar?.querySelector(":scope > .menu-tabs");
    const input = bar?.querySelector(".site-header__search input");
    const shown = (e) => !!e && e.getClientRects().length > 0;
    const overflows = (e) => shown(e) && e.scrollWidth > e.clientWidth + 1;
    const narrow = () => shown(input) && input.clientWidth < Math.max(150, 6 * parseFloat(getComputedStyle(input).fontSize));
    const fits = () => !overflows(main) && !overflows(bar) && !narrow();
    header.classList.remove(...HEADER_STEPS);
    header.querySelectorAll(".menu-tabs").forEach((nav) => nav.classList.remove("is-compact"));
    header.querySelectorAll(".site-header__tabs .menu-tabs").forEach((nav) => {
      nav.classList.toggle("is-compact", overflows(nav));
      tabsEdges(nav);
    });
    const steps = [() => main?.classList.add("is-compact"), ...HEADER_STEPS.map((step) => () => header.classList.add(step))];
    for (const step of steps) {
      if (fits()) break;
      step();
    }
  }
  function setupHeaderFit(root = document) {
    root.querySelectorAll(".site-header").forEach((header) => {
      if (header.dataset.fitReady) return;
      header.dataset.fitReady = "1";
      let queued = false;
      const fit = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => { queued = false; fitHeader(header); });
      };
      const watch = new ResizeObserver(fit);
      const bar = header.querySelector(".site-header__bar");
      if (bar) [bar, ...bar.children].forEach((e) => watch.observe(e));
      header.querySelectorAll(".menu-tabs a, .site-header__actions > *").forEach((e) => watch.observe(e));
      document.fonts?.ready.then(fit);
      fitHeader(header);
    });
  }

  /* ---- Added on 20 November 2026: log viewer, tabs, combobox, sparkline and gauge, pagination, error summary,
     secret field, schedule picker, tag input, popover and alerts, page banner, tooltip and command palette. Each
     part waits until it is on the page, and listens only while it is open. LIBRARY.md has the rules.

     Parts (22 November 2026, Starboard DASH-507): a region from "part: name" to "/part" can be left out of this
     file and loaded as its own file, only on the pages that use it. tools/parts.py makes the two forms from this one
     source: the core (this file without the parts) and parts/name.js for each. A part reaches the helpers below
     through SharedComponents.kit, adds its own set-up with SharedComponents.addSetup, and puts what it exports on
     SharedComponents. A line that ends "// part" belongs to the parts and is left out of the core.
     LIBRARY.md, Parts, has the rules. ---- */
  const num = (n) => Number(n).toLocaleString("en-GB");
  const fold = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const andList = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
  /* Counts and clock times in words. plural(3, "disk") is "3 disks"; plural(1, "series", "series") is "1 series"; the
     words may be one array, plural(n, ["film", "films"]). The number has its thousands separator (1,250 files).
     clock(date) is the time of day as 14:05, the same everywhere; with no date it is now. */
  const plural = (n, one, many) => {
    const [single, several] = Array.isArray(one) ? one : [one, many || `${one}s`];
    return `${num(n)} ${Number(n) === 1 ? single : several}`;
  };
  const clock = (when = new Date()) => new Date(when).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  /* Say something through the shared polite region (or the alert region when urgent). Never put a secret in it. */
  function say(text, urgent = false) {
    const region = announcer(urgent ? "toast-alert" : "toast-status", urgent ? "alert" : "status");
    region.textContent = "";
    setTimeout(() => (region.textContent = text), 50);
  }
  // A part's own polite region, inside it, so it is still heard inside a modal dialog.
  function ownStatus(box) {
    let region = box.querySelector(":scope > .visually-hidden[role='status']");
    if (!region) {
      region = document.createElement("p");
      region.className = "visually-hidden";
      region.setAttribute("role", "status");
      box.append(region);
    }
    return (text) => {
      region.textContent = "";
      setTimeout(() => (region.textContent = text), 50);
    };
  }

  /* part: log-view; exports: logView; setup: setupLogViews first */
  /* Log viewer: SharedComponents.logView(box, { lines, maxLines, show, fileName }) returns { add(lines), clear() }.
     Lines are strings ("12:01:03 ERROR Disk 3 did not answer") or { time, level, text }; levels are error, warning,
     info and debug. It keeps the newest maxLines (10,000) and draws only the newest `show` (1,000) that match, with
     Show earlier lines for more. New lines are drawn by themselves, never the whole list again. Following keeps the
     newest line in view; scrolling up pauses it. New errors are said politely, and only while following. */
  const LOG_LEVELS = { error: "Error", warning: "Warning", info: "Info", debug: "Debug" };
  const LOG_WORDS = /^(fatal|crit\w*|err\w*)$/i;
  function logLine(line) {
    if (typeof line !== "string") {
      const level = LOG_LEVELS[line.level] ? line.level : "info";
      const text = String(line.text ?? "");
      return { time: String(line.time ?? ""), level, text, low: text.toLowerCase() };
    }
    const m = /^(\S+(?: \d\d:\d\d:\d\d\S*)?)\s+\[?([A-Za-z]+)\]?:?\s+(.*)$/.exec(line);
    let level = "info";
    if (m) {
      const word = m[2];
      if (LOG_WORDS.test(word)) level = "error";
      else if (/^warn/i.test(word)) level = "warning";
      else if (/^(debug|trace)$/i.test(word)) level = "debug";
      else if (!/^(info|notice)$/i.test(word)) return { time: "", level, text: line, low: line.toLowerCase() };
      return { time: m[1], level, text: m[3], low: m[3].toLowerCase() };
    }
    return { time: "", level, text: line, low: line.toLowerCase() };
  }
  function logView(box, options = {}) {
    if (box.logView) return box.logView;
    const max = options.maxLines || Number(box.dataset.maxLines) || 10000;
    const step = options.show || Number(box.dataset.show) || 1000;
    const scroller = box.querySelector(".log-view__scroll");
    const list = box.querySelector(".log-view__lines");
    const search = box.querySelector("[data-log-search]");
    const levels = [...box.querySelectorAll("[data-log-level]")];
    const follow = box.querySelector("[data-log-follow]");
    const wrap = box.querySelector("[data-log-wrap]");
    const download = box.querySelector("[data-log-download]");
    const countLine = box.querySelector("[data-log-count]");
    [...levels, follow, wrap].forEach((b) => b && (b.dataset.ready = "1")); // not the filter chips' own toggling
    const all = [];
    let term = "";
    let limit = step;
    let hits = 0;
    let drawn = 0;
    let paused = false;
    let fresh = [];
    let errTimer = null;
    let earlier = null;
    const pressed = (b) => !b || b.getAttribute("aria-pressed") === "true";
    const following = () => follow && pressed(follow) && !paused;
    let on = new Set(levels.length ? levels.filter(pressed).map((b) => b.dataset.logLevel) : Object.keys(LOG_LEVELS));
    const termOk = (l) => !term || l.low.includes(term);
    const shows = (l) => on.has(l.level) && termOk(l);
    function draw(l) {
      const li = document.createElement("li");
      li.className = "log-view__line";
      li.dataset.level = l.level;
      const time = document.createElement("span");
      time.className = "log-view__time";
      time.textContent = l.time;
      const level = document.createElement("span");
      level.className = "log-view__level";
      level.textContent = LOG_LEVELS[l.level];
      const text = document.createElement("span");
      text.className = "log-view__text";
      if (term) {
        let i = 0;
        for (let at = l.low.indexOf(term); at !== -1; at = l.low.indexOf(term, i)) {
          text.append(l.text.slice(i, at));
          const mark = document.createElement("mark");
          mark.className = "log-view__match";
          mark.textContent = l.text.slice(at, at + term.length);
          text.append(mark);
          i = at + term.length;
        }
        text.append(l.text.slice(i));
      } else text.textContent = l.text;
      li.append(time, level, text);
      l.node = li;
      return li;
    }
    function counts() {
      const n = { error: 0, warning: 0, info: 0, debug: 0 };
      for (const l of all) if (termOk(l)) n[l.level]++;
      for (const b of levels) {
        const c = b.querySelector("[data-count]");
        if (c) c.textContent = num(n[b.dataset.logLevel] || 0);
      }
    }
    function sayCount() {
      if (!countLine) return;
      const filtered = term || on.size < Object.keys(LOG_LEVELS).length;
      let words = filtered ? `${num(hits)} of ${num(all.length)} lines match` : `${num(all.length)} lines`;
      if (drawn < hits) words += `. Showing the newest ${num(drawn)}`;
      if (follow && !following()) words += ". Following is paused";
      countLine.textContent = `${words}.`;
    }
    function earlierRow() {
      if (drawn >= hits) {
        earlier?.remove();
        earlier = null;
        return;
      }
      if (!earlier) {
        earlier = document.createElement("li");
        earlier.className = "log-view__earlier";
        earlier.innerHTML = '<button class="btn" type="button"></button>';
        earlier.firstChild.addEventListener("click", () => {
          const before = scroller.scrollHeight;
          limit += step;
          render();
          scroller.scrollTop += scroller.scrollHeight - before;
          (earlier?.firstChild || scroller).focus();
        });
      }
      earlier.firstChild.textContent = `Show ${num(Math.min(step, hits - drawn))} earlier lines`;
      list.prepend(earlier);
    }
    function toEnd() {
      if (following()) scroller.scrollTop = scroller.scrollHeight;
    }
    function render() {
      on = new Set(levels.length ? levels.filter(pressed).map((b) => b.dataset.logLevel) : Object.keys(LOG_LEVELS));
      const matched = all.filter(shows);
      hits = matched.length;
      const from = Math.max(0, hits - limit);
      drawn = hits - from;
      const frag = document.createDocumentFragment();
      for (let i = from; i < hits; i++) frag.append(draw(matched[i]));
      if (!hits) {
        const empty = document.createElement("li");
        empty.className = "log-view__empty";
        empty.textContent = all.length ? "No lines match. Change the search or the levels." : "No lines yet.";
        frag.append(empty);
      }
      earlier = null;
      list.replaceChildren(frag);
      earlierRow();
      counts();
      sayCount();
      toEnd();
    }
    function add(lines) {
      const frag = document.createDocumentFragment();
      for (const raw of [].concat(lines)) {
        const l = logLine(raw);
        all.push(l);
        if (shows(l)) {
          hits++;
          drawn++;
          frag.append(draw(l));
        }
        if (l.level === "error" && following()) fresh.push(l);
      }
      if (all.length > max) {
        for (const old of all.splice(0, all.length - max)) {
          if (shows(old)) hits--;
          if (old.node?.isConnected) {
            old.node.remove();
            drawn--;
          }
        }
      }
      list.querySelector(".log-view__empty")?.remove();
      list.append(frag);
      while (drawn > limit) {
        const first = earlier ? earlier.nextElementSibling : list.firstElementChild;
        if (!first) break;
        first.remove();
        drawn--;
      }
      earlierRow();
      counts();
      sayCount();
      toEnd();
      if (fresh.length && !errTimer) {
        errTimer = setTimeout(() => {
          const n = fresh.length;
          const newest = fresh[n - 1].text.slice(0, 120);
          say(n === 1 ? `New error: ${newest}` : `${n} new errors. The newest: ${newest}`);
          fresh = [];
          errTimer = null;
        }, 1500);
      }
    }
    function setFollow(value) {
      paused = !value;
      follow?.setAttribute("aria-pressed", String(value));
      sayCount();
      toEnd();
    }
    let typing = null;
    search?.addEventListener("input", () => {
      clearTimeout(typing);
      typing = setTimeout(() => {
        term = search.value.trim().toLowerCase();
        limit = step;
        render();
        say(term ? `${num(hits)} ${hits === 1 ? "line matches" : "lines match"}` : `${num(hits)} lines`);
      }, 200);
    });
    for (const b of levels)
      b.addEventListener("click", () => {
        b.setAttribute("aria-pressed", String(!pressed(b)));
        limit = step;
        render();
      });
    follow?.addEventListener("click", () => setFollow(!following()));
    wrap?.addEventListener("click", () => {
      const now = !pressed(wrap);
      wrap.setAttribute("aria-pressed", String(now));
      box.toggleAttribute("data-wrap", now);
      toEnd();
    });
    // Only a move up by the person pauses following; text growing as fonts load or the box narrows does not.
    let lastTop = 0;
    scroller.addEventListener("scroll", () => {
      const atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 24;
      if (following() && !atEnd && scroller.scrollTop < lastTop - 4) setFollow(false);
      lastTop = scroller.scrollTop;
    }, { passive: true });
    if (window.ResizeObserver) new ResizeObserver(toEnd).observe(list);
    download?.addEventListener("click", () => {
      const text = all.map((l) => [l.time, LOG_LEVELS[l.level].toUpperCase(), l.text].filter(Boolean).join(" ")).join("\n");
      const url = URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = options.fileName || box.dataset.file || "log.txt";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    if (follow) paused = !pressed(follow);
    box.toggleAttribute("data-wrap", pressed(wrap) && Boolean(wrap));
    render();
    if (options.lines) add(options.lines);
    box.logView = {
      add,
      clear() {
        all.length = 0;
        limit = step;
        render();
      },
      get size() {
        return all.length;
      },
    };
    return box.logView;
  }
  function setupLogViews(root = document) {
    root.querySelectorAll(".log-view[data-log-view]").forEach((box) => logView(box));
  }
  /* /part */

  /* part: tabs; exports: setupTabs; setup: setupTabs */
  /* Tabs (ARIA tabs pattern): .tabs > [role=tablist] > [role=tab][aria-controls], and [role=tabpanel]s. One Tab stop
     for the list; Left and Right move round, Home and End go to the ends. Moving chooses the tab (automatic), or
     with data-activation="manual" Enter or Space chooses it, for panels that take a moment to fill. A link to a
     panel's id opens its tab. Fires tabs-change with { tab, panel }. */
  function setupTabs(root = document) {
    root.querySelectorAll(".tabs").forEach((box) => {
      if (box.dataset.ready) return;
      const list = box.querySelector('[role="tablist"]');
      const tabs = list ? [...list.querySelectorAll('[role="tab"]')] : [];
      if (!tabs.length) return;
      box.dataset.ready = "1";
      const manual = box.dataset.activation === "manual";
      const panelOf = (tab) => document.getElementById(tab.getAttribute("aria-controls"));
      const choose = (tab, focus = true) => {
        for (const t of tabs) {
          const chosen = t === tab;
          t.setAttribute("aria-selected", String(chosen));
          t.tabIndex = chosen ? 0 : -1;
          const panel = panelOf(t);
          if (panel) panel.hidden = !chosen;
        }
        if (focus) tab.focus();
        box.dispatchEvent(new CustomEvent("tabs-change", { detail: { tab, panel: panelOf(tab) } }));
      };
      const linked = location.hash && tabs.find((t) => `#${t.getAttribute("aria-controls")}` === location.hash);
      choose(linked || tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0], false);
      list.addEventListener("click", (event) => {
        const tab = event.target.closest('[role="tab"]');
        if (tab) choose(tab);
      });
      list.addEventListener("keydown", (event) => {
        const at = tabs.indexOf(document.activeElement);
        if (at < 0) return;
        const keys = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 };
        if (manual && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          choose(tabs[at]);
          return;
        }
        if (!(event.key in keys)) return;
        event.preventDefault();
        const tab = tabs[(keys[event.key] + tabs.length) % tabs.length];
        if (manual) tab.focus();
        else choose(tab);
      });
    });
  }
  /* /part */

  /* part: combobox; exports: combobox; setup: setupComboboxes */
  /* Combobox (ARIA 1.2, a list that filters as you enter text, without choosing by itself): SharedComponents.combobox
     (box, { options, onChoose, always }) or .combobox[data-combobox] with role="option" items in the markup. Focus
     stays in the box: Down and Up move through the list (Down opens it, Alt and Down only opens it), Enter chooses,
     Escape closes the list and then clears the box, Tab leaves. The number found is said politely, and "No <noun>
     match" shows when nothing does. On leaving, an exact name is chosen; anything else goes back to the choice.
     Fires combobox-change with { value, label }. Returns { setOptions, open, close, input }. */
  function combobox(box, options = {}) {
    if (box.combobox) return box.combobox;
    const input = box.querySelector('[role="combobox"]');
    const popup = box.querySelector(".combobox__popup");
    const list = box.querySelector('[role="listbox"]');
    const none = box.querySelector(".combobox__none");
    const toggle = box.querySelector(".combobox__toggle");
    const hidden = box.querySelector('input[type="hidden"]');
    const noun = box.dataset.noun || "options";
    const one = box.dataset.nounOne || "option";
    const always = options.always || box.hasAttribute("data-always-open");
    const tell = ownStatus(box);
    let items = options.options || [...list.querySelectorAll('[role="option"]')].map((o) => ({
      value: o.dataset.value ?? o.textContent.trim(),
      label: o.textContent.trim(),
      hint: o.dataset.hint || "",
      keywords: o.dataset.keywords || o.dataset.hint || "", // a name in its own language matches too
    }));
    let chosen = items.find((i) => hidden && i.value === hidden.value) || items.find((i) => i.label === input.value) || null;
    let shown = [];
    let active = -1;
    let timer = null;
    const isOpen = () => !popup.hidden;
    function draw() {
      const q = fold(input.value.trim());
      const words = (i) => fold(`${i.label} ${i.keywords || ""}`);
      shown = q && !(chosen && input.value === chosen.label) ? items.filter((i) => words(i).includes(q)) : items.slice();
      const frag = document.createDocumentFragment();
      shown.slice(0, options.max || 200).forEach((item, n) => {
        const li = document.createElement("li");
        li.id = `${list.id}-${n}`;
        li.className = "combobox__option";
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(item === chosen));
        const at = q ? fold(item.label).indexOf(q) : -1;
        const label = document.createElement("span");
        if (at >= 0 && !(chosen && input.value === chosen.label)) {
          const mark = document.createElement("mark");
          mark.textContent = item.label.slice(at, at + q.length);
          label.append(item.label.slice(0, at), mark, item.label.slice(at + q.length));
        } else label.textContent = item.label;
        li.append(label);
        if (item.hint) {
          const hint = document.createElement("span");
          hint.className = "combobox__hint";
          hint.textContent = item.hint;
          li.append(hint);
        }
        frag.append(li);
      });
      shown = shown.slice(0, options.max || 200);
      list.replaceChildren(frag);
      list.hidden = !shown.length;
      if (none) {
        none.hidden = shown.length > 0;
        none.textContent = `No ${noun} match "${input.value.trim()}"`;
      }
      active = -1;
      input.removeAttribute("aria-activedescendant");
    }
    function open() {
      if (isOpen()) return;
      popup.hidden = false;
      input.setAttribute("aria-expanded", "true");
    }
    function close() {
      if (always) return;
      popup.hidden = true;
      input.setAttribute("aria-expanded", "false");
      active = -1;
      input.removeAttribute("aria-activedescendant");
    }
    function move(to) {
      if (!shown.length) return;
      active = (to + shown.length) % shown.length;
      [...list.children].forEach((o, n) => o.classList.toggle("is-active", n === active));
      const option = list.children[active];
      input.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    }
    function choose(n) {
      const item = shown[n];
      if (!item) return;
      chosen = item;
      if (options.onChoose) options.onChoose(item);
      else {
        input.value = item.label;
        if (hidden) hidden.value = item.value;
      }
      close();
      box.dispatchEvent(new CustomEvent("combobox-change", { bubbles: true, detail: item }));
    }
    input.addEventListener("input", () => {
      draw();
      open();
      clearTimeout(timer);
      timer = setTimeout(() => tell(shown.length ? `${num(shown.length)} ${shown.length === 1 ? one : noun} found` : none?.textContent || `No ${noun} match`), 500);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!isOpen()) {
          draw();
          open();
          if (event.altKey) return;
        }
        move(event.key === "ArrowDown" ? active + 1 : active < 0 ? shown.length - 1 : active - 1);
      } else if (event.key === "Enter") {
        if (isOpen() && active >= 0) {
          event.preventDefault();
          choose(active);
        } else if (always && shown.length) {
          event.preventDefault();
          choose(0);
        }
      } else if (event.key === "Escape") {
        if (always) return; // the dialog it sits in closes
        event.preventDefault();
        event.stopPropagation();
        if (isOpen()) close();
        else {
          input.value = "";
          chosen = null;
          if (hidden) hidden.value = "";
        }
      } else if (event.key === "Tab") close();
    });
    list.addEventListener("mousedown", (event) => event.preventDefault()); // keep the focus in the box
    list.addEventListener("click", (event) => {
      const option = event.target.closest('[role="option"]');
      if (option) choose([...list.children].indexOf(option));
    });
    toggle?.addEventListener("click", () => {
      if (isOpen()) close();
      else {
        draw();
        open();
      }
      input.focus();
    });
    box.addEventListener("focusout", (event) => {
      if (always || box.contains(event.relatedTarget)) return;
      close();
      const exact = items.find((i) => fold(i.label) === fold(input.value.trim()));
      if (exact && exact !== chosen) {
        shown = [exact];
        choose(0);
      } else if (!input.value.trim()) {
        chosen = null;
        if (hidden) hidden.value = "";
      } else if (!exact) input.value = chosen ? chosen.label : "";
    });
    draw();
    if (always) open();
    else close();
    box.combobox = {
      input,
      open,
      close,
      setOptions(next) {
        items = next;
        draw();
      },
    };
    return box.combobox;
  }
  function setupComboboxes(root = document) {
    root.querySelectorAll(".combobox[data-combobox]").forEach((box) => combobox(box));
  }
  /* /part */

  /* part: charts; exports: sparkline, gauge; setup: setupCharts */
  /* Sparkline: sparkline(svg, values, { period, unit, min, max }) draws a small line in a stat tile and writes the
     numbers in words into the tile's .stat__trend ("Last hour: 18% to 42%, lowest 12%, highest 61%"), which is what
     screen readers read; the drawing is hidden from them. Markup alone works too: data-values="18,22,…" on the svg.
     Gauge: gauge(el, value) sets a .gauge's arc and its words; data-max, data-unit, and data-warn and data-danger
     (the levels where its tone changes) on the element. */
  function sparkline(svg, values, options = {}) {
    const v = values.map(Number).filter(Number.isFinite);
    if (v.length < 2) return "";
    const unit = options.unit ?? svg.dataset.unit ?? "";
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    const min = options.min ?? (svg.dataset.min !== undefined ? Number(svg.dataset.min) : lo);
    const max = options.max ?? (svg.dataset.max !== undefined ? Number(svg.dataset.max) : hi);
    const span = max - min || 1;
    const w = 100;
    const h = 32;
    const pts = v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(2)} ${(h - 2 - ((x - min) / span) * (h - 4)).toFixed(2)}`);
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.innerHTML = `<path class="sparkline__area" d="M0 ${h} L${pts.join(" L")} L${w} ${h}Z"/><polyline class="sparkline__line" points="${pts.join(" ")}"/>`;
    const say1 = (x) => `${num(Number(x.toFixed(1)))}${unit}`;
    const words = `${options.period || svg.dataset.period || "Recently"}: ${say1(v[0])} to ${say1(v[v.length - 1])}, lowest ${say1(lo)}, highest ${say1(hi)}`;
    const out = options.words || svg.closest(".stat, .chart, figure")?.querySelector(".stat__trend");
    if (out) out.textContent = words;
    return words;
  }
  function gauge(el, value, options = {}) {
    const max = options.max ?? Number(el.dataset.max || 100);
    const unit = options.unit ?? el.dataset.unit ?? "%";
    const pct = Math.max(0, Math.min(100, (Number(value) / max) * 100));
    el.querySelector(".gauge__fill")?.setAttribute("stroke-dasharray", `${pct.toFixed(1)} 100`);
    const words = el.querySelector(".gauge__value");
    if (words) words.textContent = options.text ?? `${num(Math.round(Number(value)))}${unit}`;
    const warn = el.dataset.warn !== undefined ? Number(el.dataset.warn) : Infinity;
    const danger = el.dataset.danger !== undefined ? Number(el.dataset.danger) : Infinity;
    if (warn !== Infinity || danger !== Infinity) {
      if (value >= danger) el.dataset.tone = "danger";
      else if (value >= warn) el.dataset.tone = "warning";
      else delete el.dataset.tone;
    }
  }
  function setupCharts(root = document) {
    root.querySelectorAll("svg.sparkline[data-values]").forEach((svg) => {
      if (svg.dataset.ready) return;
      svg.dataset.ready = "1";
      sparkline(svg, svg.dataset.values.split(","));
    });
    root.querySelectorAll(".gauge[data-value]").forEach((el) => {
      if (el.dataset.ready) return;
      el.dataset.ready = "1";
      gauge(el, Number(el.dataset.value));
    });
  }
  /* /part */

  /* part: pagination; exports: pagination */
  /* Pagination: pagination(nav, { page, pageSize, total, noun, sizes, href, onPage, onSize, focus }) draws the
     links and "Showing 21 to 40 of 312". With href(page) each is a real link; with onPage(page) the page changes in
     place, says the new place politely and moves focus to `focus` (the table or its heading) or the current page. */
  function pagination(nav, o) {
    const sizes = o.sizes || [20, 50, 100];
    const last = Math.max(1, Math.ceil(o.total / o.pageSize));
    const page = Math.min(Math.max(1, o.page), last);
    const from = o.total ? (page - 1) * o.pageSize + 1 : 0;
    const to = Math.min(o.total, page * o.pageSize);
    const summary = `Showing ${num(from)} to ${num(to)} of ${num(o.total)}${o.noun ? ` ${escapeHtml(o.noun)}` : ""}`;
    const want = [...new Set([1, page - 1, page, page + 1, last])].filter((p) => p >= 1 && p <= last).sort((a, b) => a - b);
    const pages = [];
    want.forEach((p, i) => {
      if (i && p - want[i - 1] === 2) pages.push(p - 1);
      else if (i && p - want[i - 1] > 2) pages.push(0);
      pages.push(p);
    });
    const link = (p, inner, extra = "") =>
      `<a class="pagination__link" href="${escapeHtml(o.href ? o.href(p) : `#page-${p}`)}" data-page="${p}"${extra}>${inner}</a>`;
    const id = nav.id || (nav.id = `pages-${Math.random().toString(36).slice(2, 8)}`);
    let html = `<p class="pagination__summary">${summary}</p><ul class="pagination__pages">`;
    if (page > 1) html += `<li>${link(page - 1, `${sprite("chevron-left")}Previous<span class="visually-hidden"> page</span>`, ' rel="prev"')}</li>`;
    for (const p of pages)
      html += p
        ? `<li${p !== page && p !== 1 && p !== last ? ' class="pagination__near"' : ""}>${link(p, num(p), p === page ? ` aria-current="page" aria-label="Page ${p}, current page"` : ` aria-label="Page ${p}"`)}</li>`
        : '<li class="pagination__gap" aria-hidden="true">…</li>';
    if (page < last) html += `<li>${link(page + 1, `Next<span class="visually-hidden"> page</span>${sprite("chevron-right")}`, ' rel="next"')}</li>`;
    html += "</ul>";
    if (o.onSize)
      html += `<div class="pagination__size"><label for="${id}-size">Rows per page</label><select class="select" id="${id}-size">${sizes
        .map((s) => `<option${s === o.pageSize ? " selected" : ""}>${s}</option>`)
        .join("")}</select></div>`;
    nav.innerHTML = html;
    if (o.onPage)
      nav.querySelectorAll("[data-page]").forEach((a) =>
        a.addEventListener("click", (event) => {
          event.preventDefault();
          const next = Number(a.dataset.page);
          o.onPage(next);
          pagination(nav, { ...o, page: next });
          (o.focus || nav.querySelector('[aria-current="page"]'))?.focus();
          say(nav.querySelector(".pagination__summary").textContent);
        }),
      );
    nav.querySelector("select")?.addEventListener("change", (event) => {
      const size = Number(event.target.value);
      const first = Math.floor((from - 1) / size) + 1;
      o.onSize(size, first);
      pagination(nav, { ...o, pageSize: size, page: first });
      nav.querySelector("select").focus();
      say(nav.querySelector(".pagination__summary").textContent);
    });
    return { page, last, from, to, summary };
  }
  /* /part */

  /* part: error-summary; exports: showErrors, clearErrors, setFieldError; setup: setupErrorSummaries */
  /* Error summary (after GOV.UK) and field errors. showErrors(form, [{ field: "id", message }]) writes each field's
     .field-error ("Error: " for screen readers), ties it with aria-describedby, sets aria-invalid, fills the form's
     .error-summary with a link to each field, shows it, moves focus to it and puts "Error: " in the page title.
     clearErrors(form) undoes it. A link in the summary moves focus to its field with the label in view. */
  function setFieldError(control, message) {
    const id = `${control.id}-error`;
    let error = document.getElementById(id);
    if (!message) {
      error?.remove();
      control.removeAttribute("aria-invalid");
      const left = (control.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && x !== id);
      if (left.length) control.setAttribute("aria-describedby", left.join(" "));
      else control.removeAttribute("aria-describedby");
      return;
    }
    if (!error) {
      error = document.createElement("p");
      error.className = "field-error";
      error.id = id;
      const field = control.closest(".field, fieldset") || control.parentElement;
      let before = control;
      while (before.parentElement && before.parentElement !== field) before = before.parentElement;
      field.insertBefore(error, before);
    }
    error.innerHTML = `${sprite("circle-alert")}<span><span class="visually-hidden">Error: </span><span></span></span>`;
    error.querySelector("span > span:last-child").textContent = message;
    control.setAttribute("aria-invalid", "true");
    const ids = (control.getAttribute("aria-describedby") || "").split(" ").filter(Boolean);
    if (!ids.includes(id)) control.setAttribute("aria-describedby", [...ids, id].join(" "));
  }
  function clearErrors(form) {
    form.querySelectorAll('[aria-invalid="true"]').forEach((c) => c.id && setFieldError(c, ""));
    const summary = form.querySelector(".error-summary");
    if (summary) summary.hidden = true;
    document.title = document.title.replace(/^Error: /, "");
  }
  function showErrors(form, errors, options = {}) {
    clearErrors(form);
    if (!errors.length) return;
    let summary = form.querySelector(".error-summary");
    if (!summary) {
      summary = document.createElement("div");
      summary.className = "error-summary";
      summary.id = `${form.id || "form"}-errors`;
      form.prepend(summary);
    }
    summary.setAttribute("role", "alert");
    summary.tabIndex = -1;
    summary.setAttribute("aria-labelledby", `${summary.id}-h`);
    summary.innerHTML = `<h2 class="error-summary__title" id="${summary.id}-h">${sprite("circle-alert")}<span></span></h2><ul class="error-summary__list"></ul>`;
    summary.querySelector("h2 span").textContent = options.title || "There is a problem";
    const list = summary.querySelector("ul");
    for (const { field, message } of errors) {
      const control = document.getElementById(field);
      if (control) setFieldError(control, message);
      const li = document.createElement("li");
      li.append(Object.assign(document.createElement("a"), { href: `#${field}` }));
      li.firstChild.textContent = message;
      list.append(li);
    }
    summary.hidden = false;
    if (!document.title.startsWith("Error: ")) document.title = `Error: ${document.title}`;
    summary.focus();
    setupErrorSummaries(summary.parentElement);
  }
  function setupErrorSummaries(root = document) {
    if (document.documentElement.dataset.errorLinks) return;
    document.documentElement.dataset.errorLinks = "1";
    document.addEventListener("click", (event) => {
      const a = event.target.closest('.error-summary a[href^="#"]');
      if (!a) return;
      const control = document.getElementById(a.getAttribute("href").slice(1));
      if (!control) return;
      event.preventDefault();
      const legend = control.closest("fieldset")?.querySelector("legend");
      const label = (control.id && document.querySelector(`label[for="${control.id}"]`)) || legend || control;
      label.scrollIntoView({ block: "start" });
      control.focus({ preventScroll: true });
    });
  }
  /* /part */

  /* part: secret-field; exports: setupSecrets; setup: setupSecrets; needs: error-summary */
  /* Secret field: .secret-field[data-secret] with the input (type="password", readonly), and buttons with
     data-secret-show, data-secret-copy and data-secret-replace. data-name names it ("API key"). Show and Hide say the
     new state politely; Copy confirms in a toast without the value; Replace empties the box to enter a new one, with
     Save and Cancel (Enter and Escape), and fires secret-change with { value } for the app to save. The value is
     never written to an attribute, a message, the page title or the console. Set it with input.value, not in the
     markup, so it is not in the page's source. */
  function setupSecrets(root = document) {
    root.querySelectorAll(".secret-field[data-secret]").forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = "1";
      const input = box.querySelector("input");
      const name = box.dataset.name || "secret";
      const show = box.querySelector("[data-secret-show]");
      const copy = box.querySelector("[data-secret-copy]");
      const replace = box.querySelector("[data-secret-replace]");
      let kept = "";
      let cancel = null;
      const label = (button, words, icon) => {
        // Built from nodes: the name comes from data-name, so it never goes into HTML (CodeQL, 20 November 2026).
        const hidden = Object.assign(document.createElement("span"), { className: "visually-hidden", textContent: ` ${name}` });
        button.innerHTML = sprite(icon);
        button.append(words, hidden);
      };
      const setShown = (shown, tell = true) => {
        input.type = shown ? "text" : "password";
        show?.setAttribute("aria-pressed", String(shown));
        if (show) label(show, shown ? "Hide" : "Show", shown ? "eye-off" : "eye");
        if (tell) say(`${name} ${shown ? "shown" : "hidden"}`);
      };
      const editing = (on) => {
        input.readOnly = !on;
        if (copy) copy.hidden = on;
        if (on) {
          label(replace, "Save", "check");
          replace.classList.add("btn--primary");
          cancel = document.createElement("button");
          cancel.type = "button";
          cancel.className = "btn btn--quiet";
          cancel.textContent = "Cancel";
          cancel.addEventListener("click", () => stop(false));
          replace.after(cancel);
        } else {
          label(replace, "Replace", "pencil");
          replace.classList.remove("btn--primary");
          cancel?.remove();
          cancel = null;
        }
      };
      const stop = (save) => {
        if (save && !input.value.trim()) {
          setFieldError(input, `Enter the new ${name}`);
          input.focus();
          return;
        }
        setFieldError(input, "");
        if (save) {
          const ok = box.dispatchEvent(new CustomEvent("secret-change", { cancelable: true, detail: { value: input.value } }));
          if (ok) say(`${name} replaced`);
        } else {
          input.value = kept;
          say(`${name} not changed`);
        }
        kept = "";
        editing(false);
        setShown(false, false);
        replace.focus();
      };
      if (show) setShown(false, false);
      show?.addEventListener("click", () => setShown(input.type === "password"));
      copy?.addEventListener("click", async () => {
        if (await copyText(input.value)) toast(`${name} copied`);
        else toast(`Your browser did not allow copying`, { tone: "warning", detail: `Select Show, then select the ${name} and copy it.` });
      });
      replace?.addEventListener("click", () => {
        if (!input.readOnly) return stop(true);
        kept = input.value;
        input.value = "";
        editing(true);
        input.focus();
        say(`Enter the new ${name}, then select Save`);
      });
      input.addEventListener("keydown", (event) => {
        if (input.readOnly) return;
        if (event.key === "Enter") {
          event.preventDefault();
          stop(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          stop(false);
        }
      });
    });
  }
  /* /part */

  /* part: schedule; exports: scheduleWords, nextRun, setupSchedules; setup: setupSchedules */
  /* Schedule picker: .schedule[data-schedule] with [data-schedule-repeat] (day, week or hour), [data-schedule-time],
     [data-schedule-minute], day checkboxes valued 0 (Sunday) to 6 in [data-schedule-days], and [data-schedule-words]
     and [data-schedule-next] in a polite status. It reads the choice back in words ("Every weekday at 07:00", "Next:
     tomorrow at 07:00") and fires schedule-change with { repeat, days, time, minute, words }. scheduleWords(value) and
     nextRun(value) are exported for an app's own lists. */
  const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function scheduleWords({ repeat, days = [], time = "", minute = 0 }) {
    if (repeat === "hour") return Number(minute) ? `Every hour at ${Number(minute)} minute${Number(minute) === 1 ? "" : "s"} past` : "Every hour, on the hour";
    if (!time) return "Choose a time";
    if (repeat === "day" || days.length === 7) return `Every day at ${time}`;
    if (!days.length) return "No days chosen. Choose at least one day";
    const order = [...days].map(Number).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    if (order.join() === "1,2,3,4,5") return `Every weekday at ${time}`;
    return `Every ${andList(order.map((d) => DAY_NAMES[d]))} at ${time}`;
  }
  function nextRun({ repeat, days = [], time = "", minute = 0 }, now = new Date()) {
    if (repeat === "hour") {
      const t = new Date(now);
      t.setSeconds(0, 0);
      t.setMinutes(Number(minute) || 0);
      if (t <= now) t.setHours(t.getHours() + 1);
      return t;
    }
    if (!time) return null;
    const [h, m] = time.split(":").map(Number);
    const allowed = repeat === "day" ? [0, 1, 2, 3, 4, 5, 6] : days.map(Number);
    for (let add = 0; add < 8; add++) {
      const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + add, h, m);
      if (t > now && allowed.includes(t.getDay())) return t;
    }
    return null;
  }
  function whenWords(t, now = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    const at = `${pad(t.getHours())}:${pad(t.getMinutes())}`;
    const days = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
    if (days === 0) return `today at ${at}`;
    if (days === 1) return `tomorrow at ${at}`;
    return `${DAY_NAMES[t.getDay()]} ${t.getDate()} ${MONTH_NAMES[t.getMonth()]} at ${at}`;
  }
  function setupSchedules(root = document) {
    root.querySelectorAll(".schedule[data-schedule]").forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = "1";
      const repeat = box.querySelector("[data-schedule-repeat]");
      const time = box.querySelector("[data-schedule-time]");
      const minute = box.querySelector("[data-schedule-minute]");
      const days = box.querySelector("[data-schedule-days]");
      const words = box.querySelector("[data-schedule-words]");
      const next = box.querySelector("[data-schedule-next]");
      const update = (tell) => {
        const value = {
          repeat: repeat.value,
          days: [...days.querySelectorAll("input:checked")].map((d) => Number(d.value)),
          time: time?.value || "",
          minute: Number(minute?.value || 0),
        };
        days.closest("fieldset, .field").hidden = value.repeat !== "week";
        if (time) time.closest(".field").hidden = value.repeat === "hour";
        if (minute) minute.closest(".field").hidden = value.repeat !== "hour";
        value.words = scheduleWords(value);
        const t = nextRun(value);
        if (words) words.textContent = value.words;
        if (next) next.textContent = t ? `Next: ${whenWords(t)}` : "";
        if (tell) box.dispatchEvent(new CustomEvent("schedule-change", { detail: value }));
      };
      box.addEventListener("change", () => update(true));
      update(false);
    });
  }
  /* /part */

  /* part: tag-input; exports: setupTagInputs; setup: setupTagInputs */
  /* Tag input: .tag-input[data-tag-input] > ul.tag-input__list + input.tag-input__field, and a hidden input that
     holds the words joined with commas. Enter or a comma adds what is in the box (several at once when pasted with
     commas); leaving the box adds it too. Each tag has its own Remove button named with the word. Backspace in an
     empty box moves focus to the last Remove button. Adding and removing are said politely; after a removal, focus
     goes to the next Remove button, or back to the box. Fires tags-change with { values }. */
  function setupTagInputs(root = document) {
    root.querySelectorAll(".tag-input[data-tag-input]").forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = "1";
      const field = box.querySelector(".tag-input__field");
      const list = box.querySelector(".tag-input__list");
      const hidden = box.querySelector('input[type="hidden"]');
      const values = () => [...list.children].map((li) => li.dataset.value);
      const changed = () => {
        if (hidden) hidden.value = values().join(",");
        box.dispatchEvent(new CustomEvent("tags-change", { detail: { values: values() } }));
      };
      const make = (value) => {
        const li = document.createElement("li");
        li.className = "tag-input__tag";
        li.dataset.value = value;
        li.innerHTML = `<span></span><button type="button">${sprite("x")}</button>`;
        li.firstChild.textContent = value;
        li.lastChild.setAttribute("aria-label", `Remove ${value}`);
        return li;
      };
      [...list.children].forEach((li) => {
        if (!li.querySelector("button")) li.replaceWith(make(li.dataset.value || li.textContent.trim()));
      });
      const add = (text) => {
        const added = [];
        const already = [];
        for (const part of text.split(",").map((p) => p.trim()).filter(Boolean)) {
          if (values().some((v) => v.toLowerCase() === part.toLowerCase())) already.push(part);
          else {
            list.append(make(part));
            added.push(part);
          }
        }
        if (added.length) changed();
        const words = [added.length && `${andList(added)} added`, already.length && `${andList(already)} ${already.length === 1 ? "is" : "are"} already in the list`];
        if (added.length || already.length) say(words.filter(Boolean).join(". "));
      };
      field.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === ",") {
          event.preventDefault();
          add(field.value);
          field.value = "";
        } else if (event.key === "Backspace" && !field.value && list.lastElementChild) {
          event.preventDefault();
          list.lastElementChild.querySelector("button").focus();
        }
      });
      field.addEventListener("input", () => {
        if (!field.value.includes(",")) return;
        const parts = field.value.split(",");
        field.value = parts.pop();
        add(parts.join(","));
      });
      field.addEventListener("blur", () => {
        if (!field.value.trim()) return;
        add(field.value);
        field.value = "";
      });
      list.addEventListener("click", (event) => {
        const button = event.target.closest("button");
        if (!button) return;
        const li = button.closest("li");
        const after = li.nextElementSibling || li.previousElementSibling;
        li.remove();
        changed();
        say(`${li.dataset.value} removed`);
        (after?.querySelector("button") || field).focus();
      });
      box.addEventListener("click", (event) => {
        if (event.target === box || event.target === list) field.focus();
      });
    });
  }
  /* /part */

  /* part: popover; exports: setupPopovers; setup: setupPopovers */
  /* Popover: a button with data-popover and aria-controls opens a .popover (role="dialog", not modal, named by its
     heading). Focus moves to its heading, or to [data-autofocus]; Escape, a press outside, or Tab out of it closes
     it, and Escape returns focus to the button. It listens to the page only while it is open. Fires popover-open
     and popover-close on the popover. */
  function setupPopovers(root = document) {
    root.querySelectorAll("[data-popover][aria-controls]").forEach((button) => {
      if (button.dataset.ready) return;
      const pop = document.getElementById(button.getAttribute("aria-controls"));
      if (!pop) return;
      button.dataset.ready = "1";
      const outside = (event) => {
        if (!pop.contains(event.target) && !button.contains(event.target)) close(false);
      };
      function close(refocus = true) {
        if (pop.hidden) return;
        pop.hidden = true;
        button.setAttribute("aria-expanded", "false");
        document.removeEventListener("pointerdown", outside);
        if (refocus) button.focus();
        pop.dispatchEvent(new Event("popover-close"));
      }
      function open() {
        pop.hidden = false;
        button.setAttribute("aria-expanded", "true");
        // Keep it in the window: start at the button's left edge when it would run off the left, and the other way.
        pop.classList.remove("is-flipped-start", "is-flipped-end");
        const box = pop.getBoundingClientRect();
        if (getComputedStyle(pop).position !== "fixed") {
          if (box.left < 8) pop.classList.add("is-flipped-start");
          else if (box.right > innerWidth - 8) pop.classList.add("is-flipped-end");
        }
        document.addEventListener("pointerdown", outside);
        const head = pop.querySelector(".popover__head :is(h2, h3)");
        if (head && !head.hasAttribute("tabindex")) head.tabIndex = -1;
        (pop.querySelector("[data-autofocus]") || head || pop.querySelector(focusable))?.focus();
        pop.dispatchEvent(new Event("popover-open"));
      }
      pop.hidden = true;
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", () => (pop.hidden ? open() : close()));
      pop.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        close();
      });
      pop.addEventListener("focusout", (event) => {
        if (event.relatedTarget && !pop.contains(event.relatedTarget) && event.relatedTarget !== button) close(false);
      });
      pop.closePopover = close;
    });
  }
  /* /part */
  /* part: alerts; exports: setupAlerts; setup: setupAlerts; needs: popover */
  /* Alerts centre: a .popover with data-alerts holding ul.alerts > li.alerts__item[data-unread] (each with
     .alerts__unread hidden text, a link in .alerts__title and a .alerts__read button), and a [data-alerts-read-all]
     button. Opening an alert or Mark as read marks it read; the count on the opening button follows. Fires
     alerts-read with { ids } for the app to remember. */
  function setupAlerts(root = document) {
    root.querySelectorAll(".popover[data-alerts]").forEach((pop) => {
      if (pop.dataset.alertsReady) return;
      pop.dataset.alertsReady = "1";
      const opener = document.querySelector(`[aria-controls="${pop.id}"]`);
      const count = opener?.querySelector(".count");
      const all = pop.querySelector("[data-alerts-read-all]");
      const update = () => {
        const n = pop.querySelectorAll(".alerts__item[data-unread]").length;
        if (count) {
          count.hidden = !n;
          count.firstChild.nodeValue = String(n);
        }
        all?.setAttribute("aria-disabled", String(!n));
      };
      const read = (item) => {
        if (!item.hasAttribute("data-unread")) return false;
        item.removeAttribute("data-unread");
        item.querySelector(".alerts__unread")?.remove();
        item.querySelector(".alerts__read")?.remove();
        return true;
      };
      pop.addEventListener("click", (event) => {
        const one = event.target.closest(".alerts__read");
        const link = event.target.closest(".alerts__title a");
        if (one) {
          const item = one.closest(".alerts__item");
          read(item);
          (item.querySelector(".alerts__title a") || item.querySelector(".alerts__title"))?.focus();
          say("Marked as read");
          pop.dispatchEvent(new CustomEvent("alerts-read", { detail: { ids: [item.dataset.id] } }));
        } else if (link) {
          const item = link.closest(".alerts__item");
          if (read(item)) pop.dispatchEvent(new CustomEvent("alerts-read", { detail: { ids: [item.dataset.id] } }));
        } else if (event.target.closest("[data-alerts-read-all]")) {
          if (all.getAttribute("aria-disabled") === "true") return;
          const ids = [...pop.querySelectorAll(".alerts__item[data-unread]")].filter(read).map((i) => i.dataset.id);
          say("All alerts marked as read");
          pop.dispatchEvent(new CustomEvent("alerts-read", { detail: { ids } }));
        } else return;
        update();
      });
      update();
    });
  }
  /* /part */

  /* Page banner: pageBanner(title, { text, tone, action: { label, run } }) shows one message for the whole app under
     the header, until it is closed with the function it returns (when the connection is back, or after the
     restart). Tones: info, success, warning and danger; danger is read out at once, the rest politely. */
  const BANNER_ICONS = { info: "info", success: "circle-check", warning: "triangle-alert", danger: "circle-alert" };
  function pageBanner(title, options = {}) {
    let banner = document.getElementById("app-banner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "app-banner";
      banner.className = "page-banner";
      const header = document.querySelector(".site-header");
      if (header) header.after(banner);
      else document.body.prepend(banner);
    }
    const tone = BANNER_ICONS[options.tone] ? options.tone : "info";
    banner.dataset.tone = tone;
    banner.innerHTML = `${sprite(BANNER_ICONS[tone])}<p class="page-banner__text"><strong></strong> <span></span></p>`;
    banner.querySelector("strong").textContent = title;
    banner.querySelector("p span").textContent = options.text || "";
    if (options.action) {
      const actions = document.createElement("div");
      actions.className = "page-banner__actions";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = options.action.label;
      button.addEventListener("click", () => options.action.run?.());
      actions.append(button);
      banner.append(actions);
    }
    banner.hidden = false;
    say([title, options.text].filter(Boolean).join(" "), tone === "danger");
    return () => {
      banner.hidden = true;
      banner.replaceChildren();
    };
  }

  /* Waiting mark builder: wait(words, options) returns the .wait line (the ring, then the words) for a short wait, so a
     page never writes a plain "Loading…". Say what is loading ("Loading the releases"). options: status (true puts
     role="status" on the words, for words that change), id. A busy button needs no builder: aria-busy="true". */
  function wait(words, options = {}) {
    const box = document.createElement("span");
    box.className = "wait";
    if (options.id) box.id = options.id;
    const mark = document.createElement("span");
    mark.className = "wait__mark";
    mark.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.textContent = words;
    if (options.status) text.setAttribute("role", "status");
    box.append(mark, text);
    return box;
  }

  /* Notice builder: notice(tone, title, text, options) returns a .notice, so every page draws one in the same way.
     tone: success, info (no data-tone), warning, danger or muted; one icon each. text is words or nodes, and may be
     left out. options: actions (a button or link, or an array, in the third column), after (nodes under the text),
     icon (another icon name), alert (role="alert", for an error that blocks; the default is role="status"), id,
     tabindex, heading ("h3": the title is a heading). */
  const NOTICE_ICONS = { success: "circle-check", info: "info", warning: "triangle-alert", danger: "circle-alert", muted: "info" };
  function notice(tone, title, text, options = {}) {
    const box = document.createElement("div");
    box.className = "notice";
    if (tone && tone !== "info") box.dataset.tone = tone;
    box.setAttribute("role", options.alert ? "alert" : "status");
    if (options.id) box.id = options.id;
    if (options.tabindex != null) box.tabIndex = options.tabindex;
    box.innerHTML = `${sprite(options.icon || NOTICE_ICONS[tone] || "info")}<div class="notice__body"></div>`;
    const body = box.lastChild;
    if (title) body.append(Object.assign(document.createElement(options.heading || "span"), { className: "notice__title", textContent: title }));
    if (text) {
      const p = body.appendChild(document.createElement("p"));
      p.append(...[].concat(text).map((x) => (x instanceof Node ? x : String(x))));
    }
    body.append(...[].concat(options.after || []).filter(Boolean));
    box.append(...[].concat(options.actions || []).filter(Boolean));
    return box;
  }

  /* Progress builder: progress({ label, value, max, tone, busy, valuetext, decorative, img, labelledby, id }) returns a
     .progress with the right role. A count or share: role="progressbar" with aria-valuenow. busy: the striped band, for a
     wait with no count (aria-valuetext "Waiting"). img: a bar that shows how full something is, not a task, so
     role="img" with the value in its label ("79% used"). decorative: aria-hidden, when words beside it say the same.
     setProgress(bar, value, valuetext) moves it (the width is set in script: a page's policy can block style attributes). */
  function setProgress(bar, value, valuetext) {
    const max = bar._max || 100;
    const share = Math.max(0, Math.min(100, (Number(value) / max) * 100));
    bar.firstElementChild.style.width = `${share}%`;
    if (bar.getAttribute("role") === "progressbar" && !bar.classList.contains("progress--busy")) bar.setAttribute("aria-valuenow", String(Math.round(Number(value))));
    if (valuetext != null) bar.setAttribute(bar.getAttribute("role") === "img" ? "aria-label" : "aria-valuetext", valuetext);
  }
  function progress(options = {}) {
    const bar = document.createElement("div");
    bar.className = options.busy ? "progress progress--busy" : "progress";
    bar._max = options.max || 100;
    if (options.tone) bar.dataset.tone = options.tone;
    if (options.id) bar.id = options.id;
    bar.append(document.createElement("span"));
    if (options.decorative) {
      bar.setAttribute("aria-hidden", "true");
    } else if (options.img) {
      bar.setAttribute("role", "img");
      bar.setAttribute("aria-label", options.label || "");
    } else {
      bar.setAttribute("role", "progressbar");
      if (options.labelledby) bar.setAttribute("aria-labelledby", options.labelledby);
      else if (options.label) bar.setAttribute("aria-label", options.label);
      if (options.busy) {
        bar.setAttribute("aria-valuetext", options.valuetext || "Waiting");
      } else {
        bar.setAttribute("aria-valuemin", "0");
        bar.setAttribute("aria-valuemax", String(bar._max));
        if (options.valuetext) bar.setAttribute("aria-valuetext", options.valuetext);
      }
    }
    if (!options.busy && options.value != null) setProgress(bar, options.value);
    return bar;
  }

  /* Tooltip: data-tooltip="Connected" on anything that shows only an icon (an icon button, a .status-icon with
     tabindex="0"). It shows on hover after a moment and at once on keyboard focus, stays while the pointer is on it
     or on the tooltip, and Escape closes it (WCAG 1.4.13). The words must already be the thing's name (aria-label or
     hidden text), so the tooltip is hidden from screen readers and never holds anything new. One element for the
     page, made the first time; the page is listened to only while one shows. */
  let tip = null;
  let tipFor = null;
  let tipTimer = null;
  function placeTip() {
    if (!tipFor) return;
    const r = tipFor.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    let top = r.top - t.height - 6;
    if (top < 4) top = r.bottom + 6;
    const left = Math.max(4, Math.min(r.left + r.width / 2 - t.width / 2, innerWidth - t.width - 4));
    tip.style.top = `${Math.round(top)}px`;
    tip.style.left = `${Math.round(left)}px`;
  }
  function tipKey(event) {
    if (event.key !== "Escape" || !tip || tip.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    hideTip();
  }
  function showTip(el) {
    clearTimeout(tipTimer);
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "tooltip";
      tip.setAttribute("aria-hidden", "true");
      tip.hidden = true;
      document.body.append(tip);
      tip.addEventListener("pointerenter", () => clearTimeout(tipTimer));
      tip.addEventListener("pointerleave", () => (tipTimer = setTimeout(hideTip, 150)));
    }
    const wasHidden = tip.hidden;
    tipFor = el;
    tip.textContent = el.dataset.tooltip;
    tip.hidden = false;
    placeTip();
    if (wasHidden) {
      addEventListener("scroll", placeTip, { passive: true, capture: true });
      document.addEventListener("keydown", tipKey, true);
    }
  }
  function hideTip() {
    clearTimeout(tipTimer);
    if (!tip || tip.hidden) return;
    tip.hidden = true;
    tipFor = null;
    removeEventListener("scroll", placeTip, { capture: true });
    document.removeEventListener("keydown", tipKey, true);
  }
  function setupTooltips() {
    if (document.documentElement.dataset.tooltips) return;
    document.documentElement.dataset.tooltips = "1";
    document.addEventListener("pointerover", (event) => {
      const el = event.target.closest?.("[data-tooltip]");
      if (!el || el === tipFor) return;
      clearTimeout(tipTimer);
      tipTimer = setTimeout(() => showTip(el), tip && !tip.hidden ? 0 : 300);
    });
    document.addEventListener("pointerout", (event) => {
      const el = event.target.closest?.("[data-tooltip]");
      if (!el || el.contains(event.relatedTarget) || (tip && tip.contains(event.relatedTarget))) return;
      clearTimeout(tipTimer);
      if (el === tipFor && el !== document.activeElement) tipTimer = setTimeout(hideTip, 150);
    });
    document.addEventListener("focusin", (event) => {
      const el = event.target.closest?.("[data-tooltip]");
      if (el && el.matches(":focus-visible")) showTip(el);
    });
    document.addEventListener("focusout", (event) => {
      if (event.target.closest?.("[data-tooltip]") === tipFor) hideTip();
    });
  }

  /* part: command-palette; exports: commandPalette; setup: setupCommandPalette; needs: combobox */
  /* Command palette: a button with data-command-palette opens it, and so do Ctrl+K and Command+K unless the page has
     data-no-shortcut on <html> (WCAG 2.1.4). It is a dialog holding the combobox, always open, listing the page's
     menus (.rail, .menu-tabs and .phone-menu links) and every [data-command] button, or commandPalette.items when an
     app sets it to a function that returns [{ label, hint, keywords, href | run }]. Only the label and keywords are searched,
     never the hint ("Page", "Action"). Enter goes or runs; Escape
     closes, and focus returns to what had it. Built the first time it opens. */
  let palette = null;
  function paletteItems() {
    if (typeof commandPalette.items === "function") return commandPalette.items();
    const seen = new Set();
    const items = [];
    document.querySelectorAll(".rail a[href], .menu-tabs a[href], .phone-menu a[href]").forEach((a) => {
      const label = (a.querySelector(".menu-tabs__label, .rail__name")?.textContent || a.textContent).trim();
      if (!label || seen.has(a.href)) return;
      seen.add(a.href);
      items.push({ label, value: a.href, hint: "Page", href: a.href });
    });
    document.querySelectorAll("[data-command]").forEach((el) =>
      items.push({ label: el.dataset.command || el.textContent.trim(), value: el.dataset.command, hint: "Action", run: () => el.click() }),
    );
    return items;
  }
  function commandPalette(opener = document.activeElement) {
    if (!palette) {
      palette = document.createElement("dialog");
      palette.className = "dialog command-palette";
      palette.setAttribute("aria-label", "Find a page or action");
      palette.innerHTML = `<div class="combobox" data-noun="pages and actions" data-noun-one="page or action"><label class="visually-hidden" for="command-palette-input">Find a page or action</label><input class="input combobox__input" id="command-palette-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="command-palette-list" autocomplete="off" spellcheck="false" placeholder="Find a page or action"><div class="combobox__popup"><ul class="combobox__list" id="command-palette-list" role="listbox" aria-label="Pages and actions"></ul><p class="combobox__none" hidden></p></div></div><p class="command-palette__keys">Up and Down move, Enter goes, Escape closes</p>`;
      document.body.append(palette);
      palette.addEventListener("close", () => palette.opener?.isConnected && palette.opener.focus());
      palette.addEventListener("click", (event) => event.target === palette && palette.close());
      palette.combo = combobox(palette.querySelector(".combobox"), {
        always: true,
        options: [],
        onChoose(item) {
          palette.close();
          if (item.run) item.run();
          else if (item.href) location.href = item.href;
        },
      });
    }
    palette.opener = opener;
    palette.combo.input.value = "";
    palette.combo.setOptions(paletteItems());
    palette.showModal();
    palette.combo.input.focus();
  }
  function setupCommandPalette(root = document) {
    const buttons = root.querySelectorAll("[data-command-palette]");
    buttons.forEach((button) => {
      if (button.dataset.ready) return;
      button.dataset.ready = "1";
      button.setAttribute("aria-haspopup", "dialog");
      button.addEventListener("click", () => commandPalette(button));
    });
    if (!buttons.length || document.documentElement.dataset.paletteKeys) return;
    document.documentElement.dataset.paletteKeys = "1";
    document.addEventListener("keydown", (event) => {
      if (document.documentElement.hasAttribute("data-no-shortcut")) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
      if (palette?.open) return;
      event.preventDefault();
      commandPalette(document.activeElement);
    });
  }
  /* /part */


  /* part: wizard-steps; exports: setupWizards; setup: setupWizards; needs: error-summary */
  /* The shared wizard in script (28 November 2026, docs/WIZARD.md, Variants). Markup: `.wizard[data-wizard="id"]`, with
     `data-mode="new"|"again"`, `data-finish="Words that name the action"`, holding
     an optional `ol.steps` (one li for each step), `p.wizard__count`, one `section.wizard__step[data-step][data-title]` for
     each question (`data-optional` when it may be skipped (it then says (optional) and has Skip this step); `data-required` to ask for an answer with an error summary;
     `data-error` is the words of that error), a last `section.wizard__step.wizard__check` and `.wizard__foot` with buttons
     `data-wizard-act="next|back|skip|recommended|finish"`. A choice is an input with `data-label`, and perhaps
     `data-current` (how it is now) and `data-recommended`. The browser's Back button goes step to step (history states);
     Change on Check your answers returns to that step and then to the answers. Fires `wizard-step` and `wizard-finish`
     (`detail: { answers, skipped, changed }`). */
  function wizardValue(step) {
    const out = [];
    step.querySelectorAll("input, select, textarea").forEach((c) => {
      if ((c.type === "radio" || c.type === "checkbox") && !c.checked) return;
      if (c.type === "checkbox" || c.type === "radio" || c.tagName === "SELECT" || c.value !== "") {
        out.push({ value: c.value, label: c.dataset.label || (c.tagName === "SELECT" ? c.selectedOptions[0]?.textContent.trim() : c.value) });
      }
    });
    return out;
  }
  function setupWizards(root = document) {
    root.querySelectorAll(".wizard[data-wizard]:not([data-ready])").forEach((box) => {
      box.dataset.ready = "";
      const id = box.dataset.wizard;
      const steps = [...box.querySelectorAll(".wizard__step")];
      const check = box.querySelector(".wizard__check");
      const questions = steps.filter((s) => s !== check);
      const list = box.querySelector(":scope > .steps");
      const count = box.querySelector(".wizard__count");
      const say = window.SharedComponents.kit.ownStatus(box);
      const again = box.dataset.mode === "again";
      const skipped = new Set();
      const last = steps.length - 1;
      let at = 0;
      let reached = 0;
      let back = false; // Change was pressed: after this step, go to Check your answers
      const act = (n) => box.querySelector(`[data-wizard-act="${n}"]`);
      const title = (s) => s.dataset.title || s.querySelector(".wizard__q")?.textContent.replace(/\(optional\)/, "").trim() || s.dataset.step;
      const skippable = (s) => s.hasAttribute("data-optional") && !s.hasAttribute("data-required");
      const before = (s) => [...s.querySelectorAll("[data-current]")].map((c) => ({ value: c.value, label: c.dataset.label || c.value }));
      const same = (a, b) => a.length === b.length && a.every((x) => b.some((y) => y.value === x.value));
      const words = (v) => (v.length ? v.map((x) => x.label).join(", ") : "Nothing");
      // (optional) on every question that can be skipped, never an asterisk
      questions.forEach((s) => {
        const q = s.querySelector(".wizard__q");
        if (q && skippable(s) && !q.querySelector(".wizard__optional")) {
          const o = document.createElement("span");
          o.className = "wizard__optional";
          o.textContent = " (optional)";
          q.append(o);
        }
      });
            const draw = () => {
        const rows = questions.map((s) => {
          const now = wizardValue(s);
          const was = before(s);
          const changed = again && was.length > 0 && !same(now, was);
          const row = document.createElement("li");
          if (changed) row.dataset.changed = "";
          const text = document.createElement("div");
          const b = document.createElement("b");
          b.textContent = title(s);
          const a = document.createElement("span");
          a.textContent = changed ? `Now: ${words(now)}` : skipped.has(s.dataset.step) ? `${words(now)} (skipped)` : words(now);
          text.append(b, a);
          if (changed) { const w = document.createElement("span"); w.className = "wizard__was"; w.textContent = `Was: ${words(was)}`; text.append(w); }
          const link = document.createElement("a");
          link.href = `#${s.id || `${id}-${s.dataset.step}`}`;
          link.append("Change");
          const hid = document.createElement("span");
          hid.className = "visually-hidden";
          hid.textContent = ` ${title(s)}`;
          link.append(hid);
          link.addEventListener("click", (e) => { e.preventDefault(); back = true; show(questions.indexOf(s), true); });
          row.append(text, link);
          return { row, changed };
        });
        const n = rows.filter((r) => r.changed).length;
        check.querySelectorAll(".wizard-summary, .wizard__change, .wizard__same").forEach((x) => x.remove());
        const ul = document.createElement("ul");
        ul.className = "wizard-summary wizard-summary--check";
        const parts = [ul];
        if (again) {
          const p = document.createElement("p");
          p.className = "wizard__change";
          p.textContent = n ? `${n} of ${rows.length} choices change. The rest stay as they are now.` : "Nothing changes. Every choice stays as it is now.";
          parts.unshift(p);
          ul.append(...rows.filter((r) => r.changed).map((r) => r.row));
          if (n < rows.length) {
            const d = document.createElement("details");
            d.className = "wizard__same";
            const sm = document.createElement("summary");
            sm.textContent = `Choices that stay the same (${rows.length - n})`;
            const u2 = document.createElement("ul");
            u2.className = "wizard-summary wizard-summary--check";
            u2.append(...rows.filter((r) => !r.changed).map((r) => r.row));
            d.append(sm, u2);
            parts.push(d);
          }
        } else ul.append(...rows.map((r) => r.row));
        check.querySelector(".wizard__q").after(...parts);
      };
      const show = (i, focus, fromHistory) => {
        at = Math.max(0, Math.min(last, i));
        reached = Math.max(reached, at);
        steps.forEach((s, k) => { s.hidden = k !== at; });
        box.querySelectorAll(".error-summary").forEach((x) => { x.hidden = true; });
        if (check && at === last) draw();
        [...(list?.children || [])].forEach((item, k) => {
          const done = k < at;
          item.toggleAttribute("data-done", done);
          if (k === at) item.setAttribute("aria-current", "step"); else item.removeAttribute("aria-current");
          const mark = item.querySelector(".visually-hidden");
          if (mark) mark.textContent = k === at ? ", current step" : done ? ", done" : "";
        });
        const word = `Step ${at + 1} of ${steps.length}: ${at === last && check ? "Check your answers" : title(steps[at])}`;
        if (count) count.textContent = word;
        // The progress bar of docs/WIZARD.md section 5: words first, then the bar (role="progressbar"), always shown
        const bar = box.querySelector("[role='progressbar']");
        if (bar) {
          bar.setAttribute("aria-valuemin", "1");
          bar.setAttribute("aria-valuemax", String(steps.length));
          bar.setAttribute("aria-valuenow", String(at + 1));
          bar.setAttribute("aria-valuetext", word);
          if (bar.firstElementChild) bar.firstElementChild.style.width = `${Math.round(((at + 1) / steps.length) * 100)}%`;
          const left = box.querySelector(".meter .numeric");
          if (left) left.textContent = at === last ? "Last step" : `${steps.length - at - 1} to go`;
        }
        const on = at === last && check;
        const next = act("next");
        if (next) { next.hidden = on; next.textContent = back ? "Check your answers" : at === last - 1 && check ? (box.dataset.review || "Check your answers") : "Continue"; }
        const bk = act("back");
        if (bk) bk.hidden = at === 0;
        const sk = act("skip");
        if (sk) sk.hidden = on || back || !skippable(steps[at]);
        const rec = act("recommended");
        if (rec) rec.hidden = on || !box.querySelector("[data-recommended]");
        const fin = act("finish");
        if (fin) { fin.hidden = !on; fin.textContent = box.dataset.finish || "Finish"; }
        if (!fromHistory) {
          try { history.pushState({ wizard: id, step: at }, ""); } catch { /* no history here */ }
        }
        box.dispatchEvent(new CustomEvent("wizard-step", { bubbles: true, detail: { step: steps[at].dataset.step, index: at } }));
        // The wizard speaks only after a step changes, never when it opens
        if (focus || fromHistory) say(word);
        if (focus || fromHistory) { const q = steps[at].querySelector(".wizard__q"); if (q) { q.setAttribute("tabindex", "-1"); q.focus({ preventScroll: false }); } }
      };
      const problems = (s) => {
        if (!s.hasAttribute("data-required")) return [];
        const inputs = [...s.querySelectorAll("input, select, textarea")];
        const ok = inputs.some((c) => ((c.type === "radio" || c.type === "checkbox") ? c.checked : c.value !== ""));
        if (ok) return [];
        if (!inputs[0].id) inputs[0].id = `${id}-${s.dataset.step}-first`;
        return [{ field: inputs[0].id, message: s.dataset.error || `Choose an answer to ${title(s).toLowerCase()}` }];
      };
      act("next")?.addEventListener("click", () => {
        const found = problems(steps[at]);
        if (found.length) { window.SharedComponents.showErrors(steps[at], found); return; }
        skipped.delete(steps[at].dataset.step);
        if (back) { back = false; show(last, true); } else show(at + 1, true);
      });
      act("back")?.addEventListener("click", () => { back = false; if (history.state?.wizard === id && history.state.step === at && at > 0 && reached >= at) history.back(); else show(at - 1, true); });
      act("skip")?.addEventListener("click", () => { skipped.add(steps[at].dataset.step); show(at + 1, true); });
      act("recommended")?.addEventListener("click", () => {
        box.querySelectorAll("[data-recommended]").forEach((c) => {
          if (c.tagName === "SELECT") c.value = c.dataset.recommended || c.value;
          else if (c.type === "radio" || c.type === "checkbox") c.checked = true;
          else if (c.dataset.recommended) c.value = c.dataset.recommended;
          c.dispatchEvent(new Event("change", { bubbles: true }));
        });
        back = false;
        show(last, true);
        say("The recommended choices are selected. Check your answers, then finish.");
      });
      act("finish")?.addEventListener("click", () => {
        const answers = Object.fromEntries(questions.map((s) => [s.dataset.step, wizardValue(s)]));
        const changed = again ? questions.filter((s) => { const w = before(s); return w.length && !same(wizardValue(s), w); }).map((s) => s.dataset.step) : [];
        box.dispatchEvent(new CustomEvent("wizard-finish", { bubbles: true, detail: { answers, skipped: [...skipped], changed } }));
      });
      // The browser's Back button goes step to step, to the step as it was left
      window.addEventListener("popstate", (e) => {
        if (e.state?.wizard === id && box.isConnected) show(e.state.step, false, true);
        else if (!e.state && at !== 0 && box.isConnected) show(0, false, true);
      });
      try { history.replaceState({ wizard: id, step: 0 }, ""); } catch { /* no history here */ }
      show(0, false, true);
    });
  }
  /* /part */

  /* part: wizard-preview; exports: setPreview, setupPreviewPanes; setup: setupPreviewPanes */
  /* Preview pane (28 November 2026): `.wizard-preview` holds `.wizard-preview__frame`, `.wizard-preview__strip`, `.wizard-preview__caption`
     (a polite status) and `.wizard-preview__total`. setPreview(pane, { image: { src, alt }, lines: [text], corner, strip:
     [{ label, seconds, kind }], caption, total }) draws it from a picture or from text and styles, never a video. An input
     with `data-preview` (the same object as JSON) inside the same `[data-preview-scope]` as the pane fills it when it is
     changed, and the checked choice fills it when a wizard shows a step. The caption is said only after a change. */
  function setPreview(pane, d, said = true) {
    const frame = pane.querySelector(".wizard-preview__frame");
    const strip = pane.querySelector(".wizard-preview__strip");
    const cap = pane.querySelector(".wizard-preview__caption");
    const total = pane.querySelector(".wizard-preview__total");
    if (frame) {
      frame.replaceChildren();
      const img = d.image && /^(data:image\/(png|jpeg|webp);base64,|\/|https:\/\/)/.test(d.image.src || "") ? d.image : null;
      if (img) {
        const i = document.createElement("img");
        i.src = img.src;
        i.alt = img.alt || "";
        frame.append(i);
      }
      (d.lines || []).slice(0, 3).forEach((t) => { const s = document.createElement("span"); s.className = "wizard-preview__line"; s.textContent = t; frame.append(s); });
      if (d.corner) { const c = document.createElement("span"); c.className = "wizard-preview__corner"; c.textContent = d.corner; frame.append(c); }
    }
    if (strip) {
      strip.replaceChildren();
      strip.hidden = !(d.strip || []).length;
      (d.strip || []).slice(0, 12).forEach((p) => {
        const li = document.createElement("li");
        li.dataset.kind = p.kind || "";
        li.style.flexGrow = String(Math.max(1, Math.min(60, Number(p.seconds) || 1)));
        li.textContent = p.label;
        strip.append(li);
      });
    }
    if (total) total.textContent = d.total || "";
    if (cap) {
      cap.textContent = "";
      if (said) setTimeout(() => (cap.textContent = d.caption || ""), 50); else cap.textContent = d.caption || "";
    }
  }
  function setupPreviewPanes(root = document) {
    root.querySelectorAll(".wizard-preview:not([data-ready])").forEach((pane) => {
      pane.dataset.ready = "";
      const scope = pane.closest("[data-preview-scope]") || pane.parentElement;
      const use = (input, said) => {
        try { setPreview(pane, JSON.parse(input.dataset.preview), said); } catch { /* a choice with no preview leaves the last one */ }
      };
      scope.addEventListener("change", (e) => { if (e.target.dataset?.preview) use(e.target, true); });
      scope.addEventListener("wizard-step", () => {
        const here = scope.querySelector(".wizard__step:not([hidden])");
        const pick = here && [...here.querySelectorAll("[data-preview]")].find((c) => c.checked || c.tagName === "SELECT");
        if (pick) use(pick, false);
      });
      const first = scope.querySelector("[data-preview]:checked");
      if (first) use(first, false);
    });
  }
  /* /part */

  /* part: option-media; exports: setupOptionMedia; setup: setupOptionMedia */
  /* A media card inside an option card (28 November 2026): `.option-card--media[data-kind="video"|"audio"]` is a div with
     `.option-card__media` (a small picture, made once and kept), an input and its label, and a button
     `[data-preview-src="address"][data-title]` that reads "Play preview" plus the title in words hidden from the eye.
     Pressing it puts a player in the picture's place; pressing it again, or the end, puts the picture back. Nothing plays
     until it is pressed, one plays at a time, and a file that will not play says so in words. */
  function stopMedia(card) {
    const media = card.querySelector(".option-card__media");
    const player = media.querySelector("video, audio");
    if (player) { player.pause(); player.removeAttribute("src"); player.load(); player.remove(); }
    media.querySelectorAll("img").forEach((x) => { x.hidden = false; });
    card.removeAttribute("data-playing");
    const b = card.querySelector("[data-preview-src]");
    if (b) b.firstChild.textContent = "Play preview";
  }
  function setupOptionMedia(root = document) {
    root.querySelectorAll(".option-card--media:not([data-ready])").forEach((card) => {
      card.dataset.ready = "";
      const b = card.querySelector("[data-preview-src]");
      if (!b) return;
      const media = card.querySelector(".option-card__media");
      b.addEventListener("click", () => {
        if (card.hasAttribute("data-playing")) { stopMedia(card); return; }
        document.querySelectorAll(".option-card--media[data-playing]").forEach(stopMedia);
        card.querySelector(".option-card__error")?.remove();
        const audio = card.dataset.kind === "audio";
        const player = document.createElement(audio ? "audio" : "video");
        player.controls = true;
        player.preload = "none";
        player.setAttribute("aria-label", `Preview of ${b.dataset.title || "this file"}`);
        if (!audio) player.playsInline = true;
        player.addEventListener("ended", () => stopMedia(card));
        player.addEventListener("error", () => {
          stopMedia(card);
          const p = document.createElement("p");
          p.className = "option-card__error";
          p.setAttribute("role", "status");
          p.textContent = "The preview did not play. The file may be missing or in a form this browser cannot play.";
          card.append(p);
        });
        media.querySelectorAll("img").forEach((x) => { x.hidden = !audio; });
        media.append(player);
        player.src = b.dataset.previewSrc;
        card.dataset.playing = "";
        b.firstChild.textContent = "Stop preview";
        player.play().catch(() => { /* the player's own controls stay for the person to press */ });
      });
    });
  }
  /* /part */

  /* part: sentence; exports: setupSentences; setup: setupSentences */
  /* Sentence (28 November 2026): `.sentence` holds `.sentence__text` with words and `select.sentence__select` (each named by
     aria-label, such as "Short title clips") and `.sentence__readback` (a polite status) with a `[data-readback]` span.
     After a change the readback says the whole sentence in plain words. It is never said when the page opens. */
  function setupSentences(root = document) {
    root.querySelectorAll(".sentence:not([data-ready])").forEach((box) => {
      box.dataset.ready = "";
      const text = box.querySelector(".sentence__text");
      const out = box.querySelector("[data-readback]");
      if (!text || !out) return;
      const say = () => {
        const parts = [...text.childNodes].map((n) => (n.nodeType === 3 ? n.textContent : n.matches?.("select") ? n.selectedOptions[0]?.textContent.trim() : n.querySelector?.("select")?.selectedOptions[0]?.textContent.trim() || "")).join("");
        return parts.replace(/\s+/g, " ").replace(/\s([,.])/g, "$1").trim();
      };
      out.textContent = say();
      text.addEventListener("change", () => { out.textContent = ""; setTimeout(() => (out.textContent = say()), 50); });
    });
  }
  /* /part */

  /* part: data-list; exports: setupDataList; setup: setupDataList */
  /* Data lists (28 November 2026): a row's `button[data-list-expand][aria-controls]` shows and hides the detail row it
     names (`tr.list-detail[hidden]`), keeps `aria-expanded` true, and says the change in words. Without script
     the detail rows stay hidden and the buttons are not shown (give them `hidden` in the markup). */
  function setupDataList(root = document) {
    root.querySelectorAll(".table--list:not([data-ready])").forEach((table) => {
      table.dataset.ready = "";
      const say = window.SharedComponents.kit.ownStatus(table.closest(".table-wrap") || table);
      table.querySelectorAll("[data-list-expand]").forEach((b) => {
        b.hidden = false;
        b.addEventListener("click", () => {
          const detail = document.getElementById(b.getAttribute("aria-controls"));
          if (!detail) return;
          const open = b.getAttribute("aria-expanded") !== "true";
          b.setAttribute("aria-expanded", String(open));
          detail.hidden = !open;
          say(`${b.dataset.name || "Details"} ${open ? "shown" : "hidden"}`);
        });
      });
    });
  }
  /* /part */
  /* part: more-rows; exports: setupMoreRows; setup: setupMoreRows */
  /* More rows (28 November 2026): `.more` holds a switch `input[role="switch"][data-more-switch]` and any number
     of elements with `data-more`. They are hidden until the switch is on, the choice is kept for the session
     (`data-key`), and the change is said in words. Without script every row shows. */
  function setupMoreRows(root = document) {
    root.querySelectorAll(".more:not([data-ready])").forEach((box) => {
      box.dataset.ready = "";
      const sw = box.querySelector("[data-more-switch]");
      if (!sw) return;
      const key = box.dataset.key ? `more:${box.dataset.key}` : "";
      try { if (key && sessionStorage.getItem(key) === "on") sw.checked = true; } catch { /* kept only when the browser allows it */ }
      const say = window.SharedComponents.kit.ownStatus(box);
      const apply = (told) => {
        const rows = [...box.querySelectorAll("[data-more]")];
        rows.forEach((r) => { r.hidden = !sw.checked; });
        sw.setAttribute("aria-controls", rows.map((r) => r.id).filter(Boolean).join(" "));
        try { if (key) sessionStorage.setItem(key, sw.checked ? "on" : "off"); } catch { /* nothing to keep it in */ }
        if (told) say(sw.checked ? `More settings shown: ${rows.length}` : "More settings hidden");
      };
      sw.addEventListener("change", () => apply(true));
      apply(false);
    });
  }
  /* /part */
  /* part: picture-viewer; exports: setupPictureViewers; setup: setupPictureViewers */
  /* Picture viewer (DASH-696, from the portfolio site's media viewer): a set of pictures that open larger in one
     dialog, one at a time. Mark the set `[data-picture-set]` (its name is the value, or its aria-label), and each
     picture as a link `a[data-picture]` whose href is the large picture and that holds the small `img` (with its alt
     text). The caption is `data-caption` or the figure's figcaption. Without script each link just opens the picture.
     Previous and Next sit under the picture (so they never crowd it on a phone), the count is said in words, and the
     strip of small pictures marks the current one with aria-current. Keys: Left and Right (reversed in a right to left
     page), Home and End. A swipe moves on touch screens. Escape or Close returns focus to the picture that opened it. */
  function pictureDialog() {
    if (pictureDialog.made) return pictureDialog.made;
    const { sprite } = window.SharedComponents.kit;
    const dlg = document.createElement("dialog");
    dlg.className = "dialog dialog--scroll picture-viewer";
    dlg.setAttribute("aria-labelledby", "picture-viewer-title");
    dlg.innerHTML =
      `<div class="panel-header"><h2 class="panel-header__title" id="picture-viewer-title"></h2>` +
      `<button class="icon-btn" type="button" data-pv="close" aria-label="Close">${sprite("x")}</button></div>` +
      `<div class="dialog__body picture-viewer__body"><figure class="picture-viewer__figure"><img alt="">` +
      `<figcaption class="picture-viewer__caption"></figcaption></figure>` +
      `<p class="picture-viewer__full"><a target="_blank" rel="noopener">Open full size (opens in a new tab)</a></p></div>` +
      `<div class="dialog__foot picture-viewer__foot"><div class="picture-viewer__nav">` +
      `<button class="btn" type="button" data-pv="prev">${sprite("chevron-left")}Previous</button>` +
      `<p class="picture-viewer__count" role="status"></p>` +
      `<button class="btn" type="button" data-pv="next">Next${sprite("chevron-right")}</button></div>` +
      `<ul class="picture-viewer__strip" aria-label="All pictures"></ul></div>`;
    document.body.appendChild(dlg);
    const q = (s) => dlg.querySelector(s);
    const img = q(".picture-viewer__figure img"), cap = q(".picture-viewer__caption"), count = q(".picture-viewer__count");
    const strip = q(".picture-viewer__strip"), full = q(".picture-viewer__full a"), title = q("#picture-viewer-title");
    let items = [], at = 0, opener = null;
    const show = (n) => {
      at = (n + items.length) % items.length;
      const it = items[at];
      img.hidden = false;
      img.alt = it.alt;
      img.src = it.src;
      cap.textContent = it.caption;
      cap.hidden = !it.caption;
      full.href = it.src;
      count.textContent = `Picture ${at + 1} of ${items.length}${it.caption ? `: ${it.caption}` : ""}`;
      strip.querySelectorAll("button").forEach((b, k) => {
        if (k === at) { b.setAttribute("aria-current", "true"); b.scrollIntoView({ block: "nearest", inline: "nearest" }); }
        else b.removeAttribute("aria-current");
      });
      const next = new Image();
      next.src = items[(at + 1) % items.length].src; // the next one is ready when asked for
    };
    img.addEventListener("error", () => { img.hidden = true; cap.hidden = false; cap.textContent = "This picture could not be loaded."; });
    dlg.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pv]");
      if (b?.dataset.pv === "close") dlg.close();
      else if (b?.dataset.pv === "prev") show(at - 1);
      else if (b?.dataset.pv === "next") show(at + 1);
      else if (e.target === dlg) {
        const r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
      }
    });
    dlg.addEventListener("keydown", (e) => {
      if (items.length < 2 || e.altKey || e.ctrlKey || e.metaKey) return;
      const rtl = getComputedStyle(dlg).direction === "rtl";
      const step = { ArrowLeft: rtl ? 1 : -1, ArrowRight: rtl ? -1 : 1 }[e.key];
      if (step) { e.preventDefault(); show(at + step); }
      else if (e.key === "Home") { e.preventDefault(); show(0); }
      else if (e.key === "End") { e.preventDefault(); show(items.length - 1); }
    });
    let from = null;
    const fig = q(".picture-viewer__figure");
    fig.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse") from = e.clientX; });
    fig.addEventListener("pointerup", (e) => {
      if (from === null || items.length < 2) return;
      const d = e.clientX - from;
      from = null;
      if (Math.abs(d) > 60) show(at + (d < 0 ? 1 : -1));
    });
    dlg.addEventListener("close", () => { img.removeAttribute("src"); opener?.focus(); });
    pictureDialog.made = {
      open(list, n, name, trigger) {
        items = list;
        opener = trigger;
        title.textContent = name;
        const many = list.length > 1;
        dlg.querySelectorAll('[data-pv="prev"], [data-pv="next"]').forEach((b) => { b.hidden = !many; });
        strip.hidden = !many;
        strip.replaceChildren(...list.map((it, k) => {
          const li = document.createElement("li"), b = document.createElement("button"), t = document.createElement("img");
          b.type = "button";
          b.setAttribute("aria-label", `Picture ${k + 1}${it.caption ? `: ${it.caption}` : ""}`);
          t.src = it.thumb; t.alt = "";
          b.append(t);
          b.addEventListener("click", () => show(k));
          li.append(b);
          return li;
        }));
        show(n);
        dlg.showModal();
        dlg.querySelector('[data-pv="close"]').focus();
      },
    };
    return pictureDialog.made;
  }
  function setupPictureViewers(root = document) {
    root.querySelectorAll("[data-picture-set]:not([data-ready])").forEach((set) => {
      set.dataset.ready = "";
      const links = [...set.querySelectorAll("a[data-picture]")];
      const name = set.dataset.pictureSet || set.getAttribute("aria-label") || "Pictures";
      const items = links.map((a) => {
        const small = a.querySelector("img");
        return {
          src: a.href,
          thumb: small?.currentSrc || small?.src || a.href,
          alt: a.dataset.alt || small?.alt || "",
          caption: (a.dataset.caption || a.closest("figure")?.querySelector("figcaption")?.textContent || "").trim(),
        };
      });
      links.forEach((a, n) => a.addEventListener("click", (e) => {
        if (e.button || e.ctrlKey || e.metaKey || e.shiftKey) return; // a new tab still works
        e.preventDefault();
        pictureDialog().open(items, n, name, a);
      }));
    });
  }
  /* /part */

  /* part: audio-trimmer; exports: setupAudioTrimmer; setup: setupAudioTrimmer */
  /* Audio waveform trimmer (from tv-station music): keeps From/To text inputs, two range sliders, and a visual
     waveform window in step, with polite screen-reader summary updates. */
  function setupAudioTrimmer(root = document) {
    root.querySelectorAll("[data-audio-trimmer]:not([data-ready])").forEach((box) => {
      box.dataset.ready = "";
      const total = Math.max(4, Number(box.dataset.duration || 45));
      const fromRange = box.querySelector("[data-trim-from-range]");
      const toRange = box.querySelector("[data-trim-to-range]");
      const fromText = box.querySelector("[data-trim-from]");
      const toText = box.querySelector("[data-trim-to]");
      const win = box.querySelector(".waveform__window");
      const out = box.querySelector("[data-trim-summary]");
      const say = (text) => { if (out) out.textContent = text; };
      const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
      const sync = (source) => {
        let a = Number(fromRange?.value ?? 0);
        let b = Number(toRange?.value ?? Math.min(10, total));
        if (source === "from" && a > b - 2) b = Math.min(total, a + 2);
        if (source === "to" && b < a + 2) a = Math.max(0, b - 2);
        if (fromRange) fromRange.value = String(a);
        if (toRange) toRange.value = String(b);
        if (fromText) fromText.value = fmt(a);
        if (toText) toText.value = fmt(b);
        if (win) {
          win.style.insetInlineStart = `${(a / total) * 100}%`;
          win.style.inlineSize = `${Math.max(2, ((b - a) / total) * 100)}%`;
        }
        if (out) out.textContent = `Selected clip: ${fmt(a)} to ${fmt(b)} (${b - a} seconds of ${fmt(total)}).`;
      };
      fromRange?.addEventListener("input", () => sync("from"));
      toRange?.addEventListener("input", () => sync("to"));
      // The plain-text fallback: type 0:05 or 5 (seconds) in the box and the sliders and the window follow.
      const parse = (text) => {
        const m = /^\s*(?:(\d+):)?(\d{1,2})\s*$/.exec(text);
        return m ? Number(m[1] || 0) * 60 + Number(m[2]) : NaN;
      };
      [[fromText, fromRange, "from"], [toText, toRange, "to"]].forEach(([text, range, side]) => text?.addEventListener("change", () => {
        const sec = parse(text.value);
        if (!range) return;
        if (Number.isNaN(sec) || sec < 0 || sec > total) { sync(side === "from" ? "to" : "from"); say(`Enter a time from 0:00 to ${fmt(total)}, such as 0:05.`); return; }
        range.value = String(sec);
        sync(side);
      }));
      sync();
    });
  }
  /* /part */

  /* part: schedule-grid; exports: setupScheduleGrid; setup: setupScheduleGrid */
  /* Week/day schedule grid: arrow-key navigation across cells and keyboard pick-up / place-down without mouse drag. */
  const toTdOf = (el) => el.closest("td");
  function setupScheduleGrid(root = document) {
    root.querySelectorAll(".schedule-grid-wrap:not([data-ready])").forEach((wrap) => {
      wrap.dataset.ready = "";
      const table = wrap.querySelector(".schedule-grid");
      if (!table) return;
      const status = window.SharedComponents.kit.ownStatus(wrap);
      let picked = null;
      const labelCells = () => {
        const title = picked?.querySelector(".schedule-slot__title")?.textContent?.trim();
        wrap.querySelectorAll(".schedule-cell").forEach((cell) => {
          const where = cell.closest("td")?.dataset.slotLabel || "";
          cell.dataset.emptyLabel ??= cell.getAttribute("aria-label") || `${where}, empty`;
          cell.setAttribute("aria-label", title ? `Place ${title} on ${where}` : cell.dataset.emptyLabel);
        });
      };
      const clearPick = (announce = false) => {
        if (!picked) return;
        const back = picked;
        picked.classList.remove("is-picked");
        picked.setAttribute("aria-pressed", "false");
        picked = null;
        wrap.classList.remove("is-picking");
        labelCells();
        if (announce) { status("Placement cancelled."); back.focus(); }
      };
      wrap.addEventListener("click", (e) => {
        const slot = e.target.closest(".schedule-slot");
        const fromTray = (el) => el && el.closest(".schedule-tray");
        if (slot) {
          if (picked === slot) { clearPick(true); return; }
          clearPick(false);
          picked = slot;
          slot.classList.add("is-picked");
          slot.setAttribute("aria-pressed", "true");
          wrap.classList.add("is-picking");
          labelCells();
          const title = slot.querySelector(".schedule-slot__title")?.textContent?.trim() || "Slot";
          status(`Picked up ${title}. Choose an empty time to place it, or press Escape to cancel.`);
          return;
        }
        const cell = e.target.closest(".schedule-cell");
        if (cell && picked) {
          const fromTd = picked.closest("td") || toTdOf(cell);
          const toTd = cell.closest("td");
          if (toTd) {
            const title = picked.querySelector(".schedule-slot__title")?.textContent?.trim() || "Slot";
            
            const placed = picked;
            toTd.replaceChildren(fromTray(placed) ? placed.cloneNode(true) : placed);
            const landed = toTd.firstElementChild;
            landed.classList.remove("is-picked");
            landed.setAttribute("aria-pressed", "false");
            if (!fromTray(placed)) {
              const empty = document.createElement("button");
              empty.type = "button";
              empty.className = "schedule-cell";
              empty.textContent = "Empty";
              empty.setAttribute("aria-label", `${fromTd.dataset.slotLabel || "Empty time"}, empty`);
              fromTd.replaceChildren(empty);
            }
            clearPick(false);
            labelCells();
            landed.focus();
            status(`Placed ${title} on ${toTd.dataset.slotLabel || "the new time"}.`);
          }
        }
      });
      wrap.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && picked) { e.preventDefault(); clearPick(true); return; }
        if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
        const td = document.activeElement?.closest("td");
        const tr = td?.parentElement;
        if (!td || !tr) return;
        const rows = [...table.querySelectorAll("tbody tr")];
        const r = rows.indexOf(tr);
        const cells = [...tr.querySelectorAll("td")];
        const c = cells.indexOf(td);
        const nr = e.key === "ArrowUp" ? r - 1 : e.key === "ArrowDown" ? r + 1 : r;
        const nc = e.key === "ArrowLeft" ? c - 1 : e.key === "ArrowRight" ? c + 1 : c;
        const nextTd = rows[nr]?.querySelectorAll("td")[nc];
        const target = nextTd?.querySelector("button, a, [tabindex]");
        if (target) {
          e.preventDefault();
          target.focus();
        }
      });
    });
  }
  /* /part */

  /* part: break-board; exports: setupBreakBoard; setup: setupBreakBoard */
  /* Break-plan column board: accessible move up, move down, move to column and remove controls (from tv-station breaks). */
  function setupBreakBoard(root = document) {
    root.querySelectorAll("[data-break-board]:not([data-ready])").forEach((board) => {
      board.dataset.ready = "";
      const status = window.SharedComponents.kit.ownStatus(board);
      const bar = board.querySelector(".break-timeline"), legend = board.querySelector(".break-timeline__legend");
      // Each button is named for its item (Move earlier, Short title clip), so voice control never meets two the same.
      const sync = () => {
        const items = [...board.querySelectorAll(".break-item")];
        const secs = (li) => Math.max(1, Number(li.dataset.seconds || 10));
        const total = items.reduce((sum, li) => sum + secs(li), 0) || 1;
        items.forEach((li) => {
          const name = li.querySelector(".break-item__grab")?.textContent?.trim() || "item";
          li.querySelectorAll("[data-break-act]").forEach((b) => {
            b.dataset.words ??= b.textContent.trim();
            b.setAttribute("aria-label", `${b.dataset.words}: ${name}`);
          });
          const list = li.parentElement;
          li.querySelector('[data-break-act="up"]')?.toggleAttribute("aria-disabled", li === list.firstElementChild);
          li.querySelector('[data-break-act="down"]')?.toggleAttribute("aria-disabled", li === list.lastElementChild);
        });
        bar?.replaceChildren(...items.map((li) => {
          const seg = document.createElement("div");
          seg.className = "break-timeline__segment";
          seg.dataset.kind = li.dataset.kind || "bumper";
          seg.style.width = `${(secs(li) / total) * 100}%`;
          return seg;
        }));
        legend?.replaceChildren(...items.map((li) => {
          const entry = document.createElement("li");
          entry.textContent = `${li.querySelector(".break-item__grab")?.textContent?.trim()} (${secs(li)} seconds)`;
          return entry;
        }));
      };
      sync();
      board.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-break-act]");
        if (!btn) return;
        const item = btn.closest(".break-item");
        const list = item?.parentElement;
        if (!item || !list) return;
        const name = item.querySelector(".break-item__grab")?.textContent?.trim() || "Item";
        const keep = item.nextElementSibling || item.previousElementSibling;
        const act = btn.dataset.breakAct;
        if (act === "up" && item.previousElementSibling) {
          list.insertBefore(item, item.previousElementSibling);
          btn.focus();
          sync();
          status(`Moved ${name} earlier`);
        } else if (act === "down" && item.nextElementSibling) {
          list.insertBefore(item.nextElementSibling, item);
          btn.focus();
          sync();
          status(`Moved ${name} later`);
        } else if (act === "remove") {
          item.remove();
          sync();
          (keep?.querySelector("button") || board.querySelector("button"))?.focus();
          status(`Removed ${name}`);
        }
      });
    });
  }
  /* /part */

  /* part: broadcast-studio; needs: settings-patterns; exports: setupBroadcast; setup: setupBroadcast */
  /* Broadcast and studio parts (DASH-699): preview stage, colour field contrast, workspace side tree
     and media intake. (The schedule grid, break board and audio trimmer are their own parts.) Each box is set up once (data-ready) and speaks through its own
     role="status" region, so a screen reader hears every change. LIBRARY.md, Broadcast and studio, has the rules. */
  function setupBroadcast(root = document) {
    const hexToRgb = (hex) => {
      const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
      return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null;
    };
    const toHex = (rgb) => "#" + rgb.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("");
    const luminance = (rgb) => {
      const [r, g, b] = rgb.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratioOf = (a, b) => {
      const x = hexToRgb(a), y = hexToRgb(b);
      if (!x || !y) return 1;
      const l1 = luminance(x), l2 = luminance(y);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const nudge = (fg, bg, target) => {
      const f = hexToRgb(fg), toWhite = luminance(hexToRgb(bg)) < 0.35;
      for (let step = 1; step <= 40; step++) {
        const hex = toHex(f.map((c) => (toWhite ? c + (255 - c) * (step / 40) : c * (1 - step / 40))));
        if (ratioOf(hex, bg) >= target) return hex;
      }
      return toWhite ? "#ffffff" : "#000000";
    };
    const talk = (box, selector) => (text) => { const r = box.querySelector(selector); if (r) r.textContent = text; };

    root.querySelectorAll(".preview-stage").forEach((stage) => {
      if (stage.dataset.ready) return;
      stage.dataset.ready = "1";
      const say = talk(stage, ".preview-stage__status");
      const corners = [...stage.querySelectorAll(".preview-stage__corner")];
      corners.forEach((btn) => btn.addEventListener("click", () => {
        corners.forEach((c) => c.setAttribute("aria-pressed", String(c === btn)));
        stage.dataset.logoCorner = btn.dataset.corner;
        say(`Logo placed at ${btn.dataset.corner.replace("-", " ")}.`);
      }));
      const moments = [...stage.querySelectorAll(".preview-stage__moments [aria-pressed]")];
      moments.forEach((btn) => btn.addEventListener("click", () => {
        moments.forEach((m) => m.setAttribute("aria-pressed", String(m === btn)));
        stage.dataset.moment = btn.dataset.moment || "";
        say(`Preview showing ${btn.textContent.trim().toLowerCase()}.`);
      }));
      const pause = stage.querySelector("[data-preview-pause]");
      pause?.addEventListener("click", () => {
        const paused = stage.classList.toggle("is-paused");
        pause.setAttribute("aria-pressed", String(paused));
        pause.textContent = paused ? "Play motion" : "Pause motion";
        say(paused ? "Preview motion paused." : "Preview motion playing.");
      });
      stage.querySelector("[data-preview-replay]")?.addEventListener("click", () => {
        stage.classList.remove("is-replaying");
        void stage.offsetWidth;
        stage.classList.add("is-replaying");
        say(window.SharedComponents.motionStill() ? "Reduced motion is on. Replaying once." : "Replaying the preview once.");
        setTimeout(() => stage.classList.remove("is-replaying"), 1700);
      });
    });

    root.querySelectorAll(".colour-field").forEach((box) => {
      if (box.dataset.ready) return;
      const swatch = box.querySelector('input[type="color"]'), hex = box.querySelector(".colour-field__hex");
      if (!swatch || !hex) return;
      box.dataset.ready = "1";
      const readout = box.querySelector("[data-contrast-result]"), fix = box.querySelector(".colour-field__fix");
      const against = box.dataset.contrastAgainst || "#ffffff", min = parseFloat(box.dataset.contrastMin || "4.5");
      const show = (value) => {
        const rgb = hexToRgb(value);
        if (!rgb) { hex.value = swatch.value; return; }
        const colour = toHex(rgb), ratio = ratioOf(colour, against), ok = ratio >= min;
        swatch.value = hex.value = colour;
        if (readout) { readout.dataset.tone = ok ? "success" : "danger"; readout.textContent = `${ratio.toFixed(1)}:1 ${ok ? "Passes AA" : "Too low"}`; }
        if (fix) fix.hidden = ok;
      };
      swatch.addEventListener("input", () => show(swatch.value));
      hex.addEventListener("change", () => show(hex.value));
      fix?.addEventListener("click", () => { show(nudge(swatch.value, against, min)); swatch.focus(); });
      show(swatch.value);
    });

    root.querySelectorAll(".side-tree--workspace").forEach((nav) => {
      if (nav.dataset.workspaceReady) return; // data-ready is taken by setupSideTrees
      nav.dataset.workspaceReady = "1";
      nav.querySelectorAll(".side-tree__branch-btn[aria-controls]").forEach((btn) => {
        const panel = document.getElementById(btn.getAttribute("aria-controls"));
        if (!panel) return;
        panel.hidden = btn.getAttribute("aria-expanded") !== "true";
        btn.addEventListener("click", () => {
          const open = btn.getAttribute("aria-expanded") !== "true";
          btn.setAttribute("aria-expanded", String(open));
          panel.hidden = !open;
        });
      });
    });

    root.querySelectorAll(".media-intake").forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = "1";
      const zone = box.querySelector(".media-intake__dropzone"), input = box.querySelector('input[type="file"]');
      const say = talk(box, ".media-intake__status");
      const report = (files) => { if (files?.length) say(files.length === 1 ? `Added 1 file: ${files[0].name}.` : `Added ${files.length} files.`); };
      box.querySelector("[data-media-choose]")?.addEventListener("click", () => input?.click());
      input?.addEventListener("change", () => report(input.files));
      if (!zone) return;
      ["dragenter", "dragover"].forEach((name) => zone.addEventListener(name, (e) => { e.preventDefault(); zone.classList.add("is-dragover"); }));
      ["dragleave", "drop"].forEach((name) => zone.addEventListener(name, (e) => { e.preventDefault(); zone.classList.remove("is-dragover"); }));
      zone.addEventListener("drop", (e) => report(e.dataTransfer?.files));
    });
  }
  /* /part */

  /* part: settings-patterns; exports: setupSettingsPatterns; setup: setupSettingsPatterns */
  /* Settings patterns (DASH-701). One Reset for every field that inherits, a level that hides until it is needed, a
     sticky result preview and a workspace of task-named sections. Each box is set up once (data-ready) and speaks
     through its own role="status" region. The undo after a Reset uses the toast (or, with data-undo="status", a
     status line). LIBRARY.md, Settings patterns, has the rules. */
  function setupSettingsPatterns(root = document) {
    const tell = (box, selector) => (text) => { const r = box.querySelector(selector); if (r) r.textContent = text; };
    const read = (f) => (f.type === "checkbox" ? String(f.checked) : f.value);
    const write = (f, v) => { if (f.type === "checkbox") f.checked = v === "true"; else f.value = v; f.dispatchEvent(new Event("change", { bubbles: true })); };
    const shown = (f) => (f.tagName === "SELECT" ? f.selectedOptions[0]?.textContent.trim() : f.type === "checkbox" ? (f.checked ? "on" : "off") : f.value);

    // Inherit row: data-inherited-label ("Pack default"), data-inherited-origin (default, group), data-default-value,
    // and optionally data-override-label ("Channel override") so editing the field marks it as an override.
    root.querySelectorAll(".inherit-row[data-inherited-label]").forEach((row) => {
      if (row.dataset.ready) return;
      row.dataset.ready = "1";
      const reset = row.querySelector(".inherit-reset"), chip = row.querySelector(".chip");
      const label = row.querySelector("label[for]");
      const field = document.getElementById(row.dataset.field || label?.htmlFor || "");
      const name = row.dataset.fieldName || label?.textContent.trim().toLowerCase() || "field";
      const say = tell(row.parentElement, ".inherit-status");
      if (reset && !reset.querySelector(".visually-hidden")) { // the name always holds the field name
        const hidden = document.createElement("span");
        hidden.className = "visually-hidden";
        hidden.textContent = ` ${name}`;
        reset.append(hidden);
      }
      const mark = (origin, text) => {
        row.dataset.origin = origin;
        if (chip) { chip.dataset.origin = origin; chip.removeAttribute("data-tone"); chip.textContent = text; }
        if (reset) reset.hidden = origin !== "override";
      };
      const undoBox = row.parentElement.querySelector(".inherit-undo");
      field?.addEventListener("input", () => {
        if (row.dataset.origin === "override" || !row.dataset.overrideLabel) return;
        mark("override", row.dataset.overrideLabel);
        say(`${name} now overrides the ${row.dataset.inheritedLabel.toLowerCase()}.`);
      });
      reset?.addEventListener("click", () => {
        const before = field ? read(field) : "", beforeText = chip?.textContent || "";
        if (field && row.dataset.defaultValue !== undefined) write(field, row.dataset.defaultValue);
        mark(row.dataset.inheritedOrigin || "default", row.dataset.inheritedLabel);
        field?.focus();
        say(`Reset ${name} to ${row.dataset.inheritedLabel.toLowerCase()}.`);
        if (row.dataset.undo === "off" || !field) return;
        const undo = () => {
          write(field, before);
          mark("override", beforeText);
          say(`Restored ${name}.`);
          setTimeout(() => field.focus());
          if (undoBox) undoBox.hidden = true;
        };
        const message = `Reset ${name} to ${row.dataset.inheritedLabel.toLowerCase()}`;
        if (row.dataset.undo === "status" && undoBox) {
          undoBox.hidden = false;
          undoBox.replaceChildren(message + ". ");
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn btn--quiet";
          btn.textContent = `Undo reset of ${name}`;
          btn.addEventListener("click", undo);
          undoBox.append(btn);
        } else toast(message, { tone: "info", action: { label: "Undo", run: undo } });
      });
    });

    // Level that hides until needed: data-level-count on a box, data-level-min="2" on the parts that need two or more,
    // data-label-one and data-label-many on words that change with the count. A control with data-level-source sets it.
    root.querySelectorAll("[data-level-count]").forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = "1";
      const say = tell(box, ".settings-levels__status");
      const apply = (count, announce) => {
        box.dataset.levelCount = String(count);
        box.querySelectorAll("[data-level-min]").forEach((el) => { el.hidden = count < Number(el.dataset.levelMin); });
        box.querySelectorAll("[data-label-one]").forEach((el) => { if (el.dataset.origin !== "override") el.textContent = count > 1 ? el.dataset.labelMany : el.dataset.labelOne; });
        box.querySelectorAll("[data-inherited-label-one]").forEach((row) => {
          row.dataset.inheritedLabel = count > 1 ? row.dataset.inheritedLabelMany : row.dataset.inheritedLabelOne;
          row.dataset.inheritedOrigin = count > 1 ? "group" : "default";
          const chip = row.querySelector(".chip");
          if (chip && row.dataset.origin !== "override") chip.dataset.origin = row.dataset.inheritedOrigin;
        });
        if (announce) say(count > 1 ? `${count} in use. The extra level is shown.` : "Only one in use. The extra level is hidden.");
      };
      const source = box.querySelector("[data-level-source]");
      source?.addEventListener("change", () => apply(Number(source.value) || 1, true));
      apply(Number(source?.value || box.dataset.levelCount) || 1, false);
    });

    // Sticky preview: data-preview-text="slot" fills [data-preview-slot="slot"]; data-preview-set="size" sets data-size on the preview body.
    root.querySelectorAll(".settings-layout").forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = "1";
      const body = box.querySelector(".settings-preview__body"), say = tell(box, ".settings-preview__status");
      const send = (c) => {
        if (c.dataset.previewText) box.querySelectorAll(`[data-preview-slot="${c.dataset.previewText}"]`).forEach((el) => { el.textContent = c.value || el.dataset.empty || ""; });
        if (c.dataset.previewSet && body) body.dataset[c.dataset.previewSet] = read(c);
      };
      box.querySelectorAll("[data-preview-text], [data-preview-set]").forEach(send);
      let timer;
      const onChange = (e) => {
        const c = e.target.closest?.("[data-preview-text], [data-preview-set]");
        if (!c) return;
        send(c);
        clearTimeout(timer);
        timer = setTimeout(() => say(`Preview updated: ${document.querySelector(`label[for="${c.id}"]`)?.textContent.trim() || "a setting"} is now ${shown(c)}.`), 500);
      };
      box.addEventListener("input", onChange);
      box.addEventListener("change", onChange);
    });

    // Workspace: task-named sections. The tree folds into a Sections button on a narrow page.
    root.querySelectorAll(".settings-workspace").forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = "1";
      const leaves = [...box.querySelectorAll(".side-tree__leaf[data-section]")];
      const panels = leaves.map((l) => document.getElementById(l.dataset.section));
      panels.forEach((p) => { if (p) p.tabIndex = -1; });
      leaves.forEach((leaf, i) => leaf.addEventListener("click", (e) => {
        e.preventDefault();
        leaves.forEach((l, j) => { if (j === i) l.setAttribute("aria-current", "page"); else l.removeAttribute("aria-current"); if (panels[j]) panels[j].hidden = j !== i; });
        panels[i]?.focus();
      }));
      const menu = box.querySelector(".settings-workspace__menu"), wide = window.matchMedia("(min-width: 52rem)");
      if (menu) { const fit = () => { menu.open = wide.matches; }; fit(); wide.addEventListener("change", fit); }
    });
  }
  /* /part */

  // Parts loaded as their own files (see the note above) add their set-up here; setup() runs them with the rest.
  const partSetups = { first: [], last: [] };
  function addSetup(run, first = false) {
    partSetups[first ? "first" : "last"].push(run);
  }
  function setup(root) {
    setupLogViews(root); // part
    partSetups.first.forEach((run) => run(root)); // a part's set-up that must run before setupToggles (the log viewer's chips)
    setupMenus(root);
    setupShelves(root);
    setupLayers(root);
    setupDialogs(root);
    setupFolds(root);
    setupToggles(root);
    setupCopy(root);
    setupHistoryBack(root);
    setupSearch(root);
    setupHeaderFit(root);
    setupDisplay(root);
    setupAzJump(root);
    setupSortables(root);
    setupSideTrees(root);
    setupSolvers(root);
    setupTabs(root); // part
    setupWizards(root); // part
    setupPreviewPanes(root); // part
    setupOptionMedia(root); // part
    setupSentences(root); // part
    setupMoreRows(root); // part
    setupPictureViewers(root); // part
    setupDataList(root); // part
    setupComboboxes(root); // part
    setupCharts(root); // part
    setupErrorSummaries(root); // part
    setupSecrets(root); // part
    setupSchedules(root); // part
    setupTagInputs(root); // part
    setupPopovers(root); // part
    setupAlerts(root); // part
    setupTooltips(root);
    setupCommandPalette(root); // part
    setupAudioTrimmer(root); // part
    setupScheduleGrid(root); // part
    setupBreakBoard(root); // part
    setupBroadcast(root); // part
    setupSettingsPatterns(root); // part

    partSetups.last.forEach((run) => run(root));
  }
  /* Waiting standard (DASH-493): set a count bar (.progress.progress--running with role="progressbar") to `done` of
     `total`. It eases onto the count, then creeps towards the next one over `eachMs` (the usual time for one item),
     never past 90% of the way, so the bar never sits still while an item works. With less motion asked for it only
     steps. The words beside the bar still carry the count; this changes the bar and its aria-valuenow only. */
  function creepProgress(bar, done, total, eachMs = 0) {
    const fill = bar && bar.firstElementChild;
    if (!fill || !total) return;
    const start = 4;
    const pct = (i) => Math.min(100, start + ((100 - start) * i) / total);
    const still = motionStill();
    bar.setAttribute("aria-valuenow", String(done));
    clearTimeout(bar._creep);
    fill.style.transition = still ? "none" : "width 300ms ease-out";
    fill.style.width = `${pct(done)}%`;
    if (still || !eachMs || done >= total) return;
    bar._creep = setTimeout(() => {
      fill.style.transition = `width ${eachMs}ms linear`;
      fill.style.width = `${pct(done) + (pct(done + 1) - pct(done)) * 0.9}%`;
    }, 320);
  }
  window.SharedComponents = { setup, applyTheme, creepProgress, setupHeaderFit, fitHeader, motionStill,
    setupSideTrees, setupSolvers, setupSearch, setupSearchIcons, setupSortables, openLayer, toast, savedNote, savedHere, savedSlot,
    copyText, setupHistoryBack, azLetter, azJump, azGo, loadMore, pageBanner, setupTooltips, say, addSetup, 
    kit: { focusable, announcer, toast, copyText, sprite, escapeHtml, num, fold, andList, say, ownStatus, notice } };
  Object.assign(window.SharedComponents, { wait }); // the waiting mark builder
  Object.assign(window.SharedComponents, { notice }); // the notice builder
  Object.assign(window.SharedComponents, { plural, clock, num }); // counts and clock times in words
  Object.assign(window.SharedComponents, { progress, setProgress }); // the progress bar builder
  Object.assign(window.SharedComponents, { logView, setupTabs, combobox, sparkline, gauge, pagination, showErrors, clearErrors, setFieldError, // part
    setupWizards, setPreview, setupPreviewPanes, setupOptionMedia, setupSentences, setupMoreRows, setupDataList, setupPictureViewers, // part
    setupSecrets, scheduleWords, nextRun, setupSchedules, setupTagInputs, setupPopovers, setupAlerts, commandPalette, // part
    setupAudioTrimmer, setupScheduleGrid, setupBreakBoard, setupBroadcast, setupSettingsPatterns }); // part
  // An app that wires its own behaviour (Starboard's page scripts) loads this file with data-manual, or
  // sets window.SharedComponentsManual = true first, and calls setup() or openLayer() itself.
  const manual = window.SharedComponentsManual || document.currentScript?.hasAttribute("data-manual");
  if (!manual) document.addEventListener("DOMContentLoaded", () => setup());
})();
