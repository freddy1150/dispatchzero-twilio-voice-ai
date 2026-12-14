# DispatchZero — Real-Time Voice AI Roadside Dispatch Hotline

Built for the **Twilio Voice AI Hackathon (Track 1: The Voice AI Agent)**.

## Architecture
- **Twilio ConversationRelay** (`/twiml` + `/ws`): Twilio handles low-latency STT, TTS, and natural turn-taking; DispatchZero streams concise voice responses over WebSocket.
- **Instant Barge-In (`interrupt`)**: Cancels in-flight LLM generation immediately via `AbortController`.
- **Live Dispatch Tooling (`/tickets`)**: Extracts incident type (flat tire, battery, lockout, fuel, tow), location, and vehicle from live speech and creates a real-time dispatch ticket (`DZ-1001`) with ETA.
- **DTMF `0` Human Escalation**: Immediately hands off the call with structured `handoffData` JSON.
- **Pluggable LLM**: Configure `LLM_BASE_URL`, `LLM_API_KEY`, and `LLM_MODEL` (Gemini / OpenAI-compatible), or run with the built-in deterministic fallback for zero-latency local testing.

## Quick Start & Verification
```bash
npm install
npm test
npm start
```

## Connect a Live Twilio Phone Number (for the 2-Minute Demo Video)
1. Expose local port 3001 via `ngrok http 3001` (or Cloudflare Tunnel).
2. Set `PUBLIC_HOST=<your-ngrok-domain>` and run `npm start`.
3. In Twilio Console -> Phone Numbers -> Voice Configuration, set **"A call comes in"** webhook to `https://<your-ngrok-domain>/twiml` (`HTTP POST`).
4. Call your Twilio number and open `https://<your-ngrok-domain>/tickets` side-by-side to show live ticket creation in the first 15 seconds of your demo video.
