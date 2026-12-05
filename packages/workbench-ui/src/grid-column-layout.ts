import { Effect, Queue, Stream } from "effect";
import { Mount } from "effect/ui";

export const minWidth = 88;
export const maxWidth = 960;
export const clampWidth = (value: number) =>
  Math.min(maxWidth, Math.max(minWidth, Math.round(value)));
type Resize = { id: string; width: number | null };

// Use measured widths, including padding and zoom. If sticky areas would
// meet, let trailing pins scroll until the viewport grows again.
function watchPins(root: HTMLDivElement) {
  let pinnedCount = 0;
  const measure = () => {
    const viewport = root.querySelector<HTMLElement>(".wb-table-scroll");
    // Keep the adjacent tools aligned when headings wrap or the scroll hint appears.
    const layout = root.closest<HTMLElement>(".wb-table-layout");
    const heading = viewport
      ?.querySelector("thead")
      ?.getBoundingClientRect().height;
    const hint = root
      .querySelector(".wb-table-scroll-hint")
      ?.getBoundingClientRect().height;
    layout?.style.setProperty(
      "--wb-grid-heading-height",
      heading ? heading + "px" : "",
    );
    layout?.style.setProperty("--wb-grid-hint-height", hint ? hint + "px" : "");
    const actions =
      viewport
        ?.querySelector<HTMLElement>(
          ".wb-table-pin-last-column thead th:last-child",
        )
        ?.getBoundingClientRect().width ?? 0;
    const available = (viewport?.clientWidth ?? 0) - actions - minWidth;
    let left = 0;
    const offsets: number[] = [];
    for (const th of Array.from(
      root.querySelectorAll("thead th[data-pinned]"),
    )) {
      const width = th.getBoundingClientRect().width;
      if (left + width > available) break;
      offsets.push(left);
      left += width;
    }
    offsets.forEach((offset, index) => {
      root.style.setProperty("--wb-pin-" + index, offset + "px");
      root.style.setProperty("--wb-pin-layer-" + index, "1");
    });
    for (let i = offsets.length; i < pinnedCount; i++) {
      root.style.removeProperty("--wb-pin-" + i);
      root.style.removeProperty("--wb-pin-layer-" + i);
    }
    pinnedCount = offsets.length;
    root.style.setProperty("--wb-pinned-width", left + "px");
    root.style.setProperty("--wb-actions-width", actions + "px");
  };
  const sizes = new ResizeObserver(measure);
  const refresh = () => {
    sizes.disconnect();
    sizes.observe(root);
    root.querySelectorAll("thead th").forEach((th) => sizes.observe(th));
    measure();
  };
  const tree = new MutationObserver((changes) => {
    if (
      changes.some(
        ({ target }) => target instanceof Element && !target.closest("tbody"),
      )
    )
      refresh();
  });
  tree.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-pinned"],
  });
  refresh();
  return () => {
    sizes.disconnect();
    tree.disconnect();
  };
}

function dragWidths(root: HTMLDivElement, send: (value: Resize) => void) {
  let drag:
    | {
        pointer: number;
        id: string;
        start: number;
        width: number;
        variable: string;
      }
    | undefined;
  const clear = () => {
    if (!drag) return;
    root.style.removeProperty(drag.variable);
    root.removeAttribute("data-resizing");
    drag = undefined;
  };
  const header = (target: EventTarget | null) =>
    target instanceof Element
      ? target.closest(".wb-column-grip")?.closest("th")
      : undefined;
  const down = (e: PointerEvent) => {
    const th = header(e.target);
    if (!th || drag || e.button !== 0 || !(e.target instanceof Element)) return;
    e.preventDefault();
    e.stopPropagation();
    drag = {
      pointer: e.pointerId,
      id: th.dataset.field!,
      start: e.clientX,
      width: th.getBoundingClientRect().width,
      variable: "--wb-drag-" + th.cellIndex,
    };
    e.target.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    root.setAttribute("data-resizing", "");
    root.style.setProperty(
      drag.variable,
      clampWidth(drag.width + e.clientX - drag.start) + "px",
    );
  };
  const up = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    if (e.clientX !== drag.start)
      send({
        id: drag.id,
        width: clampWidth(drag.width + e.clientX - drag.start),
      });
    clear();
  };
  const reset = (e: MouseEvent) => {
    const th = header(e.target);
    if (th) send({ id: th.dataset.field!, width: null });
  };
  root.addEventListener("pointerdown", down);
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", up);
  root.addEventListener("lostpointercapture", clear);
  root.addEventListener("dblclick", reset);
  return () => {
    clear();
    root.removeEventListener("pointerdown", down);
    root.removeEventListener("pointermove", move);
    root.removeEventListener("pointerup", up);
    root.removeEventListener("lostpointercapture", clear);
    root.removeEventListener("dblclick", reset);
  };
}

export const ManageColumns = Mount.makeStream(
  "ManageGridColumns",
  {},
  (root: HTMLDivElement) =>
    Stream.callback<Resize>((queue) =>
      Effect.gen(function* () {
        const stopPins = watchPins(root);
        const stopDrag = dragWidths(root, (value) =>
          Queue.offerUnsafe(queue, value),
        );
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stopPins();
            stopDrag();
          }),
        );
      }),
    ),
);
