import type { ViewRegistryEntry } from "./registry.js";

// One pill per view, wrapping instead of scrolling: the repo rule forbids
// horizontal scroll, so the bar stays inside the viewport at any width.
const SWITCHER_STYLE = [
  "position:fixed",
  "top:8px",
  "left:50%",
  "transform:translateX(-50%)",
  "display:flex",
  "flex-wrap:wrap",
  "justify-content:center",
  "gap:4px",
  "max-width:min(100vw - 16px, 1080px)",
  "margin:0",
  "padding:4px",
  "border-radius:10px",
  "background:rgba(18,20,24,0.72)",
  "z-index:30",
].join(";");

const BUTTON_BASE_STYLE = [
  "font:inherit",
  "font-size:12px",
  "line-height:1.4",
  "border-radius:6px",
  "padding:3px 10px",
  "cursor:pointer",
  "white-space:nowrap",
].join(";");

const BUTTON_IDLE_STYLE = [
  BUTTON_BASE_STYLE,
  "color:#ffffff",
  "background:transparent",
  "border:1px solid rgba(255,255,255,0.4)",
].join(";");

const BUTTON_ACTIVE_STYLE = [
  BUTTON_BASE_STYLE,
  "color:#121418",
  "background:#ffffff",
  "border:1px solid #ffffff",
].join(";");

export interface ViewSwitcherOptions {
  readonly registry: readonly ViewRegistryEntry[];
  /** Fires with the registry id when a button is pressed. */
  readonly onSelect: (viewId: string) => void;
}

export interface ViewSwitcher {
  /** The nav element; already appended to `document.body`. */
  readonly element: HTMLElement;
  /** Mark one button as the active view via `aria-current`. */
  setActive(viewId: string): void;
}

/**
 * Creates the persistent view switcher: one button per registered view in a
 * fixed, wrapping bar above every view. Mounting it also retires the
 * decorative page placeholder — from here on navigation happens in place,
 * over the running world, so the landing copy never returns mid-session.
 */
export function createViewSwitcher(options: ViewSwitcherOptions): ViewSwitcher {
  // The placeholder is landing-page content; a navigable app has none.
  document.querySelector("main")?.style.setProperty("display", "none");

  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "View navigation");
  nav.style.cssText = SWITCHER_STYLE;

  const buttons = new Map<string, HTMLButtonElement>();
  for (const entry of options.registry) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = entry.label;
    button.style.cssText = BUTTON_IDLE_STYLE;
    button.addEventListener("click", () => options.onSelect(entry.id));
    nav.append(button);
    buttons.set(entry.id, button);
  }

  document.body.appendChild(nav);

  function setActive(viewId: string): void {
    for (const [id, button] of buttons) {
      if (id === viewId) {
        button.style.cssText = BUTTON_ACTIVE_STYLE;
        button.setAttribute("aria-current", "page");
      } else {
        button.style.cssText = BUTTON_IDLE_STYLE;
        button.removeAttribute("aria-current");
      }
    }
  }

  return { element: nav, setActive };
}
