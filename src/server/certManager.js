const forge = require('node-forge');
const fs = require('fs');
const path = require('path');

const CERTS_DIR = path.resolve(process.cwd(), 'certs');
const CA_CERT_PATH = path.join(CERTS_DIR, 'ca.crt');
const CA_KEY_PATH = path.join(CERTS_DIR, 'ca.key');

// Cache signed certs in memory
const certCache = new Map();
const MAX_CACHE_SIZE = 256;

let caCert = null;
let caKey = null;

/**
 * Initialize CA: load existing or generate new self-signed CA root certificate
 */
function initCA() {
  if (!fs.existsSync(CERTS_DIR)) {
    fs.mkdirSync(CERTS_DIR, { recursive: true });
  }

  if (fs.existsSync(CA_CERT_PATH) && fs.existsSync(CA_KEY_PATH)) {
    const certPem = fs.readFileSync(CA_CERT_PATH, 'utf-8');
    const keyPem = fs.readFileSync(CA_KEY_PATH, 'utf-8');
    caCert = forge.pki.certificateFromPem(certPem);
    caKey = forge.pki.privateKeyFromPem(keyPem);
    console.log('CA certificate loaded from certs/');
  } else {
    generateCA();
    console.log('CA certificate generated and saved to certs/');
  }
}

function generateCA() {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();

  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 10);

  const attrs = [
    { name: 'commonName', value: 'DevTools Remote Debugger CA' },
    { name: 'organizationName', value: 'DevTools Remote Debugger' },
    { name: 'countryName', value: 'CN' },
  ];

  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true },
    {
      name: 'keyUsage',
      keyCertSign: true,
      digitalSignature: true,
      cRLSign: true,
    },
    {
      name: 'subjectKeyIdentifier',
    },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  caCert = cert;
  caKey = keys.privateKey;

  fs.writeFileSync(CA_CERT_PATH, forge.pki.certificateToPem(cert));
  fs.writeFileSync(CA_KEY_PATH, forge.pki.privateKeyToPem(keys.privateKey));
}

/**
 * Get or create a TLS certificate for the given hostname, signed by our CA
 */
function getCertForHost(hostname) {
  if (certCache.has(hostname)) {
    return certCache.get(hostname);
  }

  // Evict oldest entries if cache is full
  if (certCache.size >= MAX_CACHE_SIZE) {
    const firstKey = certCache.keys().next().value;
    certCache.delete(firstKey);
  }

  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();

  cert.publicKey = keys.publicKey;
  cert.serialNumber = Date.now().toString(16);
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);

  cert.setSubject([{ name: 'commonName', value: hostname }]);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    {
      name: 'subjectAltName',
      altNames: [{ type: 2, value: hostname }], // DNS type
    },
  ]);

  cert.sign(caKey, forge.md.sha256.create());

  const result = {
    key: forge.pki.privateKeyToPem(keys.privateKey),
    cert: forge.pki.certificateToPem(cert),
  };

  certCache.set(hostname, result);
  return result;
}

/**
 * Get the CA certificate PEM for download
 */
function getCACertPem() {
  if (!caCert) return null;
  return forge.pki.certificateToPem(caCert);
}

/**
 * Get the CA cert file path
 */
function getCACertPath() {
  return CA_CERT_PATH;
}

module.exports = {
  initCA,
  getCertForHost,
  getCACertPem,
  getCACertPath,
};
