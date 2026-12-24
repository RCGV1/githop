import { modes } from "./rank.js";
let worker, job, latest, preparedFor;
function cancel() {
  if (job) {
    worker.postMessage({ cancel: true });
    job.reject(Error("Cancelled"));
  }
  job = null;
}
let list;
export async function lookup(a, b, serial, progress) {
  latest = serial;
  cancel();
  if (preparedFor !== a.toLowerCase() && b.toLowerCase() === "torvalds") {
    list ??= fetch("/legends")
      .then((r) => r.json())
      .catch(() => {
        list = null;
        return { legends: [] };
      });
    const { legends } = await list;
    if (legends.some(([id]) => id.toLowerCase() === a.toLowerCase())) {
      const response = await fetch(
        "/featured/" + a.toLowerCase() + ".json?linus=6",
      );
      if (response.ok) {
        const result = await response.json();
        // An empty packaged route says nothing about newer verified edges.
        if (result.paths?.torvalds) return result;
      }
    }
  }
  if (serial !== latest) throw Error("Cancelled");
  if (!worker) {
    worker = new Worker("/engine.js", { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.serial !== job?.serial) return;
      if (data.progress) return job.progress(data.progress);
      if (data.error) job.reject(Error(data.error));
      else {
        preparedFor = data.result.distances ? data.result.a.toLowerCase() : undefined;
        job.resolve(data.result);
      }
      job = null;
    };
    worker.onerror = () => {
      job?.reject(
        Error("Couldn’t start the search. Refresh this page to try again."),
      );
      job = null;
      worker.terminate();
      worker = null;
      preparedFor = undefined;
    };
  }
  return new Promise((resolve, reject) => {
    job = { resolve, reject, progress, serial };
    worker.postMessage({ a, b, enabled: modes, serial });
  });
}
