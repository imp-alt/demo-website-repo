import {
  installUiStateStyles,
  surfaceStyle,
  BUTTON_CLASS,
  DENSE_FONT,
} from "../../ui/theme.js";
import { VIEW_ORDER, type ViewId } from "./types.js";

/** Short button captions; the surrounding nav label carries the context. */
export const VIEW_LABELS: Readonly<Record<ViewId, string>> = {
  live: "Live City",
  observatory: "Observatory",
  economic: "Economy",
  scenarios: "Scenarios",
  "buildings-districts": "Buildings",
  "municipal-services": "Municipal",
  transportation: "Transport",
  "city-chronicle": "Chronicle",
  "simulation-laboratory": "Laboratory",
};

const SWITCHER_STYLE = [
  "position:fixed",
  "top:8px",
  "left:50%",
  "transform:translateX(-50%)",
  "z-index:9",
  "display:flex",
  "flex-wrap:wrap",
  "align-items:center",
  "justify-content:center",
  "gap:6px",
  "box-sizing:border-box",
  "max-width:calc(100vw - 16px)",
  "padding:6px 8px",
].join(";");

export interface ViewSwitcherOptions {
  /** Id of the mounted view; its button carries aria-current. */
  readonly activeId: ViewId;
  /** Fires when a person picks another view. */
  readonly onSelect: (id: ViewId) => void;
  /** Element the switcher attaches to; defaults to `document.body`. */
  readonly parent?: HTMLElement;
}

/** The persistent switcher bar; setActive() moves the current marker. */
export interface ViewSwitcher {
  /** The nav element, attached to the parent at construction. */
  readonly element: HTMLElement;
  /** Marks `id` as the mounted view and clears every other button. */
  setActive(id: ViewId): void;
}

/**
 * Builds the view switcher: one labelled button per known view inside a
 * named nav landmark, fixed top-centre and wrapping instead of scrolling, so
 * the bar never introduces horizontal overflow. The active view is announced
 * with `aria-current="page"`.
 */
export function createViewSwitcher(options: ViewSwitcherOptions): ViewSwitcher {
  installUiStateStyles();

  const element = document.createElement("nav");
  element.setAttribute("aria-label", "View navigation");
  element.style.cssText = `${SWITCHER_STYLE};${surfaceStyle(DENSE_FONT)}`;

  const buttons = new Map<ViewId, HTMLButtonElement>();
  for (const id of VIEW_ORDER) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = BUTTON_CLASS;
    button.textContent = VIEW_LABELS[id];
    button.addEventListener("click", () => options.onSelect(id));
    element.append(button);
    buttons.set(id, button);
  }

  function setActive(id: ViewId): void {
    for (const [known, button] of buttons) {
      if (known === id) {
        button.setAttribute("aria-current", "page");
      } else {
        button.removeAttribute("aria-current");
      }
    }
  }

  setActive(options.activeId);
  (options.parent ?? document.body).append(element);

  return { element, setActive };
}
