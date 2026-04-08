const path = require('path');
const Koa = require('koa');
const KoaRouter = require('@koa/router');
const cors = require('@koa/cors');
const koaCompress = require('koa-compress');
const send = require('koa-send');
const notFound = require('./middleware/404');
const SocketServer = require('./socketServer');
const imageToBase64 = require('image-to-base64');
const { initCA, getCACertPem } = require('./certManager');
const { createProxyServer, getAccessLogs } = require('./proxyServer');
const injectRules = require('./injectRules');

require('dotenv').config({
  path: path.resolve(process.cwd(), process.env.NODE_ENV === 'development' ? '.env.dev' : '.env'),
});

const prefix = '/remote/debug';

const compress = koaCompress({
  threshold: 2048,
  filter(contentType) {
    return ['application/javascript', 'application/json', 'text/css'].includes(contentType);
  },
  gzip: {
    flush: require('zlib').constants.Z_SYNC_FLUSH,
  },
  deflate: {
    flush: require('zlib').constants.Z_SYNC_FLUSH,
  },
  br: false,
});

async function start({ port, host, proxyPort } = {}) {
  const app = new Koa();
  const wss = new SocketServer();
  const router = getRouter(wss.clients);

  app.use(cors())
    .use(notFound)
    .use(router)
    .use(compress);

  const server = app.listen(port, host);
  wss.initSocketServer(server);

  console.log(`serve start at:  http://localhost:${port}\n\n`);

  // Initialize CA and start proxy server
  initCA();
  const debugHost = process.env.DEBUG_HOST;
  createProxyServer({ port: proxyPort, debugHost });
}

function getRouter(clients) {
  const router = new KoaRouter({ prefix });

  router.get('/index.html', async (ctx) => {
    await send(ctx, getFilePath(ctx.path), {
      root: path.resolve(__dirname, '../../dist/page'),
    });
  });

  router.get('/dist/(.*)', async (ctx) => {
    await send(ctx, getFilePath(ctx.path));
  });

  router.get('/front_end/(.*)', async (ctx) => {
    await send(ctx, getFilePath(ctx.path).substring(10), {
      root: path.resolve(__dirname, '../../devtools-frontend'),
      maxage: 30 * 24 * 60 * 60 * 1000,
    });
  });

  router.get('/json', async (ctx) => {
    const targets = Object.values(clients).map((item) => {
      const { ws, ...data } = item;
      return data;
    })
      .sort((a, b) => b.time - a.time);

    ctx.body = { targets };
  });

  router.get('/image_base64', async (ctx) => {
    const { url } = ctx.query;
    try {
      const base64 = await imageToBase64(url);
      ctx.body = { base64 };
    } catch {
      ctx.body = { base64: '' };
    }
  });

  // Routing for the example page
  router.get('/example/(.*)', async (ctx) => {
    await send(ctx, getFilePath(ctx.path));
  });

  // --- Proxy management API ---

  // Get inject rule domains
  router.get('/proxy/rules', async (ctx) => {
    ctx.body = { domains: injectRules.getDomains() };
  });

  // Add inject rule domain
  router.post('/proxy/rules', async (ctx) => {
    // Parse body manually (no body parser middleware)
    const body = await parseJSONBody(ctx.req);
    const { domain } = body || {};
    if (!domain) {
      ctx.status = 400;
      ctx.body = { error: 'domain is required' };
      return;
    }
    injectRules.addDomain(domain);
    ctx.body = { domains: injectRules.getDomains() };
  });

  // Delete inject rule domain
  router.del('/proxy/rules', async (ctx) => {
    const body = await parseJSONBody(ctx.req);
    const { domain } = body || {};
    if (!domain) {
      ctx.status = 400;
      ctx.body = { error: 'domain is required' };
      return;
    }
    injectRules.removeDomain(domain);
    ctx.body = { domains: injectRules.getDomains() };
  });

  // Download CA certificate
  router.get('/proxy/ca-cert', async (ctx) => {
    const pem = getCACertPem();
    if (!pem) {
      ctx.status = 500;
      ctx.body = { error: 'CA certificate not initialized' };
      return;
    }
    ctx.set('Content-Type', 'application/x-x509-ca-cert');
    ctx.set('Content-Disposition', 'attachment; filename="devtools-remote-debugger-ca.crt"');
    ctx.body = pem;
  });

  // Get proxy status
  router.get('/proxy/status', async (ctx) => {
    ctx.body = {
      proxyPort: process.env.PROXY_PORT || 8888,
      running: true,
    };
  });

  // Get proxy access logs (HTML requests only)
  router.get('/proxy/logs', async (ctx) => {
    ctx.body = { logs: getAccessLogs() };
  });

  return router.routes();
}

function parseJSONBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString()));
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

function getFilePath(path) {
  return path.replace(`${prefix}/`, '');
}

start({
  port: process.env.DEBUG_PORT,
  proxyPort: process.env.PROXY_PORT || 8888,
});
