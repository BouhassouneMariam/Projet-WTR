import { randomUUID } from "node:crypto";

type EventStreamResponse = {
  destroyed: boolean;
  write(chunk: string): boolean;
  on(event: "close", listener: () => void): unknown;
};

type Subscriber = {
  response: EventStreamResponse;
  userId: string;
};

export type AccountAlert = {
  id: string;
  kind: "account_alert";
  type: "reservation_accepted" | "exclusion";
  title: string;
  message: string;
  created_at: string;
};

const subscribers = new Set<Subscriber>();

function deliver(subscriber: Subscriber, payload: string) {
  if (subscriber.response.destroyed) {
    subscribers.delete(subscriber);
    return;
  }
  subscriber.response.write(payload);
}

export function addEventSubscriber(response: EventStreamResponse, userId: string) {
  const subscriber = { response, userId };
  subscribers.add(subscriber);
  response.on("close", () => subscribers.delete(subscriber));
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
