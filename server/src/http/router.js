// @ts-check
/**
 * Minimal router: patterns like "/api/:entity/:id". First registered match wins, so register
 * specific routes before generic ones. Tracks path-only matches to answer 405.
 */
export class Router {
  constructor() {
    /** @type {{method: string, segs: string[], handler: Function}[]} */
    this.routes = [];
  }

  /**
   * @param {string} method
   * @param {string} pattern
   * @param {(c: any) => any} handler
   */
  add(method, pattern, handler) {
    this.routes.push({ method, segs: split(pattern), handler });
    return this;
  }

  /**
   * @param {string} method
   * @param {string} path
   * @returns {{handler: Function, params: Record<string,string>} | {methodNotAllowed: true} | null}
   */
  match(method, path) {
    const parts = split(path);
    let pathMatched = false;
    for (const r of this.routes) {
      const params = matchSegs(r.segs, parts);
      if (!params) continue;
      if (r.method === method) return { handler: r.handler, params };
      pathMatched = true;
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  }
}

/** @param {string} p */
function split(p) {
  return p.split("/").filter((s) => s !== "");
}

/**
 * @param {string[]} pat
 * @param {string[]} parts
 */
function matchSegs(pat, parts) {
  if (pat.length !== parts.length) return null;
  /** @type {Record<string,string>} */
  const params = {};
  for (let i = 0; i < pat.length; i++) {
    if (pat[i].startsWith(":")) {
      try {
        params[pat[i].slice(1)] = decodeURIComponent(parts[i]);
      } catch {
        return null;
      }
    } else if (pat[i] !== parts[i]) return null;
  }
  return params;
}
