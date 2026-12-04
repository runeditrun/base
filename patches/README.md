# Dependency patches

`miniflare@5.20260907.0-alpha.patch` — Miniflare's `SynchronousFetcher.fetch` (used by every synchronous
call on a Miniflare D1 or other proxy handle, such as `prepare` and `bind`) wakes from `Atomics.wait` on a
`notify` left over from the previous call when the calling thread was late to wait and the worker thread was
descheduled between its `store` and `notify`. It then reads no reply and fails `assert(message?.id === id)`
("false == true"), which showed up as a rare red `verify:modules` run. The patch keeps waiting until this call's
reply is queued. Drop it when Miniflare ships the same fix.

The same patch accepts explicit local ports for Miniflare's workerd entry, Node loopback control service,
workerd debug service and dev registry proxy. These are set by rer for an assigned local port block.
The pinned Miniflare has no option for its loopback server. The published Wrangler and Cloudflare Vite
plugin use that server even when their public listener has a fixed port and inspection is disabled.
Use the patch distributed with the matching rer package until the project pins a version supporting
all four assignments. The fixed-port integration is for the operator stack with inspection disabled.
