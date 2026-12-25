const maximumDiscardBytes = 64 * 1024
const maximumDiscardMs = 2000

function limitedResponse(response, message, status) {
  const headers = new Headers(response.headers)
  // Keep privacy/security policy, but never issue credentials or a redirect
  // when the upload itself was refused.
  for (const name of ['set-cookie', 'location', 'content-length', 'content-encoding']) headers.delete(name)
  headers.set('content-type', 'text/plain; charset=utf-8')
  void response.body?.cancel().catch(() => {})
  return new Response(message, { status, headers })
}

/** Reads what is left of a body nobody read, within the limits: `done`, `large` or `slow`. */
async function discard(request, maximumBytes) {
  if (!request.body || request.bodyUsed || request.body.locked) return 'done'
  const reader = request.body.getReader()
  let bytes = 0
  let timer
  const deadline = new Promise(resolve => {
    timer = setTimeout(() => resolve('timeout'), maximumDiscardMs)
  })
  try {
    for (;;) {
      const result = await Promise.race([reader.read(), deadline])
      if (result === 'timeout') {
        void reader.cancel('Rejected upload exceeded time limit').catch(() => {})
        return 'slow'
      }
      if (result.done) return 'done'
      bytes += result.value.byteLength
      if (bytes > maximumBytes) {
        void reader.cancel('Rejected upload exceeded size limit').catch(() => {})
        return 'large'
      }
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Finish a rejected upload before returning its response. This preserves the
 * intended status through workerd's upload proxy without buffering input.
 * Oversized or stalled uploads receive explicit 413/408 responses instead.
 */
export async function rejectedResponse(request, response) {
  const upload = await discard(request, maximumDiscardBytes)
  return upload === 'large' ? limitedResponse(response, 'Request body too large', 413)
    : upload === 'slow' ? limitedResponse(response, 'Request body timeout', 408) : response
}

/** The same finish for an answer that stands whatever the upload was, so it takes the largest body an app usually lets in.
 * A client that left is no error here. */
export async function finishUpload(request) {
  await discard(request, 8 * 1024 * 1024).catch(() => {})
}
