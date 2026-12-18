const views = document.querySelector(".views");
const buttons = views.querySelectorAll("button");

function showPair(selected) {
  for (const button of buttons) {
    const active = button === selected;
    button.setAttribute("aria-pressed", String(active));
    document.getElementById(button.getAttribute("aria-controls")).hidden = !active;
  }
}

for (const button of buttons) {
  button.addEventListener("click", () => showPair(button));
}
showPair(buttons[0]);
views.hidden = false;
