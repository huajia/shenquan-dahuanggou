// CTREP1 is read by the existing package-external report decoder.
function base64url(bytes) {
  // Multiples of three keep intermediate blocks free of base64 padding.
  const blocks = [];
  for (let i = 0; i < bytes.length; i += 12288) {
    blocks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 12288))));
  }
  return blocks
    .join("")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export async function sealReportEnvelope(report, { keyId, jwk } = {}) {
  if (
    typeof keyId !== "string" ||
    !/^[A-Za-z0-9_-]{1,48}$/.test(keyId) ||
    jwk?.kty !== "RSA" ||
    ["d", "p", "q", "dp", "dq", "qi", "oth"].some((field) => field in jwk)
  ) {
    throw Error("Expected a public RSA report key and keyId");
  }
  if (!globalThis.crypto?.subtle || typeof CompressionStream !== "function") {
    throw Error("当前客户端还不能导出报告，请更新客户端后重试。");
  }
  const publicKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["wrapKey"],
  );
  if (publicKey.algorithm.modulusLength < 2048)
    throw Error("Expected a public RSA report key of at least 2048 bits");
  const prefix = "CTREP1." + keyId;
  const compressed = new Blob([JSON.stringify(report)])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  const zip = await new Response(compressed).arrayBuffer();
  const aes = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(prefix) },
    aes,
    zip,
  );
  const wrapped = await crypto.subtle.wrapKey("raw", aes, publicKey, {
    name: "RSA-OAEP",
  });
  return [
    prefix,
    base64url(new Uint8Array(wrapped)),
    base64url(iv),
    base64url(new Uint8Array(cipher)),
  ].join(".");
}
