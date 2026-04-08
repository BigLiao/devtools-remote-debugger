/**
 * Inject rules manager - maintains a set of domains that should have cdp.js injected
 * Supports exact match and wildcard patterns (e.g., *.example.com)
 * Rules are persisted to a JSON file so they survive server restarts.
 */

const fs = require('fs');
const path = require('path');

const RULES_FILE = path.resolve(process.cwd(), 'inject-rules.json');
const domains = new Set();

// Load rules from file on startup
function loadRules() {
  try {
    if (fs.existsSync(RULES_FILE)) {
      const data = JSON.parse(fs.readFileSync(RULES_FILE, 'utf-8'));
      if (Array.isArray(data)) {
        data.forEach((d) => domains.add(d));
      }
    }
  } catch {
    // ignore
  }
}

function saveRules() {
  try {
    fs.writeFileSync(RULES_FILE, JSON.stringify(Array.from(domains), null, 2));
  } catch {
    // ignore
  }
}

// Load on module init
loadRules();

function addDomain(domain) {
  domain = domain.trim().toLowerCase();
  if (domain) {
    domains.add(domain);
    saveRules();
    return true;
  }
  return false;
}

function removeDomain(domain) {
  domain = domain.trim().toLowerCase();
  const result = domains.delete(domain);
  saveRules();
  return result;
}

function getDomains() {
  return Array.from(domains);
}

/**
 * Check if a hostname matches any domain rule
 * Supports:
 *   - exact match: "example.com"
 *   - wildcard match: "*.example.com" matches "www.example.com", "a.b.example.com"
 */
function hasDomain(hostname) {
  hostname = hostname.toLowerCase();

  for (const rule of domains) {
    if (rule === hostname) {
      return true;
    }
    // Wildcard match: *.example.com
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(1); // ".example.com"
      if (hostname.endsWith(suffix) || hostname === rule.slice(2)) {
        return true;
      }
    }
  }

  return false;
}

function clearDomains() {
  domains.clear();
  saveRules();
}

module.exports = {
  addDomain,
  removeDomain,
  getDomains,
  hasDomain,
  clearDomains,
};
