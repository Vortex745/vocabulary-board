"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { cycleTab, focusFirstIn } from "../focusable";
import { inLayerAbove, type Layer, openLayer, ownsEscape, trapAbove } from "../layers";
import { isKeyboardModality, watchModality } from "../modality";

export interface FocusTrapOptions {
  /** Called on Escape while this is the innermost open layer. */
  onEscape?: () => void;
}

export function useFocusTrap(
  open: boolean,
  panel: RefObject<HTMLElement | null>,
  { onEscape }: FocusTrapOptions = {},
) {
  const escapeRef = useRef(onEscape);
  useLayoutEffect(() => {
    escapeRef.current = onEscape;
  });

  useEffect(() => {
    watchModality();
  }, []);

  useEffect(() => {
    if (!open || !panel.current) return;
    const layer: Layer = {
      contains: (target) => Boolean(panel.current?.contains(target)),
      traps: true,
      get escape() {
        return Boolean(escapeRef.current);
      },
    };
    const closeLayer = openLayer(layer);
    const returnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (!panel.current.contains(document.activeElement)) {
      if (isKeyboardModality()) {
        focusFirstIn(panel.current);
      } else {
        panel.current.focus({ preventScroll: true });
      }
    }

    const onFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || !panel.current) return;
      if (panel.current.closest("[inert]") || panel.current.contains(target)) return;
      if (inLayerAbove(layer, target) || trapAbove(layer)) return;
      focusFirstIn(panel.current);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!escapeRef.current || !ownsEscape(layer, event)) return;
        event.preventDefault();
        escapeRef.current();
        return;
      }
      const active = document.activeElement;
      if (event.defaultPrevented || (active && inLayerAbove(layer, active))) return;
      cycleTab(event, panel.current);
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("keydown", onKey);
      closeLayer();
      if (isKeyboardModality() && returnFocus?.isConnected && !returnFocus.closest("[inert]")) {
        returnFocus.focus({ preventScroll: true });
      }
    };
  }, [open, panel]);
}
