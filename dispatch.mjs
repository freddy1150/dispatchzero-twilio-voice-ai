// DispatchZero triage & ticket store (zero external DB dependencies).

export class DispatchStore {
  constructor() {
    this.tickets = [];
    this.nextId = 1001;
  }

  estimateEta(issueType) {
    const map = {
      battery: 18,
      tire: 22,
      lockout: 20,
      fuel: 25,
      tow: 32,
    };
    return map[issueType] ?? 25;
  }

  detectIssue(text) {
    const low = text.toLowerCase();
    if (low.includes("tire") || low.includes("flat")) return "tire";
    if (low.includes("battery") || low.includes("jump") || low.includes("dead")) return "battery";
    if (low.includes("lock") || low.includes("key")) return "lockout";
    if (low.includes("gas") || low.includes("fuel") || low.includes("empty")) return "fuel";
    if (low.includes("tow") || low.includes("accident") || low.includes("won't start")) return "tow";
    return null;
  }

  createTicket({ callSid, callerPhone, issueType, location, vehicle }) {
    const id = `DZ-${this.nextId++}`;
    const etaMinutes = this.estimateEta(issueType);
    const ticket = {
      id,
      callSid,
      callerPhone: callerPhone || "unknown",
      issueType,
      location,
      vehicle: vehicle || "Not specified",
      etaMinutes,
      status: "dispatched",
      createdAt: new Date().toISOString(),
    };
    this.tickets.unshift(ticket);
    return ticket;
  }
}
