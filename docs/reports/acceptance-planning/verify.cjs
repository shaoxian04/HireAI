// Offline verification for the synthetic receipt samples in this report.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createPublicKey, verify } = require("node:crypto");

const dir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "../ui-screenshots/acceptance-planning");
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
const { keys } = read("public-keys.json");

// RFC 8785 uses UTF-16 key ordering, including for keys that look like array indices.
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  return "{" + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
}

const samples = fs.readdirSync(dir).filter(f => f.endsWith("-receipt.json"));
assert(samples.length > 0, "No receipt samples found");
for (const name of samples) {
  const { receipt, signature } = read(name);
  const key = keys.find(k => k.kid === signature.keyId);
  assert.equal(receipt.keyId, key.kid);
  const publicKey = createPublicKey({ format: "jwk", key });
  const valid = body => verify(null, Buffer.from(canonical(body)), publicKey, Buffer.from(signature.value, "base64url"));
  assert(valid(receipt));
  const altered = structuredClone(receipt);
  altered.contract.policy.reviewSeconds++;
  assert(!valid(altered));
  console.log(name, receipt.task.id, receipt.settlement.outcome, "verified, altered policy rejected");
}
