for (const button of document.querySelectorAll("[data-copy-bibtex]")) {
  const citation = document.getElementById(button.dataset.copyBibtex);
  const status = document.getElementById(`${button.dataset.copyBibtex}-status`);
  if (!citation || !status) continue;

  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(citation.textContent.trim());
      status.textContent = "BibTeX copied.";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(citation);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      let copied = false;
      try {
        copied = document.execCommand("copy");
      } catch {
        // Keep the citation selected when the browser also blocks legacy copy.
      }
      if (copied) selection.removeAllRanges();
      status.textContent = copied ? "BibTeX copied." : "BibTeX selected. Use your device’s Copy command.";
    }
  });
  button.hidden = false;
}
