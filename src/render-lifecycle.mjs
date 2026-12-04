// One owner for context/page lifetime; restoration never resumes a held gesture.
export function bindRenderLifecycle({
  canvas,
  input,
  pause,
  invalidate,
  onLost = () => {},
  onRestored = () => {},
}) {
  let lost = false;
  const lose = (e) => {
    e.preventDefault();
    lost = true;
    input.logic.cancel();
    pause();
    onLost();
  };
  const restore = () => {
    lost = false;
    invalidate();
    onRestored();
  };
  canvas.addEventListener("contextlost", lose);
  canvas.addEventListener("contextrestored", restore);
  return {
    get lost() {
      return lost;
    },
    dispose() {
      canvas.removeEventListener("contextlost", lose);
      canvas.removeEventListener("contextrestored", restore);
    },
  };
}
