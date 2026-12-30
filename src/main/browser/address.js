function normalizeAddress(input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("Enter a URL");
  let address = input.trim();
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(address)) {
    const bareHostWithPort = /^[^/:?#]+:\d+(?:[/?#]|$)/.test(address);
    if (/^[a-z][a-z\d+.-]*:/i.test(address) && !bareHostWithPort) {
      throw new Error("Only HTTP or HTTPS addresses are supported");
    }
    address = `https://${address}`;
  }
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new Error("Invalid URL");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new Error("Only HTTP or HTTPS addresses are supported");
  }
  return url.href;
}
function isWebAddress(url) {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}
module.exports = { normalizeAddress, isWebAddress };
