'use strict';

/**
 * A minimal router: ":name" segments become path params.
 *
 * match() distinguishes "no such path" (404) from "path exists but not for this
 * method" (405), which is what well-behaved HTTP APIs return.
 */
class Router {
  constructor() {
    this.routes = [];
  }

  add(method, pattern, handler) {
    const keys = [];
    const source = pattern.replace(/:([A-Za-z]+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
    this.routes.push({ method, regex: new RegExp(`^${source}$`), keys, handler });
  }

  match(method, pathname) {
    let pathExists = false;
    for (const route of this.routes) {
      const found = route.regex.exec(pathname);
      if (!found) continue;
      pathExists = true;
      if (route.method !== method) continue;

      const params = {};
      route.keys.forEach((key, i) => {
        params[key] = decodeURIComponent(found[i + 1]); // may throw URIError -> mapped to 400
      });
      return { handler: route.handler, params, methodNotAllowed: false };
    }
    return { handler: null, params: {}, methodNotAllowed: pathExists };
  }
}

module.exports = { Router };
