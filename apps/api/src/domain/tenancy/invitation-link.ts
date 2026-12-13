import type { InvitationDelivery } from "./invitation-service.js";

export function invitationPath(delivery: Pick<InvitationDelivery, "invitationId" | "token">): string {
  const fragment = new URLSearchParams({ token: delivery.token }).toString();
  return `/invitation/${encodeURIComponent(delivery.invitationId)}#${fragment}`;
}
