import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createServer } from "../server.mjs";

const { server } = createServer();
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  // 1. Verify TwiML returns valid ConversationRelay XML
  const twimlRes = await fetch(`${base}/twiml`, { method: "POST" });
  assert.equal(twimlRes.status, 200);
  const twiml = await twimlRes.text();
  assert.ok(twiml.includes("<ConversationRelay") && twiml.includes('interruptible="true"'));

  // 2. Simulate full live ConversationRelay WebSocket call with barge-in + ticket dispatch + DTMF escalation
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });

  const received = [];
  ws.on("message", (data) => received.push(JSON.parse(data.toString("utf8"))));

  ws.send(JSON.stringify({ type: "setup", callSid: "CA_TEST_001", from: "+14155550199" }));
  ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Hi I have a flat tire near Market Street and 5th." }));

  await new Promise((r) => setTimeout(r, 150));
  const fullReply = received.filter((m) => m.type === "text").map((m) => m.token).join("");
  assert.ok(fullReply.includes("DZ-1001") && fullReply.includes("Market Street"), `Unexpected reply: ${fullReply}`);

  // 3. Test barge-in interrupt + vehicle update
  ws.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "Got it" }));
  ws.send(JSON.stringify({ type: "prompt", voicePrompt: "It is a 2022 Honda Civic." }));
  await new Promise((r) => setTimeout(r, 150));

  // 4. Verify live ticket persisted via /tickets endpoint
  const ticketsRes = await fetch(`${base}/tickets`);
  const { tickets } = await ticketsRes.json();
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].id, "DZ-1001");
  assert.equal(tickets[0].issueType, "tire");
  assert.equal(tickets[0].vehicle, "2022 Honda Civic");

  // 5. Test DTMF 0 human handoff
  ws.send(JSON.stringify({ type: "dtmf", digit: "0" }));
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(received.some((m) => m.type === "end"), "Expected handoff end event on DTMF 0");

  ws.close();
  console.log("ALL TWILIO CONVERSATIONRELAY SIMULATION TESTS PASSED");
} finally {
  server.close();
}
