export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  cls = "",
) {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}
export function box(cls: string, ...children: (Node | string)[]) {
  const e = el("div", "", cls);
  e.append(...children);
  return e;
}
const paths: Record<string, string> = {
  logo: "M3 16V8h4v8zM10 20V4h4v16zM17 18V6h4v12z",
  settings:
    "M4 7h5m4 0h7M4 17h9m4 0h3M9 7a2 2 0 1 0 4 0 2 2 0 1 0 -4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0 -4 0",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  close: "M6 6l12 12M6 18L18 6",
  asc: "M3 6h6M3 12h10M3 18h15",
  desc: "M3 6h15M3 12h10M3 18h6",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l3 2",
  graph: "M5 19v-6M12 19V4M19 19V9",
  refresh: "M20 10a8 8 0 1 0 -1 7M20 4v6h-6",
  compact: "M3 5h18v14H3zM3 10h18",
};
export function icon(name: string) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "i-" + name);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 24");
  // One path per subpath, so the parts can be animated separately.
  for (const d of paths[name].split(/(?=M)/)) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", name === "logo" ? "currentColor" : "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.8");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    svg.append(p);
  }
  return svg;
}
export function button(
  label: string,
  click: () => unknown,
  cls = "",
  glyph = "",
) {
  const b = el("button", cls === "icon" ? "" : label, cls);
  b.type = "button";
  if (glyph) b.prepend(icon(glyph));
  if (cls === "icon") {
    b.dataset.tip = label;
    b.setAttribute("aria-label", label);
  }
  b.onclick = () => click();
  return b;
}
export function hint<T extends HTMLElement>(e: T, text: string) {
  e.dataset.tip = text;
  if (!e.hasAttribute("aria-label")) e.setAttribute("aria-description", text);
  return e;
}
// Hints use a popover: it stays above modal dialogs and is never clipped.
export function tooltips(root: ShadowRoot) {
  const tip = el("div", "", "tip");
  tip.popover = "manual";
  tip.setAttribute("aria-hidden", "true");
  root.append(tip);
  let timer = 0,
    current: HTMLElement | null = null;
  const hide = () => {
    clearTimeout(timer);
    current = null;
    if (tip.matches(":popover-open")) tip.hidePopover();
  };
  const show = (e: Event) => {
    const target =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>("[data-tip]")
        : null;
    if (target === current) return;
    hide();
    if (!target) return;
    current = target;
    timer = window.setTimeout(() => {
      if (!target.isConnected) return hide();
      tip.textContent = target.dataset.tip!;
      tip.showPopover();
      const r = target.getBoundingClientRect(),
        w = tip.offsetWidth,
        h = tip.offsetHeight;
      const x = r.left + (r.width - w) / 2,
        y = r.bottom + 8;
      tip.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
      tip.style.top = (y + h > innerHeight - 8 ? r.top - h - 8 : y) + "px";
    }, 350);
  };
  root.addEventListener("pointerover", show);
  root.addEventListener("focusin", (e) => {
    if ((e.target as Element).matches(":focus-visible")) show(e);
  });
  root.addEventListener("focusout", hide);
  (root.host as HTMLElement).addEventListener("pointerleave", hide);
  root.addEventListener("pointerdown", hide);
  root.addEventListener("keydown", hide);
  window.addEventListener("scroll", hide, { capture: true, passive: true });
  return hide;
}
export function select(label: string, items: string[][], value: string) {
  const e = el("select");
  e.setAttribute("aria-label", label);
  for (const [id, text] of items) e.add(new Option(text, id));
  e.value = value;
  return e;
}
export function input(
  type: string,
  value: number | boolean,
  min = 0,
  max = 6000,
) {
  const e = el("input");
  e.type = type;
  if (typeof value === "boolean") e.checked = value;
  else {
    e.required = true;
    e.value = String(value);
    e.min = String(min);
    e.max = String(max);
  }
  return e;
}
export function field(label: string, control: HTMLElement) {
  const e = el("label");
  if (control instanceof HTMLInputElement && control.type === "checkbox")
    e.append(control, label);
  else e.append(label, control);
  return e;
}
export const line = (label: string, value: string) =>
  box("line", el("span", label), el("small", value));
export function pageList<T>(
  a: T[],
  render: (item: T, i: number) => HTMLElement,
  more: string,
) {
  const root = box("scroll");
  let i = 0;
  const add = () => {
    next.remove();
    const end = Math.min(i + 60, a.length);
    while (i < end) {
      root.append(render(a[i], i));
      i++;
    }
    if (i < a.length) {
      next.textContent = more + " · " + (a.length - i);
      root.append(next);
    }
  };
  const next = button(more, add, "wide");
  add();
  return root;
}
