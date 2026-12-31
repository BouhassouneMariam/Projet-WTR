import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addEventSubscriber,
  notifyAccountExcluded,
  notifyReservationAccepted,
  publishAnnouncement,
} from "./event-stream.js";

class TestResponse {
  destroyed = false;
  readonly chunks: string[] = [];
  private readonly closeListeners = new Set<() => void>();

  write(chunk: string) {
    this.chunks.push(chunk);
    return true;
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
