import devcert from "devcert";
import fs from "fs";
import path from "path";

const certDir = path.join(import.meta.dirname, "..", "certs");
const certFile = path.join(certDir, "cert.pem");
const keyFile = path.join(certDir, "key.pem");

async function generate() {
  try {
    const cert = await devcert.certificateFor("localhost");
    fs.writeFileSync(certFile, cert.cert);
    fs.writeFileSync(keyFile, cert.key);
    console.log("Certificates generated in certs/");
  } catch (e) {
    console.error("Failed:", e.message);
  }
}

generate();
