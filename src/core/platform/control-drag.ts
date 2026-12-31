const controlSelector =
  'a,button,summary,[role="button"],[role="link"],[role="menuitem"],img,svg';

/** Keep native link/image drag previews out of the app's pointer gestures. */
export function installControlDragGuard(): () => void {
  function preventControlDrag(event: DragEvent) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const editable = target.closest("input,textarea,select,[contenteditable]");
    if (
      editable &&
      editable.getAttribute("contenteditable")?.toLowerCase() !== "false"
    )
      return;
    if (target.closest(controlSelector)) event.preventDefault();
  }
  document.addEventListener("dragstart", preventControlDrag, true);
  return () =>
    document.removeEventListener("dragstart", preventControlDrag, true);
}
