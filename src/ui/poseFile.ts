// Pose files (.txt: text notation, .json: JSON notation): download, and drop onto a demo.

export const isPoseFile = (file: File): boolean => /\.(txt|json)$/i.test(file.name) || file.type === "text/plain" || file.type === "application/json";

export function downloadText(name: string, text: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Accept a file dropped on the element (without this the browser would open it in place of the page). */
export function acceptFile(el: HTMLElement, onFile: (file: File) => void): void {
  el.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return; // dragging text inside a text box stays as it is
    e.preventDefault();
    el.classList.add("dragover");
  });
  el.addEventListener("dragleave", () => el.classList.remove("dragover"));
  el.addEventListener("drop", (e) => {
    el.classList.remove("dragover");
    const file = e.dataTransfer?.files[0];
    if (!file) return;
    e.preventDefault();
    onFile(file);
  });
}
