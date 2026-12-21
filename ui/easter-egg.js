(() => {
  const brandArea = document.querySelector(".titlebar-brand");
  const catLink = document.querySelector('.nav-item[data-page="cat"]');
  if (!brandArea || !catLink) return;

  let taps = 0;
  let timer = 0;
  let catsVisible = false;

  const applyState = () => {
    document.body.classList.toggle("cats-returned", catsVisible);
    catLink.hidden = !catsVisible;
  };
  window.restoreCatsReturned = value => {
    catsVisible = value === true;
    applyState();
  };
  applyState();

  brandArea.addEventListener("click", async () => {
    taps += 1;
    clearTimeout(timer);
    timer = setTimeout(() => { taps = 0; }, 950);
    if (taps < 5) return;

    taps = 0;
    clearTimeout(timer);
    const previous = catsVisible;
    catsVisible = !catsVisible;
    applyState();
    try {
      const settings = await window.pywebview.api.save_settings({ cats_returned: catsVisible });
      if (window.state) window.state.settings = settings;
    } catch {
      catsVisible = previous;
      applyState();
    }
  });
})();
