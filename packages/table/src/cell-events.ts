import { Effect, FiberHandle, Queue, Schema, Stream } from "effect";
import { Mount } from "effect/ui";
import {
  CellSelection,
  bounds,
  contains,
  select,
  type Point,
} from "./cell-range.js";

const Inputs = Schema.Struct({
  selection: CellSelection,
  rows: Schema.Natural,
  cols: Schema.Natural,
  text: Schema.String,
  cellText: Schema.String,
});
type Inputs = typeof Inputs.Type;
const at = (cell: HTMLElement): Point => ({
  row: Number(cell.dataset.cellRow),
  col: Number(cell.dataset.cellCol),
});
const same = (a: Point, b: Point) => a.row === b.row && a.col === b.col;
const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max));

function reveal(cell: HTMLElement) {
  cell.focus({ preventScroll: true });
  cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  const viewport = cell.closest<HTMLElement>(".wb-table-scroll");
  if (!viewport || getComputedStyle(cell).position === "sticky") return;
  const style = getComputedStyle(cell);
  const pinned = parseFloat(style.getPropertyValue("--wb-pinned-width")) || 0;
  const actions = parseFloat(style.getPropertyValue("--wb-actions-width")) || 0;
  const area = viewport.getBoundingClientRect(),
    rect = cell.getBoundingClientRect();
  if (rect.left < area.left + pinned)
    viewport.scrollLeft += rect.left - area.left - pinned;
  else if (rect.right > area.right - actions)
    viewport.scrollLeft += rect.right - area.right + actions;
}

