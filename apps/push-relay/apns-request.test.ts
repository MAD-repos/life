import { expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { apnsPusher } from "./apns-request";

const APP_TOPIC = "com.example.app";

const TOKEN = "ab".repeat(32);

// The owner's server sent to sandbox while his phone ran an Ad Hoc build with a production token: every card's
// push was refused as BadDeviceToken and the token dropped, so he heard of none of them (8 Dec 2026).
test("a token the configured host calls bad is tried once on the other host", async () => {
  const privateKey = generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ format: "pem", type: "pkcs8" })
    .toString();
  const origins: string[] = [];
  const pusherAnswering = (good: string) =>
    apnsPusher(
      {
        environment: "sandbox",
        keyId: "KEY1234567",
        privateKey,
        teamId: "TEAM123456",
      },
      APP_TOPIC,
      (origin) => {
        origins.push(origin);
        return Promise.resolve(
          origin === good
            ? { body: "", status: 200 }
            : { body: '{"reason":"BadDeviceToken"}', status: 400 }
        );
      }
    );
  const push = {
    kind: "requestForOwner.new",
    pushId: "0123456789abcdef",
  } as const;
  expect(
    (await pusherAnswering("https://api.push.apple.com")(TOKEN, push)).status
  ).toBe(200);
  expect(origins).toEqual([
    "https://api.sandbox.push.apple.com",
    "https://api.push.apple.com",
  ]);
  origins.length = 0;
  expect(
    (await pusherAnswering("https://api.sandbox.push.apple.com")(TOKEN, push))
      .status
  ).toBe(200);
  expect(origins).toEqual(["https://api.sandbox.push.apple.com"]);
  origins.length = 0;
  // A passing outage on the other host is its answer, so the token is kept for the next push.
  const outage = apnsPusher(
    {
      environment: "sandbox",
      keyId: "KEY1234567",
      privateKey,
      teamId: "TEAM123456",
    },
    APP_TOPIC,
    (origin) =>
      Promise.resolve(
        origin === "https://api.push.apple.com"
          ? { body: "", status: 503 }
          : { body: '{"reason":"BadDeviceToken"}', status: 400 }
      )
  );
  expect((await outage(TOKEN, push)).status).toBe(503);
  const refused = await pusherAnswering("nowhere")(TOKEN, push);
  expect(refused).toEqual({
    attempts: 2,
    body: '{"reason":"BadDeviceToken"}',
    host: "production",
    status: 400,
  });
  expect(origins).toHaveLength(2);
});

// 17 Dec 2026: every push to the owner's production token went to sandbox first, a wasted round trip each time.
test("the host that accepted a token is tried first for it next time, and the other host stays its fallback", async () => {
  const privateKey = generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ format: "pem", type: "pkcs8" })
    .toString();
  const origins: string[] = [];
  let good = "https://api.push.apple.com";
  const pusher = apnsPusher(
    {
      environment: "sandbox",
      keyId: "KEY1234567",
      privateKey,
      teamId: "TEAM123456",
    },
    APP_TOPIC,
    (origin) => {
      origins.push(origin);
      return Promise.resolve(
        origin === good
          ? { body: "", status: 200 }
          : { body: '{"reason":"BadDeviceToken"}', status: 400 }
      );
    }
  );
  const push = {
    kind: "requestForOwner.new",
    pushId: "0123456789abcdef",
  } as const;
  expect(await pusher(TOKEN, push)).toMatchObject({
    attempts: 2,
    host: "production",
    status: 200,
  });
  origins.length = 0;
  expect(await pusher(TOKEN, push)).toMatchObject({
    attempts: 1,
    host: "production",
    status: 200,
  });
  expect(origins).toEqual(["https://api.push.apple.com"]);
  // Another token still starts on the configured host.
  origins.length = 0;
  await pusher("cd".repeat(32), push);
  expect(origins[0]).toBe("https://api.sandbox.push.apple.com");
  // The phone moves to an Xcode build (a sandbox token under the same hex): the remembered host refuses, the other takes it, and is remembered.
  good = "https://api.sandbox.push.apple.com";
  origins.length = 0;
  expect(await pusher(TOKEN, push)).toMatchObject({
    attempts: 2,
    host: "sandbox",
    status: 200,
  });
  expect(origins).toEqual([
    "https://api.push.apple.com",
    "https://api.sandbox.push.apple.com",
  ]);
  origins.length = 0;
  await pusher(TOKEN, push);
  expect(origins).toEqual(["https://api.sandbox.push.apple.com"]);
});

test("transport retries count as attempts", async () => {
  const privateKey = generateKeyPairSync("ec", { namedCurve: "P-256" })
    .privateKey.export({ format: "pem", type: "pkcs8" })
    .toString();
  let calls = 0;
  const pusher = apnsPusher(
    {
      environment: "production",
      keyId: "KEY1234567",
      privateKey,
      teamId: "TEAM123456",
    },
    APP_TOPIC,
    () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error("reset"))
        : Promise.resolve({ body: "", status: 200 });
    },
    () => Promise.resolve()
  );
  expect(
    await pusher(TOKEN, {
      kind: "requestForOwner.new",
      pushId: "0123456789abcdef",
    })
  ).toMatchObject({ attempts: 2, host: "production", status: 200 });
});
