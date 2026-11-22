(() => {
  if (globalThis.__ruxexBrowserContentInstalled) return;
  globalThis.__ruxexBrowserContentInstalled = true;

  const refs = new Map();
  let nextRef = 0;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "ruxex-browser-operation") return;
    try {
      sendResponse({ success: true, result: operate(message.operation, message.args ?? {}) });
    } catch (error) {
      sendResponse({ success: false, error: error instanceof Error ? error.message : "Page operation failed." });
    }
  });

  function operate(operation, args) {
    switch (operation) {
      case "snapshot":
        return snapshot();
      case "click":
        return click(args.ref);
      case "fill":
        return fill(args.ref, args.value);
      case "press":
        return press(args.ref, args.key);
      case "scroll":
        return scroll(args.direction, args.amount);
      default:
        throw new Error("Unsupported page operation.");
    }
  }

  function snapshot() {
    refs.clear();
    nextRef = 0;
    const elements = [...document.querySelectorAll(
      "a[href],button,input:not([type=password]):not([type=hidden]):not([type=file]),textarea,select,[role=button],[role=link]"
    )].filter(isVisible).slice(0, 150);
    const controls = elements.map((element) => {
      const ref = "r" + (++nextRef);
      refs.set(ref, element);
      return {
        ref,
        role: roleOf(element),
        label: labelOf(element).slice(0, 300),
        href: element instanceof HTMLAnchorElement ? safeUrl(element.href) : undefined,
        inputType: element instanceof HTMLInputElement ? element.type : undefined,
        disabled: "disabled" in element ? Boolean(element.disabled) : false,
      };
    });
    return {
      url: safeUrl(location.href),
      title: document.title.slice(0, 300),
      text: (document.body?.innerText ?? "").trim().slice(0, 12000),
      controls,
    };
  }

  function click(ref) {
    const element = requireRef(ref);
    if (!(element.matches("a[href],button,[role=button],[role=link],input[type=button],input[type=submit]"))) {
      throw new Error("The reference is not a clickable control.");
    }
    if ("disabled" in element && element.disabled) throw new Error("The control is disabled.");
    element.click();
    return { clicked: true, label: labelOf(element).slice(0, 200) };
  }

  function fill(ref, value) {
    const element = requireRef(ref);
    const allowed = element instanceof HTMLTextAreaElement
      || (element instanceof HTMLInputElement && ["text", "search", "email", "tel", "url", "number"].includes(element.type));
    if (!allowed) throw new Error("The reference is not a supported text field.");
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
    if (!setter) throw new Error("The text field cannot be edited.");
    setter.call(element, String(value).slice(0, 8000));
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return { filled: true, label: labelOf(element).slice(0, 200) };
  }

  function press(ref, key) {
    const allowedKeys = new Set(["Enter", "Tab", "Escape", "ArrowDown", "ArrowUp"]);
    if (!allowedKeys.has(key)) throw new Error("This key is not supported.");
    const element = requireRef(ref);
    element.focus();
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    element.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
    return { pressed: key, defaultPrevented: event.defaultPrevented };
  }

  function scroll(direction, amount) {
    if (!["up", "down"].includes(direction) || !Number.isInteger(amount) || amount < 100 || amount > 1200) {
      throw new Error("Scroll direction or amount is invalid.");
    }
    window.scrollBy({ top: direction === "down" ? amount : -amount, behavior: "auto" });
    return { scrollY: Math.round(window.scrollY) };
  }

  function requireRef(ref) {
    const element = refs.get(ref);
    if (!element || !element.isConnected || !isVisible(element)) {
      throw new Error("That page reference is stale. Take a new snapshot.");
    }
    return element;
  }

  function isVisible(element) {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) !== 0
      && rect.width > 0 && rect.height > 0;
  }

  function labelOf(element) {
    const aria = element.getAttribute("aria-label");
    if (aria) return aria;
    if (element.id) {
      const label = document.querySelector('label[for="' + CSS.escape(element.id) + '"]');
      if (label?.textContent?.trim()) return label.textContent.trim();
    }
    const text = element.innerText || element.getAttribute("placeholder") || element.getAttribute("title")
      || element.getAttribute("alt") || (element instanceof HTMLInputElement ? element.value : "");
    return (text ?? "").trim().replace(/\s+/g, " ");
  }

  function roleOf(element) {
    if (element.getAttribute("role")) return element.getAttribute("role");
    if (element instanceof HTMLButtonElement || element instanceof HTMLInputElement && ["button", "submit"].includes(element.type)) {
      return "button";
    }
    if (element instanceof HTMLAnchorElement) return "link";
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return "textbox";
    if (element instanceof HTMLSelectElement) return "combobox";
    return element.tagName.toLowerCase();
  }

  function safeUrl(rawUrl) {
    try {
      const url = new URL(rawUrl);
      return url.protocol === "http:" || url.protocol === "https:" ? url.origin + url.pathname : "";
    } catch {
      return "";
    }
  }
})();

\n