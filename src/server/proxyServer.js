const http = require('http');
const https = require('https');
const tls = require('tls');
const net = require('net');
const url = require('url');
const zlib = require('zlib');
const chalk = require('chalk');
const { getCertForHost } = require('./certManager');
const injectRules = require('./injectRules');

// Access logs for HTML requests (FIFO, max 200)
const accessLogs = [];
const MAX_LOGS = 200;

function addAccessLog(entry) {
  accessLogs.unshift(entry);
  if (accessLogs.length > MAX_LOGS) {
    accessLogs.length = MAX_LOGS;
  }
}

function getAccessLogs() {
  return accessLogs;
}

/**
 * Build the <script> tag to inject into HTML pages
 * In development, cdp.js is served by webpack-dev-server on port 8899
 * In production, cdp.js is in dist/ served by the main server
 */
function getInjectScript(debugHost) {
  if (process.env.NODE_ENV === 'development') {
    const host = debugHost.replace(/:\d+/, ':8899');
    return `<script src="${host}/cdp.js"></script>`;
  }
  return `<script src="${debugHost}/remote/debug/dist/cdp.js"></script>`;
}

/**
 * Inject cdp.js script into HTML content before </head>
 */
function injectHTML(html, debugHost) {
  const script = getInjectScript(debugHost);
  if (html.toLowerCase().includes('</head>')) {
    return html.replace(/<\/head>/i, `${script}\n</head>`);
  }
  // If no </head>, try injecting after <head> or at the beginning
  if (html.toLowerCase().includes('<head>')) {
    return html.replace(/<head>/i, `<head>\n${script}`);
  }
  // Fallback: inject after opening <html> tag
  if (html.toLowerCase().includes('<html')) {
    return html.replace(/<html[^>]*>/i, (match) => `${match}\n<head>${script}</head>`);
  }
  return `${script}\n${html}`;
}

/**
 * Check if the content type indicates HTML
 */
function isHTMLResponse(contentType) {
  if (!contentType) return false;
  return contentType.includes('text/html');
}

/**
 * Decompress response body based on content-encoding header
 */
function decompressBody(buffer, encoding) {
  return new Promise((resolve, reject) => {
    if (!encoding) {
      return resolve(buffer);
    }
    encoding = encoding.trim().toLowerCase();
    if (encoding === 'gzip' || encoding === 'x-gzip') {
      zlib.gunzip(buffer, (err, result) => err ? reject(err) : resolve(result));
    } else if (encoding === 'deflate') {
      zlib.inflate(buffer, (err, result) => err ? reject(err) : resolve(result));
    } else if (encoding === 'br') {
      zlib.brotliDecompress(buffer, (err, result) => err ? reject(err) : resolve(result));
    } else {
      resolve(buffer);
    }
  });
}

/**
 * Collect response body, decompress, inject script, and send back
 */
function collectAndInject(proxyRes, res, debugHost, logPrefix) {
  const chunks = [];
  proxyRes.on('data', (chunk) => chunks.push(chunk));
  proxyRes.on('end', async () => {
    try {
      const rawBuffer = Buffer.concat(chunks);
      const encoding = proxyRes.headers['content-encoding'];
      const decompressed = await decompressBody(rawBuffer, encoding);
      let body = decompressed.toString('utf-8');
      body = injectHTML(body, debugHost);

      const headers = { ...proxyRes.headers };
      headers['content-length'] = Buffer.byteLength(body);
      delete headers['content-encoding'];
      delete headers['transfer-encoding'];

      res.writeHead(proxyRes.statusCode, headers);
      res.end(body);
      console.log(`${chalk.green('[INJECT]')} ${logPrefix}`);
    } catch (err) {
      // Decompress failed, send original response
      console.error(chalk.red(`[INJECT] Decompress error:`), err.message);
      const headers = { ...proxyRes.headers };
      res.writeHead(proxyRes.statusCode, headers);
      res.end(Buffer.concat(chunks));
    }
  });
}

/**
 * Create and start the HTTP proxy server
 */
function createProxyServer({ port, debugHost }) {
  const proxyServer = http.createServer();

  // Handle normal HTTP requests (non-CONNECT)
  proxyServer.on('request', (clientReq, clientRes) => {
    handleHTTPRequest(clientReq, clientRes, debugHost);
  });

  // Handle HTTPS CONNECT tunneling
  proxyServer.on('connect', (req, clientSocket, head) => {
    handleCONNECT(req, clientSocket, head, debugHost);
  });

  proxyServer.on('error', (err) => {
    console.error(chalk.red('Proxy server error:'), err.message);
  });

  proxyServer.listen(port, () => {
    console.log(`Proxy server started at: http://localhost:${port}\n`);
  });

  return proxyServer;
}

/**
 * Handle HTTP (non-CONNECT) proxy requests
 */