function attach(
  root: HTMLElement,
  initial: Inputs,
  signal: AbortSignal,
  runCopy: (effect: Effect.Effect<void>) => void,
  emit: (value: Inputs["selection"]) => void,
) {
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  let input = initial;
  let selection = input.selection;
  let pending: Point | null = null;
  let drag: { id: number; anchor: Point; x: number; y: number } | null = null;
  let frame = 0;
  let touch = false;
  const lookup = ({ row, col }: Point) =>
    root.querySelector<HTMLElement>(
      `td[data-cell-row="${row}"][data-cell-col="${col}"]`,
    );
  function target(node: EventTarget | null) {
    if (
      !(node instanceof Element) ||
      !root.contains(node) ||
      node.closest("button,a,input,select,textarea")
    )
      return null;
    return node.closest<HTMLElement>("td[data-cell-row]");
  }
  function focusPending() {
    if (!pending) return;
    const cell = lookup(pending);
    if (!cell) return;
    pending = null;
    reveal(cell);
  }
  const observer = new MutationObserver(focusPending);
  observer.observe(root, { subtree: true, childList: true });
  function change(next: Inputs["selection"], focus = false) {
    selection = next;
    pending = focus && next ? next.end : null;
    emit(next);
    focusPending();
  }
  const opener = (source: "menu" | "details") =>
    root.querySelector<HTMLElement>(
      '.wb-cell-strip [data-cell-action="' + source + '"]',
    );
  function outsidePopup(target: EventTarget | null) {
    const menu = selection?.menu;
    if (!menu || !(target instanceof Element)) return false;
    return (
      !root.querySelector(".wb-cell-popup")?.contains(target) &&
      !(menu.source !== "cell" && opener(menu.source)?.contains(target))
    );
  }
  function closeMenu(focus: boolean) {
    if (!selection?.menu) return;
    const point = selection.menu;
    change({ ...selection, menu: null });
    if (!focus) return;
    if (point.source === "cell") {
      pending = point;
      focusPending();
    } else opener(point.source)?.focus({ preventScroll: true });
  }
  const table = root.closest("[data-table]");
  table?.addEventListener(
    "click",
    (e) => {
      const entry =
        e.target instanceof Element && e.target.closest(".wb-cell-entry");
      if (entry && entry.closest("[data-table]") === table) {
        change(select({ row: 0, col: 0 }), true);
      }
    },
    { signal },
  );
  function showMenu(point: Point, x: number, y: number) {
    const range =
      selection && contains(bounds(selection), point)
        ? selection
        : select(point);
    change({
      ...range,
      extend: false,
      menu: { ...point, source: "cell", x, y },
    });
  }
  function announce(message: string) {
    const status = root.querySelector<HTMLElement>(".wb-cell-feedback");
    if (status) status.textContent = message;
  }
  function copy(text: string) {
    runCopy(
      Effect.tryPromise(() => win.navigator.clipboard.writeText(text)).pipe(
        Effect.match({
          onSuccess: () => announce("Copied"),
          onFailure: () =>
            announce(
              "Copy unavailable. Select a cell and use your keyboard’s Copy shortcut.",
            ),
        }),
      ),
    );
  }
  function start(cell: HTMLElement, shift: boolean) {
    const point = at(cell);
    const next = select(
      point,
      selection && (shift || selection.extend) ? selection.anchor : point,
    );
    change(next);
    cell.focus({ preventScroll: true });
    return next;
  }
  function finish() {
    drag = null;
    win.cancelAnimationFrame(frame);
    frame = 0;
  }
  function move() {
    frame = 0;
    if (!drag) return;
    const viewport = root.querySelector<HTMLElement>(".wb-table-scroll");
    if (!viewport) return;
    const area = viewport.getBoundingClientRect();
    const top = Math.max(
      0,
      area.top,
      viewport.querySelector("th")?.getBoundingClientRect().bottom ?? 0,
      doc.querySelector(".wb-workspace-header")?.getBoundingClientRect()
        .bottom ?? 0,
    );
    const actions =
      parseFloat(
        getComputedStyle(viewport).getPropertyValue("--wb-actions-width"),
      ) || 0;
    const right = Math.max(area.left + 2, area.right - actions);
    const bottom = Math.min(
      win.innerHeight,
      area.bottom,
      root.querySelector(".wb-cell-strip")?.getBoundingClientRect().top ??
        Infinity,
    );
    const speed = (n: number, start: number, end: number) =>
      n < start + 20 ? -16 : n > end - 20 ? 16 : 0;
    const dy = speed(drag.y, top, bottom),
      dx = speed(drag.x, area.left, right);
    if (dx) viewport.scrollLeft += dx;
    if (dy) {
      if (viewport.scrollHeight > viewport.clientHeight + 1)
        viewport.scrollTop += dy;
      else win.scrollBy(0, dy);
    }
    const cell = target(
      doc.elementFromPoint(
        Math.max(area.left + 1, Math.min(drag.x, right - 2)),
        Math.max(top + 6, Math.min(drag.y, bottom - 2)),
      ),
    );
    if (cell && (!selection || !same(at(cell), selection.end))) {
      change(select(at(cell), drag.anchor));
      cell.focus({ preventScroll: true });
    }
    if (dx || dy) frame = win.requestAnimationFrame(move);
  }
  doc.addEventListener(
    "pointerdown",
    (e) => {
      touch = e.pointerType === "touch";
      const inside = e.target instanceof Element && root.contains(e.target);
      if (outsidePopup(e.target)) closeMenu(false);
      if (!inside || e.button !== 0 || touch) return;
      const cell = target(e.target);
      if (!cell) return;
      e.preventDefault();
      const { anchor } = start(cell, e.shiftKey);
      drag = { id: e.pointerId, anchor, x: e.clientX, y: e.clientY };
    },
    { signal },
  );
  doc.addEventListener(
    "pointermove",
    (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!frame) frame = win.requestAnimationFrame(move);
    },
    { signal },
  );
  doc.addEventListener(
    "pointerup",
    (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      const cell = target(e.target);
      if (cell && selection && !same(at(cell), selection.end)) {
        change(select(at(cell), drag.anchor));
        cell.focus({ preventScroll: true });
      }
      finish();
    },
    { signal },
  );
  doc.addEventListener("pointercancel", finish, { signal });
  win.addEventListener("blur", finish, { signal });
  root.addEventListener(
    "contextmenu",
    (e) => {
      const cell = target(e.target);
      if (!cell) return;
      e.preventDefault();
      finish();
      showMenu(at(cell), e.clientX, e.clientY);
    },
    { signal },
  );
  root.addEventListener(
    "click",
    (e) => {
      if (!(e.target instanceof Element)) return;
      const cell = target(e.target);
      if (cell && (e.detail === 0 || touch)) {
        start(cell, e.shiftKey);
        return;
      }
      const action = e.target.closest<HTMLElement>("[data-cell-action]");
      if (!action || !selection) return;
      switch (action.dataset.cellAction) {
        case "dismiss":
          closeMenu(true);
          break;
        case "details":
        case "menu": {
          const source = action.dataset.cellAction;
          if (selection.menu?.source === source) closeMenu(true);
          else
            change({
              ...selection,
              extend: false,
              menu: { ...selection.end, source },
            });
          break;
        }
        case "copy":
        case "value":
          copy(
            action.dataset.cellAction === "value" ? input.cellText : input.text,
          );
          closeMenu(true);
          break;
        case "extend":
          change({ ...selection, extend: !selection.extend });
          break;
        case "clear":
          lookup(selection.end)?.focus({ preventScroll: true });
          change(null);
          break;
      }
    },
    { signal },
  );
  doc.addEventListener(
    "copy",
    (e) => {
      if (!selection || !target(doc.activeElement) || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData("text/plain", input.text);
      announce("Copied");
    },
    { signal },
  );
  function keydown(e: KeyboardEvent) {
    if (!(e.target instanceof Node) || !root.contains(e.target)) return;
    const cell = target(e.target);
    const menu = root.querySelector<HTMLElement>(".wb-cell-menu");
    const consume = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (
      e.key === "Escape" &&
      selection &&
      (menu ||
        cell ||
        (e.target instanceof Element && e.target.closest(".wb-cell-strip")))
    ) {
      consume();
      if (selection.menu) closeMenu(true);
      else change(null);
      return;
    }
    if (menu) {
      if (e.key === "Tab") {
        closeMenu(true);
        return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      consume();
      const actions = [
        ...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
      ];
      const index = actions.findIndex((b) => b === doc.activeElement);
      actions[
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? actions.length - 1
            : (index + (e.key === "ArrowDown" ? 1 : -1) + actions.length) %
              actions.length
      ]?.focus();
      return;
    }
    if (!cell || e.altKey) return;
    const current = at(cell);
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      consume();
      const rect = cell.getBoundingClientRect();
      showMenu(current, rect.left, rect.bottom);
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "a") {
      consume();
      change(
        select(
          { row: input.rows - 1, col: input.cols - 1 },
          { row: 0, col: 0 },
        ),
        true,
      );
      return;
    }
    const last = input.rows - 1,
      right = input.cols - 1;
    let { row, col } = current;
    const page = Math.max(
      1,
      Math.floor(
        Math.min(
          win.innerHeight,
          root.querySelector(".wb-table-scroll")?.clientHeight ?? Infinity,
        ) / Math.max(1, cell.offsetHeight),
      ) - 2,
    );
    switch (e.key) {
      case "ArrowUp":
        row = mod ? 0 : row - 1;
        break;
      case "ArrowDown":
        row = mod ? last : row + 1;
        break;
      case "ArrowLeft":
        col = mod ? 0 : col - 1;
        break;
      case "ArrowRight":
        col = mod ? right : col + 1;
        break;
      case "Home":
        col = 0;
        if (mod) row = 0;
        break;
      case "End":
        col = right;
        if (mod) row = last;
        break;
      case "PageUp":
        row -= page;
        break;
      case "PageDown":
        row += page;
        break;
      default:
        return;
    }
    consume();
    const end = { row: clamp(row, last), col: clamp(col, right) };
    change(
      select(end, e.shiftKey ? (selection?.anchor ?? current) : end),
      true,
    );
  }
  doc.addEventListener(
    "focusin",
    (event) => {
      if (selection?.menu?.source === "details" && outsidePopup(event.target))
        closeMenu(false);
    },
    { signal },
  );
  // Handle grid shortcuts before a containing dialog handles Escape.
  win.addEventListener("keydown", keydown, { signal, capture: true });
  // Programmatic scrolling while a virtual row gains focus can finish after
  // the menu opens. Dismiss only when the user scrolls outside the menu.
  function dismissOnScroll(e: Event) {
    if (!(e.target instanceof Element && e.target.closest(".wb-cell-popup")))
      closeMenu(false);
  }
  doc.addEventListener("wheel", dismissOnScroll, { signal, passive: true });
  doc.addEventListener("touchmove", dismissOnScroll, { signal, passive: true });
  win.addEventListener("resize", () => closeMenu(false), { signal });
  function sync(next: Inputs) {
    const previous = input;
    input = next;
    selection = next.selection;
    if (!selection) {
      pending = null;
      return;
    }
    if (previous.text !== next.text) announce("");
    const menu = selection.menu;
    const popup = root.querySelector<HTMLElement>(".wb-cell-popup");
    if (menu && popup) {
      let x, y;
      if (menu.source === "cell") {
        x = menu.x;
        y = menu.y;
      } else {
        const anchor = opener(menu.source)?.getBoundingClientRect();
        if (!anchor) return;
        x = anchor.left;
        const above = anchor.top - popup.offsetHeight - 6;
        y =
          above < 8 &&
          anchor.bottom + popup.offsetHeight + 14 <= win.innerHeight
            ? anchor.bottom + 6
            : above;
      }
      popup.style.left =
        8 + clamp(x - 8, win.innerWidth - popup.offsetWidth - 16) + "px";
      popup.style.top =
        8 + clamp(y - 8, win.innerHeight - popup.offsetHeight - 16) + "px";
      if (!popup.contains(doc.activeElement)) {
        (menu.source === "details"
          ? popup
          : popup.querySelector("button")
        )?.focus({ preventScroll: true });
      }
    }
    focusPending();
  }
  return {
    sync,
    dispose: () => {
      observer.disconnect();
      finish();
    },
  };
}

export const TrackCells = Mount.makeStream(
  "TrackTableCells",
  { args: Inputs.fields },
  (root: HTMLDivElement, initial, changes) =>
    Stream.callback<Inputs["selection"]>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const runCopy = yield* FiberHandle.makeRuntime<never>();
        const events = yield* Effect.acquireRelease(
          Effect.sync(() =>
            attach(root, initial, signal, runCopy, (value) => {
              Queue.offerUnsafe(queue, value);
            }),
          ),
          (events) => Effect.sync(events.dispose),
        );
        events.sync(initial);
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => events.sync(next)),
        );
      }),
    ),
);
