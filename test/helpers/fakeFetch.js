/**
 * fetch stand-in that records every request and answers per HTTP method.
 */
export const createFakeFetch = ({ GET = { data: [] }, POST = { ok: true }, status = 200 } = {}) => {
  const responses = {
    GET: { json: GET, status },
    POST: { json: POST, status },
  }

  const fetch = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase()
    let body = init.body

    if (typeof body === 'string') {
      try {
        body = JSON.parse(body)
      } catch {
        // keep raw body
      }
    }

    fetch.requests.push({ url: String(url), method, headers: { ...(init.headers || {}) }, body })

    const response = responses[method] || { json: {}, status: 200 }
    const json = structuredClone(response.json)

    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      json: async () => json,
      text: async () => JSON.stringify(json),
    }
  }

  fetch.requests = []

  fetch.respond = (method, json, responseStatus = 200) => {
    responses[method.toUpperCase()] = { json, status: responseStatus }
  }

  return fetch
}
