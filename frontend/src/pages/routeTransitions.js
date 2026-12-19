function removeTransitionState(root) {
  delete root.dataset.dhRouteTransition;
  root.style.removeProperty('--dh-transition-x');
  root.style.removeProperty('--dh-transition-y');
}

export function navigateWithLandingTransition({
  event,
  to,
  navigate,
  documentRef = document,
  windowRef = window,
  prefersReducedMotion = false,
}) {
  if (
    prefersReducedMotion
    || event.defaultPrevented
    || event.button !== 0
    || event.metaKey
    || event.ctrlKey
    || event.shiftKey
    || event.altKey
    || event.currentTarget?.target === '_blank'
  ) return false;

  event.preventDefault();
  const root = documentRef.documentElement;
  const x = Number.isFinite(event.clientX) ? event.clientX : windowRef.innerWidth / 2;
  const y = Number.isFinite(event.clientY) ? event.clientY : windowRef.innerHeight / 2;
  root.style.setProperty('--dh-transition-x', `${x}px`);
  root.style.setProperty('--dh-transition-y', `${y}px`);

  if (typeof documentRef.startViewTransition === 'function') {
    let didNavigate = false;
    try {
      root.dataset.dhRouteTransition = 'view';
      const transition = documentRef.startViewTransition(() => {
        didNavigate = true;
        navigate(to);
      });
      if (transition?.finished?.then) {
        transition.finished.then(
          () => removeTransitionState(root),
          () => removeTransitionState(root),
        );
      } else {
        windowRef.setTimeout(() => removeTransitionState(root), 700);
      }
      return true;
    } catch {
      root.dataset.dhRouteTransition = 'fade';
      if (!didNavigate) navigate(to);
      windowRef.setTimeout(() => removeTransitionState(root), 200);
      return true;
    }
  }

  root.dataset.dhRouteTransition = 'fade';
  navigate(to);
  windowRef.setTimeout(() => removeTransitionState(root), 200);
  return true;
}
