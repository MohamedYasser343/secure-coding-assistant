const out = document.getElementById("out")!;
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
worker.onmessage = (event) => {
  out.textContent = JSON.stringify(event.data);
};
worker.onerror = (event) => {
  out.textContent = `error: ${event.message}`;
};
