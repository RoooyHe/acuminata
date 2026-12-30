function nodeHttpRequest(urlStr, options, timeout) {
  const url = new URL(urlStr);
  const http = url.protocol === "https:" ? require("https") : require("http");
  const body = options.body || "";
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
        method: options.method || "POST",
        signal: options.signal,
        headers: Object.assign(
          {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          },
          options.headers || {},
        ),
        timeout: timeout || 60000,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (res.statusCode >= 400) {
            reject(
              new Error("HTTP " + res.statusCode + " → " + urlStr + " : " + data.slice(0, 200)),
            );
            return;
          }
          resolve({ status: res.statusCode, data });
        });
      },
    );
    req.on("error", (e) => reject(new Error(e.message + " → " + urlStr)));
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timeout → " + urlStr));
    });
    req.write(body);
    req.end();
  });
}

module.exports = { nodeHttpRequest };
