import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addEventSubscriber,
  closeEventSubscribersForUser,
  getDashboardStats,
  notifyAccountExcluded,
  notifyReservationAccepted,
  publishAnnouncement,
  publish,
} from "./event-stream.js";

class TestResponse {
  destroyed = false;
  readonly chunks: string[] = [];
  private readonly closeListeners = new Set<() => void>();

  write(chunk: string) {
    this.chunks.push(chunk);
    return true;
  }

  end() {
    this.destroyed = true;
    this.emit("close");
  }

  on(event: "close", listener: () => void) {
    if (event === "close") this.closeListeners.add(listener);
    return this;
  }

  emit(event: "close") {
    if (event === "close") {
      for (const listener of this.closeListeners) listener();
    }
  }
}

test("announcements reach every tab while account alerts stay private", () => {
  const firstUserTab = new TestResponse();
  const secondUserTab = new TestResponse();
  const otherUserTab = new TestResponse();
  addEventSubscriber(firstUserTab, "user-1");
  addEventSubscriber(secondUserTab, "user-1");
  addEventSubscriber(otherUserTab, "user-2");

  publishAnnouncement({ id: "announcement-1" });
  assert.equal(firstUserTab.chunks.length, 1);
  assert.equal(secondUserTab.chunks.length, 1);
  assert.equal(otherUserTab.chunks.length, 1);

  notifyReservationAccepted("user-1", "R-100");
  notifyAccountExcluded("user-2", "S-200");

  assert.equal(firstUserTab.chunks.length, 2);
  assert.equal(secondUserTab.chunks.length, 2);
  assert.equal(otherUserTab.chunks.length, 2);
  assert.match(firstUserTab.chunks[1]!, /"type":"reservation_accepted"/);
  assert.match(secondUserTab.chunks[1]!, /"message":"Votre réservation R-100 est confirmée\."/);
  assert.match(otherUserTab.chunks[1]!, /"type":"exclusion"/);
  assert.doesNotMatch(firstUserTab.chunks[1]!, /S-200/);
  assert.doesNotMatch(otherUserTab.chunks[1]!, /R-100/);

  firstUserTab.emit("close");
  secondUserTab.emit("close");
  otherUserTab.emit("close");
});

test("dashboard counts unique SSE accounts and limits updates to administrators", () => {
  const initialCount = getDashboardStats().online_accounts;
  const adminTab = new TestResponse();
  const firstUserTab = new TestResponse();
  const secondUserTab = new TestResponse();
  const otherUserTab = new TestResponse();

  addEventSubscriber(adminTab, "dashboard-admin", true);
  addEventSubscriber(firstUserTab, "dashboard-user-1");
  addEventSubscriber(secondUserTab, "dashboard-user-1");
  const updatesAfterSecondTab = adminTab.chunks.length;
  addEventSubscriber(otherUserTab, "dashboard-user-2");

  assert.equal(getDashboardStats().online_accounts, initialCount + 3);
  assert.equal(adminTab.chunks.length, updatesAfterSecondTab + 1);
  assert.ok(adminTab.chunks.at(-1)!.includes(`"online_accounts":${initialCount + 3}`));
  assert.equal(firstUserTab.chunks.length, 0);
  assert.equal(secondUserTab.chunks.length, 0);
  assert.equal(otherUserTab.chunks.length, 0);

  firstUserTab.emit("close");
  assert.equal(getDashboardStats().online_accounts, initialCount + 3);
  assert.equal(adminTab.chunks.length, updatesAfterSecondTab + 1);

  secondUserTab.emit("close");
  assert.equal(getDashboardStats().online_accounts, initialCount + 2);
  assert.ok(adminTab.chunks.at(-1)!.includes(`"online_accounts":${initialCount + 2}`));

  adminTab.emit("close");
  otherUserTab.emit("close");
  assert.equal(getDashboardStats().online_accounts, initialCount);
});

test("revoked users lose their SSE dashboard subscription", () => {
  const initialCount = getDashboardStats().online_accounts;
  const adminTab = new TestResponse();
  const customerTab = new TestResponse();
  addEventSubscriber(adminTab, "revoked-admin", true);
  addEventSubscriber(customerTab, "revoked-customer");

  closeEventSubscribersForUser("revoked-admin");
  assert.equal(adminTab.destroyed, true);
  assert.equal(getDashboardStats().online_accounts, initialCount + 1);
  const updateCount = adminTab.chunks.length;
  addEventSubscriber(new TestResponse(), "another-customer");
  assert.equal(adminTab.chunks.length, updateCount);

  closeEventSubscribersForUser("revoked-customer");
  closeEventSubscribersForUser("another-customer");
  assert.equal(getDashboardStats().online_accounts, initialCount);
});

test("internal sale events update admin stats and send exclusions privately", () => {
  const saleId = "sale-event-test";
  const adminTab = new TestResponse();
  const customerTab = new TestResponse();
  const otherCustomerTab = new TestResponse();
  addEventSubscriber(adminTab, "sale-admin", true);
  addEventSubscriber(customerTab, "sale-customer");
  addEventSubscriber(otherCustomerTab, "other-customer");

  publish("room.presence", { eventId: "presence-1", saleId, presentCount: 2 });
  publish("chat.sent", { eventId: "chat-1", saleId });
  publish("reservation.created", {
    eventId: "reservation-1",
    saleId,
    userId: "sale-customer",
    stock: 0,
  });
  publish("room.excluded", {
    eventId: "exclusion-1",
    saleId,
    userId: "sale-customer",
  });

  const stats = getDashboardStats();
  assert.deepEqual(stats.sales[saleId], {
    present_accounts: 2,
    message_count: 1,
    reservation_count: 1,
  });
  assert.match(adminTab.chunks.at(-1)!, /event: admin\.stats/);
  assert.ok(adminTab.chunks.at(-1)!.includes('"sale-event-test"'));
  assert.equal(customerTab.chunks.length, 2);
  assert.match(customerTab.chunks[0]!, /"type":"reservation_accepted"/);
  assert.match(customerTab.chunks[1]!, /"type":"exclusion"/);
  assert.equal(otherCustomerTab.chunks.length, 0);

  closeEventSubscribersForUser("sale-admin");
  closeEventSubscribersForUser("sale-customer");
  closeEventSubscribersForUser("other-customer");
});
