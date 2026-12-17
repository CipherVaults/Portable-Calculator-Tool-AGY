// Every example is readable without JavaScript. Enhance only after all
// tab targets have resolved so chapter and image links stay useful.
const chooser = document.querySelector(".picker");
const tabs = [...chooser.querySelectorAll("a")];
const panels = tabs.map(tab => document.getElementById(tab.hash.slice(1)));

if (panels.length && panels.every(Boolean)) {
  const select = (index, focus = false) => {
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    if (focus) tabs[index].focus();
  };
  const choose = index => {
    select(index, true);
    history.replaceState(null, "", tabs[index].hash);
  };
  const target = () => tabs.findIndex(tab => tab.hash === location.hash);
  chooser.setAttribute("role", "tablist");
  tabs.forEach((tab, i) => {
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panels[i].id);
    panels[i].setAttribute("role", "tabpanel");
    panels[i].setAttribute("aria-labelledby", tab.id);
    tab.addEventListener("click", event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      choose(i);
    });
    tab.addEventListener("keydown", event => {
      const keys = {
        ArrowLeft: (i + tabs.length - 1) % tabs.length,
        ArrowRight: (i + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
        " ": i,
      };
      if (!Object.prototype.hasOwnProperty.call(keys, event.key)) return;
      event.preventDefault();
      choose(keys[event.key]);
    });
  });
  select(Math.max(0, target()));
  window.addEventListener("hashchange", () => {
    const next = target();
    if (next >= 0) {
      select(next);
      chooser.scrollIntoView({ block: "start" });
    }
  });
}

const viewer = document.getElementById("viewer");
if (typeof viewer.showModal === "function") {
  const canvas = viewer.querySelector(".canvas");
  const caption = document.getElementById("description");
  const toggle = document.getElementById("size");
  const setScale = full => {
    const image = canvas.firstElementChild;
    const centerX = (canvas.scrollLeft + canvas.clientWidth / 2) / canvas.scrollWidth;
    const centerY = (canvas.scrollTop + canvas.clientHeight / 2) / canvas.scrollHeight;
    canvas.classList.toggle("full", full);
    toggle.textContent = full ? "Fit image" : "Actual size";
    if (image) {
      canvas.scrollLeft = full ? centerX * canvas.scrollWidth - canvas.clientWidth / 2 : 0;
      canvas.scrollTop = full ? centerY * canvas.scrollHeight - canvas.clientHeight / 2 : 0;
    }
  };
  for (const source of document.querySelectorAll("[data-zoom]")) {
    source.setAttribute("aria-haspopup", "dialog");
    source.addEventListener("click", event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || viewer.open) return;
      event.preventDefault();
      const image = source.querySelector("img").cloneNode(false);
      image.loading = "eager";
      caption.textContent = image.alt;
      canvas.replaceChildren(image);
      viewer.showModal();
      setScale(false);
    });
  }
  const flip = () => setScale(!canvas.classList.contains("full"));
  toggle.addEventListener("click", flip);
  canvas.addEventListener("click", event => {
    if (event.target === canvas.firstElementChild) flip();
  });
  document.getElementById("dismiss").addEventListener("click", () => viewer.close());
  viewer.addEventListener("close", () => canvas.replaceChildren());
}
