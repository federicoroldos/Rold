// Runs inside a dedicated worker: waits the requested time and answers. A hidden page's own
// timers are stretched to one tick a second (a 250 ms pause takes 1 s), but a worker's are not.
self.onmessage = (e) => setTimeout(() => self.postMessage(e.data.id), e.data.ms);
