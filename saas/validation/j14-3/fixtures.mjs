import { createServer } from "node:http";
import { createHmac, randomUUID } from "node:crypto";

const calendar = "https://api.calendly.com";
export function fixtures({ accounts, secret, host, eventType, start, rest, registration, serviceProbe }) {
  const sessions = new Map();
  const meeting = calendar + "/scheduled_events/one";
  const type = calendar + "/event_types/" + eventType;
  const owner = calendar + "/users/" + host;
  const event = {
    uri: meeting,
    event_type: type,
    event_memberships: [{ user: owner }],
    start_time: start,
    end_time: new Date(Date.parse(start) + 1800000).toISOString(),
    updated_at: start,
    status: "active",
  };
  let guest;
  const stats = { creates: 0, failedObservations: 0 };
  function issue(user) {
    const encode = (data) =>
      Buffer.from(JSON.stringify(data)).toString("base64url");
    const payload = {
      sub: user.id,
      role: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 1800,
      jti: randomUUID(),
    };
    const data = encode({ alg: "HS256", typ: "JWT" }) + "." + encode(payload);
    const token =
      data +
      "." +
      createHmac("sha256", secret).update(data).digest("base64url");
    sessions.set("Bearer " + token, user);
    return {
      user,
      access_token: token,
      refresh_token: randomUUID(),
      token_type: "bearer",
      expires_in: 1800,
    };
  }
  async function handle(req, res) {
    const reply = (status, value) =>
      res
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(value));
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = body ? JSON.parse(body) : {};
    const path = req.url.split("?")[0];
    if (serviceProbe && path.startsWith("/service/")) return serviceProbe(req,reply);
    if (path.startsWith("/calendar/")) {
      const uri = calendar + path.slice("/calendar".length);
      if (uri === type)
        return reply(200, {
          resource: {
            uri: type,
            active: true,
            kind: "solo",
            duration: 30,
            profile: { owner },
            is_paid: false,
            custom_questions: [],
            locations: [],
          },
        });
      if (path === "/calendar/event_type_available_times")
        return reply(200, {
          collection: [
            { status: "available", invitees_remaining: 1, start_time: start },
          ],
        });
      if (path === "/calendar/invitees" && req.method === "POST") {
        stats.creates++;
        if (guest || input.start_time !== start || input.event_type !== type)
          return reply(409, {});
        guest = {
          uri: meeting + "/invitees/one",
          event: meeting,
          email: input.invitee.email,
          status: "active",
          updated_at: start,
          tracking: input.tracking,
          new_invitee: null,
          reschedule_url: null,
        };
        return reply(201, { resource: guest });
      }
      if (uri === meeting) return reply(200, { resource: event });
      if (uri === guest?.uri) return reply(200, { resource: guest });
      if (uri === calendar + "/scheduled_events")
        return reply(200, { collection: [event] });
      if (uri === meeting + "/invitees")
        return reply(200, { collection: [guest] });
      return reply(404, {});
    }
    if (registration && ["/auth/v1/signup", "/auth/v1/verify"].includes(path))
      return registration({ path, input, issue, reply });
    if (path === "/auth/v1/token") {
      const account = accounts.find((u) => u.email === input.email);
      return account && input.password === "test-only"
        ? reply(200, issue(account))
        : reply(400, { error_code: "invalid_credentials" });
    }
    const auth = req.headers.authorization;
    const user = sessions.get(auth);
    if (!user) return reply(401, {});
    if (path === "/auth/v1/user") return reply(200, user);
    if (path === "/auth/v1/logout") {
      sessions.delete(auth);
      return reply(204, null);
    }
    if (!path.startsWith("/rest/v1/")) return reply(404, {});
    // Lose exactly the first persistence attempt after the calendar accepted the booking.
    if (
      path === "/rest/v1/rpc/booking_command" &&
      guest &&
      !stats.failedObservations &&
      JSON.parse(input.message).command === "observe"
    ) {
      stats.failedObservations++;
      res.setHeader("Retry-After", "17");
      return reply(429, { code: "RATE_LIMITED" });
    }
    const headers = new Headers(req.headers);
    for (const name of [
      "host",
      "connection",
      "content-length",
      "transfer-encoding",
    ])
      headers.delete(name);
    const response = await fetch(rest + req.url.slice("/rest/v1".length), {
      method: req.method,
      headers,
      body: body || undefined,
      redirect: "error",
    });
    for (const name of ["content-type", "content-range", "retry-after"])
      if (response.headers.has(name))
        res.setHeader(name, response.headers.get(name));
    res.writeHead(response.status).end(await response.text());
  }
  const server = createServer((req, res) =>
    handle(req, res).catch(() => res.writeHead(502).end()),
  );
  return { server, stats, sessions };
}
