// DispatchZero — Real-Time Voice AI Roadside Dispatch Hotline
// Built on Twilio ConversationRelay (WebSocket streaming + barge-in interruption + DTMF escalation).

import http from "node:http";
import { WebSocketServer } from "ws";
import { DispatchStore } from "./dispatch.mjs";

const PORT = Number(process.env.PORT || 3001);
const LLM_BASE_URL = (process.env.LLM_BASE_URL || "").trim();
const LLM_API_KEY = (process.env.LLM_API_KEY || "").trim();
const LLM_MODEL = (process.env.LLM_MODEL || "gemini-2.5-flash").trim();

export function createServer(store = new DispatchStore()) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "dispatchzero", tickets: store.tickets.length }));
      return;
    }

    if (url.pathname === "/tickets") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ tickets: store.tickets }, null, 2));
      return;
    }

    if (url.pathname === "/twiml") {
      const host = process.env.PUBLIC_HOST || req.headers.host || `localhost:${PORT}`;
      const wsProto = host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "ws" : "wss";
      const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="${wsProto}://${host}/ws"
      welcomeGreeting="DispatchZero roadside assistance. Tell me what happened and where you are, or press zero for a human dispatcher."
      interruptible="true"
      dtmfDetection="true"
    />
  </Connect>
</Response>`;
      res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
      res.end(twiml);
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not Found");
  });

  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws) => {
    const session = {
      callSid: "",
      from: "",
      issueType: null,
      location: null,
      vehicle: null,
      ticket: null,
      history: [],
      abortController: null,
    };

    const sendText = (token, last = true) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ type: "text", token, last }));
      }
    };

    const cancelInFlight = () => {
      if (session.abortController) {
        session.abortController.abort();
        session.abortController = null;
      }
    };

    ws.on("message", async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }

      if (msg.type === "setup") {
        session.callSid = msg.callSid || `SIM-${Date.now()}`;
        session.from = msg.from || "unknown";
        return;
      }

      if (msg.type === "interrupt") {
        // Barge-in: caller started speaking mid-response -> immediately cancel in-flight generation.
        cancelInFlight();
        return;
      }

      if (msg.type === "dtmf") {
        cancelInFlight();
        if (msg.digit === "0") {
          sendText("Connecting you to a live human dispatcher right away. Please stay on the line.", true);
          ws.send(JSON.stringify({ type: "end", handoffData: JSON.stringify({ reason: "dtmf_0", ticket: session.ticket }) }));
        }
        return;
      }

      if (msg.type === "prompt") {
        cancelInFlight();
        const utterance = String(msg.voicePrompt || "").trim();
        if (!utterance) return;
        session.history.push({ role: "user", content: utterance });

        // Extract dispatch slots deterministically so tool calls stay grounded even under noisy speech.
        const detected = store.detectIssue(utterance);
        if (detected) session.issueType = detected;
        const locM = utterance.match(/(?:at|near|on)\s+([A-Za-z0-9\s,&'-]{4,50})/i);
        if (locM) session.location = locM[1].trim().replace(/[.,!?]+$/, "");
        const vehM = utterance.match(/\b(20\d\d\s+[A-Z][a-z]+\s+[A-Za-z0-9]+|Honda|Toyota|Ford|Tesla|BMW|Civic|Camry|Model\s?[3YSX])\b/i);
        if (vehM) session.vehicle = vehM[0];

        let reply;
        if (session.issueType && session.location && !session.ticket) {
          session.ticket = store.createTicket({
            callSid: session.callSid,
            callerPhone: session.from,
            issueType: session.issueType,
            location: session.location,
            vehicle: session.vehicle,
          });
          reply = `Got it. I have dispatched a ${session.ticket.issueType} unit to ${session.ticket.location}. Your ticket is ${session.ticket.id}, and the estimated arrival is ${session.ticket.etaMinutes} minutes. Stay in a safe spot; say anything if you need to update your vehicle details.`;
        } else if (session.ticket && session.vehicle && session.ticket.vehicle === "Not specified") {
          session.ticket.vehicle = session.vehicle;
          reply = `Updated ticket ${session.ticket.id} with your ${session.vehicle}. Your driver is still ${session.ticket.etaMinutes} minutes away.`;
        } else if (LLM_API_KEY && LLM_BASE_URL) {
          reply = await callExternalLlm(session);
        } else if (!session.issueType) {
          reply = "I can send help right away. Are you dealing with a flat tire, dead battery, lockout, out of fuel, or do you need a tow?";
        } else {
          reply = `Understood, a ${session.issueType} issue. What street, highway exit, or landmark are you near right now?`;
        }

        session.history.push({ role: "assistant", content: reply });
        // Stream in two natural voice chunks to demonstrate low-latency ConversationRelay token output.
        const mid = Math.max(1, Math.floor(reply.length / 2));
        sendText(reply.slice(0, mid), false);
        sendText(reply.slice(mid), true);
      }
    });

    ws.on("close", cancelInFlight);
  });

  return { server, wss, store };
}

async function callExternalLlm(session) {
  const ac = new AbortController();
  session.abortController = ac;
  try {
    const res = await fetch(`${LLM_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      signal: ac.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${LLM_API_KEY}` },
      body: JSON.stringify({
        model: LLM_MODEL,
        max_tokens: 120,
        messages: [
          { role: "system", content: "You are DispatchZero, a calm, concise roadside voice dispatcher. Keep replies under 2 short sentences for natural phone speech." },
          ...session.history.slice(-6),
        ],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return data.choices?.[0]?.message?.content?.trim() || "Could you repeat your location so I can dispatch a truck?";
  } catch {
    return "Could you share your nearest intersection or highway exit so I can dispatch a unit?";
  } finally {
    session.abortController = null;
  }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("server.mjs")) {
  const { server } = createServer();
  server.listen(PORT, () => {
    console.log(`DispatchZero ConversationRelay server listening on http://localhost:${PORT}`);
    console.log(`TwiML webhook: http://localhost:${PORT}/twiml | Tickets: http://localhost:${PORT}/tickets`);
  });
}