function handleHTTPRequest(clientReq, clientRes, debugHost) {
  const parsedUrl = url.parse(clientReq.url);
  const hostname = parsedUrl.hostname;
  const shouldInject = injectRules.hasDomain(hostname);

  const options = {
    hostname: parsedUrl.hostname,
    port: parsedUrl.port || 80,
    path: parsedUrl.path,
    method: clientReq.method,
    headers: { ...clientReq.headers },
  };

  // Remove proxy-specific headers
  delete options.headers['proxy-connection'];

  const proxyReq = http.request(options, (proxyRes) => {
    const contentType = proxyRes.headers['content-type'] || '';

    if (isHTMLResponse(contentType)) {
      addAccessLog({
        url: clientReq.url,
        hostname,
        path: parsedUrl.path,
        protocol: 'HTTP',
        injected: shouldInject,
        time: Date.now(),
      });
    }

    if (shouldInject && isHTMLResponse(contentType)) {
      collectAndInject(proxyRes, clientRes, debugHost, `HTTP ${hostname}${parsedUrl.path}`);
    } else {
      // Passthrough
      clientRes.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(clientRes);
    }
  });

  proxyReq.on('error', (err) => {
    console.error(chalk.red(`[HTTP] Error proxying ${hostname}:`), err.message);
    clientRes.writeHead(502);
    clientRes.end('Bad Gateway');
  });

  clientReq.pipe(proxyReq);
}

/**
 * Handle HTTPS CONNECT requests
 * If the domain is in inject rules, perform MITM to inject script.
 * Otherwise, tunnel directly (transparent proxy).
 */
function handleCONNECT(req, clientSocket, head, debugHost) {
  const [hostname, port] = req.url.split(':');
  const targetPort = parseInt(port, 10) || 443;
  const shouldInject = injectRules.hasDomain(hostname);

  if (!shouldInject) {
    // Record the CONNECT tunnel in access log (not injected)
    addAccessLog({
      url: `https://${hostname}/`,
      hostname,
      path: '/',
      protocol: 'HTTPS',
      injected: false,
      time: Date.now(),
    });

    // Direct tunnel (transparent, no MITM)
    const serverSocket = net.connect(targetPort, hostname, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      serverSocket.write(head);
      serverSocket.pipe(clientSocket);
      clientSocket.pipe(serverSocket);
    });

    serverSocket.on('error', (err) => {
      console.error(chalk.red(`[TUNNEL] Error connecting to ${hostname}:${targetPort}:`), err.message);
      clientSocket.end();
    });

    clientSocket.on('error', () => {
      serverSocket.end();
    });

    return;
  }

  // MITM: generate cert for this hostname and intercept traffic
  try {
    const { key, cert } = getCertForHost(hostname);

    // Tell the client that the connection is established
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');

    // Create a local MITM server on a random port
    const mitmServer = http.createServer((req, res) => {
      const options = {
        hostname,
        port: targetPort,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: req.headers.host || hostname },
        rejectUnauthorized: false,
      };

      const proxyReq = https.request(options, (proxyRes) => {
        const contentType = proxyRes.headers['content-type'] || '';

        if (isHTMLResponse(contentType)) {
          addAccessLog({
            url: `https://${hostname}${req.url}`,
            hostname,
            path: req.url,
            protocol: 'HTTPS',
            injected: true,
            time: Date.now(),
          });
          collectAndInject(proxyRes, res, debugHost, `HTTPS ${hostname}${req.url}`);
        } else {
          res.writeHead(proxyRes.statusCode, proxyRes.headers);
          proxyRes.pipe(res);
        }
      });

      proxyReq.on('error', (err) => {
        console.error(chalk.red(`[HTTPS] Error proxying ${hostname}:`), err.message);
        if (!res.headersSent) {
          res.writeHead(502);
          res.end('Bad Gateway');
        }
      });

      req.pipe(proxyReq);
    });

    // Listen on random port, then pipe the TLS connection through
    mitmServer.listen(0, '127.0.0.1', () => {
      const mitmPort = mitmServer.address().port;

      // Create TLS server socket from the client connection
      const tlsOptions = { isServer: true, key, cert };
      const tlsSocket = new tls.TLSSocket(clientSocket, tlsOptions);

      // Connect the decrypted TLS traffic to our local MITM HTTP server
      const localConn = net.connect(mitmPort, '127.0.0.1', () => {
        tlsSocket.pipe(localConn);
        localConn.pipe(tlsSocket);
      });

      localConn.on('error', () => tlsSocket.destroy());
      tlsSocket.on('error', (err) => {
        if (err.code !== 'ECONNRESET') {
          console.error(chalk.red(`[TLS] Error for ${hostname}:`), err.message);
        }
        localConn.destroy();
      });
      tlsSocket.on('close', () => {
        localConn.destroy();
        mitmServer.close();
      });
    });
  } catch (err) {
    console.error(chalk.red(`[MITM] Error setting up for ${hostname}:`), err.message);
    clientSocket.end();
  }
}

module.exports = {
  createProxyServer,
  getAccessLogs,
};
