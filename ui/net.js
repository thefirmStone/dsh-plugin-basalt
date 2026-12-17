    /**
     * Read one Host route as JSON, tolerating every way it can fail.
     *
     * A route that is not registered answers 404 with an empty body, and
     * `Response.json()` on that throws `Unexpected end of JSON input` — which
     * tells the user nothing. This returns a shaped object instead, with
     * `__transportError` naming the real situation so the page can say it.
     */
    async function readJson(url) {
      let res
      try {
        res = await fetch(url, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        })
      } catch (err) {
        return { __transportError: `network: ${err.message}` }
      }
      return readJsonFrom(res)
    }

    /** Read an already-obtained Response, tolerating an empty or non-JSON body. */
    async function readJsonFrom(res) {
      let text
      try {
        text = await res.text()
      } catch (err) {
        return { __transportError: `cannot read the response: ${err.message}` }
      }

      if (!res.ok) {
        if (res.status === 404 && !text) {
          return {
            __transportError:
              'the plugin\'s Host route is not registered; restart DeepSeek Harness so the ' +
              'Basalt plugin loads its Host half',
          }
        }
        return {
          __transportError: `HTTP ${res.status}${text ? ': ' + text.slice(0, 200) : ''}`,
        }
      }

      if (!text) {
        return { __transportError: 'the Host returned an empty body' }
      }

      try {
        return JSON.parse(text)
      } catch {
        return {
          __transportError: `the Host returned something that is not JSON: ${text.slice(0, 200)}`,
        }
      }
    }
