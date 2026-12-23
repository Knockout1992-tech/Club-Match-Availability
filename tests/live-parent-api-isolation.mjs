import assert from "node:assert/strict";

const baseUrl = "https://muxxlewtqhpckhoqeinn.supabase.co/functions/v1/parent_home";
const apiKey = process.env.SUPABASE_ANON_KEY;
const parents = [
  { label: "Parent A", name: process.env.PARENT_A_NAME?.trim(), pin: process.env.PARENT_A_PIN?.trim(), expectedParentId: 22, ownChildId: 8, foreignChildId: 9 },
  { label: "Parent B", name: process.env.PARENT_B_NAME?.trim(), pin: process.env.PARENT_B_PIN?.trim(), expectedParentId: 23, ownChildId: 9, foreignChildId: 8 },
];

assert.ok(apiKey, "Missing SUPABASE_ANON_KEY");
for (const parent of parents) {
  assert.ok(parent.name && parent.pin, `Missing credentials for ${parent.label}`);
  assert.match(parent.pin, /^[0-9]{6}$/, `${parent.label} PIN must be six digits`);
}

async function readParentHome(parent) {
  const response = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      apikey: apiKey,
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ parent_name: parent.name, parent_pin: parent.pin, allow_create: false }),
  });
  const body = await response.json().catch(() => ({}));
  assert.equal(response.status, 200, `${parent.label} Parent Home returned HTTP ${response.status}; authentication or endpoint failed`);
  assert.ok(body && Array.isArray(body.saved_children), `${parent.label} response did not contain saved_children`);
  return body;
}

for (const parent of parents) {
  const body = await readParentHome(parent);
  assert.equal(Number(body.parent_access_id), parent.expectedParentId, `${parent.label} authenticated the wrong account ID`);
  const children = body.saved_children;
  const ids = children.map(child => Number(child.id));
  console.log(`DIAGNOSTIC: ${parent.label}; authenticated account ID=${Number(body.parent_access_id)}; saved child IDs=${JSON.stringify(ids)}`);
  assert.ok(ids.includes(parent.ownChildId), `${parent.label} cannot see its own synthetic test child; API returned IDs: ${JSON.stringify(ids)}`);
  assert.ok(!ids.includes(parent.foreignChildId), `${parent.label} API response exposed the other parent's synthetic child`);
  console.log(`PASS: ${parent.label} authenticated; own child returned; other parent's child absent (returned ${ids.length} saved child record(s)).`);
}

console.log("PASS: live Parent Home API isolation verified in both directions.");
