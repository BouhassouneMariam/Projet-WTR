import { randomUUID } from "node:crypto";

type EventStreamResponse = {
  destroyed: boolean;
  write(chunk: string): boolean;
  end(): unknown;
  on(event: "close", listener: () => void): unknown;
};

type Subscriber = {
  response: EventStreamResponse;
  userId: string;
  isAdmin: boolean;
};

export type AccountAlert = {
  id: string;
  kind: "account_alert";
  type: "reservation_accepted" | "exclusion";
  title: string;
  message: string;
  created_at: string;
};

export type DashboardStats = {
  online_accounts: number;
  sales: Record<string, SaleDashboardStats>;
};

export type SaleDashboardStats = {
  present_accounts: number;
  message_count: number;
  reservation_count: number;
};

type InternalEventMap = {
  "reservation.created": {
    eventId: string;
    saleId: string;
    userId: string;
    stock: number;
  };
  "room.presence": {
    eventId: string;
    saleId: string;
    presentCount: number;
  };
  "chat.sent": {
    eventId: string;
    saleId: string;
  };
  "room.excluded": {
    eventId: string;
    saleId: string;
    userId: string;
  };
};

const subscribers = new Set<Subscriber>();
const saleStats = new Map<string, SaleDashboardStats>();

function getSaleStats(saleId: string) {
  let stats = saleStats.get(saleId);
  if (!stats) {
    stats = { present_accounts: 0, message_count: 0, reservation_count: 0 };
    saleStats.set(saleId, stats);
  }
  return stats;
}

export function getDashboardStats(): DashboardStats {
  return {
    online_accounts: new Set([...subscribers].map(({ userId }) => userId)).size,
    sales: Object.fromEntries([...saleStats].map(([saleId, stats]) => [saleId, { ...stats }])),
  };
}

function publishDashboardStats() {
  const payload = `event: admin.stats\ndata: ${JSON.stringify(getDashboardStats())}\n\n`;
  for (const subscriber of subscribers) {
    if (subscriber.isAdmin) deliver(subscriber, payload);
  }
}

function removeSubscriber(subscriber: Subscriber) {
  const previousCount = getDashboardStats().online_accounts;
  subscribers.delete(subscriber);
  if (previousCount !== getDashboardStats().online_accounts) publishDashboardStats();
}

function deliver(subscriber: Subscriber, payload: string) {
  if (subscriber.response.destroyed) {
    removeSubscriber(subscriber);
    return;
  }
  subscriber.response.write(payload);
}

export function addEventSubscriber(response: EventStreamResponse, userId: string, isAdmin = false) {
  const previousCount = getDashboardStats().online_accounts;
  const subscriber = { response, userId, isAdmin };
  subscribers.add(subscriber);
  response.on("close", () => removeSubscriber(subscriber));
  if (previousCount !== getDashboardStats().online_accounts) {
    publishDashboardStats();
  } else if (isAdmin) {
    deliver(
      subscriber,
      `event: admin.stats\ndata: ${JSON.stringify(getDashboardStats())}\n\n`,
    );
  }
}

export function closeEventSubscribersForUser(userId: string) {
  const toClose = [...subscribers].filter((subscriber) => subscriber.userId === userId);
  const previousCount = getDashboardStats().online_accounts;
  for (const subscriber of toClose) subscribers.delete(subscriber);
  if (previousCount !== getDashboardStats().online_accounts) publishDashboardStats();
  for (const subscriber of toClose) subscriber.response.end();
}

export function publishAnnouncement(event: unknown) {
  const payload = `event: message\ndata: ${JSON.stringify(event)}\n\n`;
  for (const subscriber of subscribers) deliver(subscriber, payload);
}

export function publishAccountAlert(userId: string, alert: AccountAlert) {
  const payload = `event: message\ndata: ${JSON.stringify(alert)}\n\n`;
  for (const subscriber of subscribers) {
    if (subscriber.userId === userId) deliver(subscriber, payload);
  }
}

export function notifyReservationAccepted(userId: string, reservationCode: string) {
  publishAccountAlert(userId, {
    id: randomUUID(),
    kind: "account_alert",
    type: "reservation_accepted",
    title: "Réservation acceptée",
    message: `Votre réservation ${reservationCode} est confirmée.`,
    created_at: new Date().toISOString(),
  });
}

export function notifyAccountExcluded(userId: string, saleCode: string) {
  publishAccountAlert(userId, {
    id: randomUUID(),
    kind: "account_alert",
    type: "exclusion",
    title: "Exclusion de la vente",
    message: `Vous avez été exclu de la vente ${saleCode}.`,
    created_at: new Date().toISOString(),
  });
}

export function publish(type: "reservation.created", payload: InternalEventMap["reservation.created"]): void;
export function publish(type: "room.presence", payload: InternalEventMap["room.presence"]): void;
export function publish(type: "chat.sent", payload: InternalEventMap["chat.sent"]): void;
export function publish(type: "room.excluded", payload: InternalEventMap["room.excluded"]): void;
export function publish(
  type: keyof InternalEventMap,
  payload: InternalEventMap[keyof InternalEventMap],
) {
  if (type === "reservation.created" && "userId" in payload) {
    getSaleStats(payload.saleId).reservation_count += 1;
    notifyReservationAccepted(payload.userId, payload.saleId);
  } else if (type === "room.presence" && "presentCount" in payload) {
    getSaleStats(payload.saleId).present_accounts = payload.presentCount;
  } else if (type === "chat.sent") {
    getSaleStats(payload.saleId).message_count += 1;
  } else if (type === "room.excluded" && "userId" in payload) {
    notifyAccountExcluded(payload.userId, payload.saleId);
  } else {
    throw new Error(`Invalid internal event payload for ${type}`);
  }
  publishDashboardStats();
}
