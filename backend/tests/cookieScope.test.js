'use strict';

const createApp = require('../src/app');

function routePath(prefix, path) {
  const suffix = path === '/' ? '' : path;
  return `${prefix}${suffix}` || '/';
}

function authenticatedRoutes(router, prefix) {
  let inheritedAuth = false;
  const paths = [];

  for (const layer of router.stack) {
    if (layer.route) {
      const hasRouteAuth = layer.route.stack.some(
        (routeLayer) => routeLayer.handle.isAuthMiddleware,
      );
      if (inheritedAuth || hasRouteAuth) {
        const routePaths = Array.isArray(layer.route.path)
          ? layer.route.path
          : [layer.route.path];
        paths.push(...routePaths.map((path) => routePath(prefix, path)));
      }
    } else if (layer.handle?.isAuthMiddleware) {
      inheritedAuth = true;
    }
  }

  return paths;
}

describe('session cookie route scope', () => {
  it('covers every registered authenticated route', () => {
    const mountedRoutes = createApp.routeMounts;
    expect(mountedRoutes).toBeDefined();

    const registeredAuthenticatedRoutes = mountedRoutes
      .flatMap(({ path, router }) => authenticatedRoutes(router, path));

    expect(registeredAuthenticatedRoutes).toContain('/api/clients');
    expect(registeredAuthenticatedRoutes).toContain('/api/reports/clients/:id');

    const outsideCookieScope = registeredAuthenticatedRoutes
      .filter((path) => !path.startsWith(createApp.SESSION_COOKIE_PATH));

    expect(outsideCookieScope).toEqual([]);
  });
});
