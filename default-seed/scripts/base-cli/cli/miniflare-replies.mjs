import { syncBuiltinESMExports } from 'node:module';
import threads from 'node:worker_threads';

// Miniflare answers a synchronous binding call (`db.prepare(...)`) from a worker
// thread: the thread posts its reply, sets a flag, then notifies. A caller that
// sees the flag first goes on to its next call, and the earlier notify can wake
// that one before its own reply exists. Miniflare then reads an empty port and
// stops with ERR_ASSERTION. Every call gets exactly one reply, so a reader that
// was woken early waits for it. Nothing is sent again. Base's own workspace
// patches Miniflare for this; a seed on its own has Miniflare as published.
//
// Call this in a process of rer's own, before it opens getPlatformProxy: only
// Miniflare's synchronous calls read a port this way there.
const installed = Symbol.for('rer.miniflare.replies');
export function awaitMiniflareReplies() {
 const receive = threads.receiveMessageOnPort;
 if (receive[installed]) return;
 const pause = new Int32Array(new SharedArrayBuffer(4));
 threads.receiveMessageOnPort = port => {
  for (;;) {
   const reply = receive(port);
   if (reply !== undefined) return reply;
   Atomics.wait(pause, 0, 0, 1);
  }
 };
 threads.receiveMessageOnPort[installed] = true;
 syncBuiltinESMExports();
}
