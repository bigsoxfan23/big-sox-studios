// Opens a folded year when a link points at an update inside it.
const openTarget = () => {
  const target = document.getElementById(location.hash.slice(1));
  const fold = target?.closest('details');
  if (fold && !fold.open) {
    fold.open = true;
    target.scrollIntoView();
  }
};
addEventListener('hashchange', openTarget);
openTarget();
