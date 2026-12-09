export type InputModality = "keyboard" | "pointer";

let modality: InputModality = "pointer";
let listening = false;

export function watchModality() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key === "Meta" ||
        event.key === "Control" ||
        event.key === "Alt" ||
        event.key === "Shift"
      ) {
        return;
      }
      modality = "keyboard";
    },
    true,
  );
  window.addEventListener("pointerdown", () => {
    modality = "pointer";
  }, true);
}

export function isKeyboardModality() {
  return modality === "keyboard";
}
