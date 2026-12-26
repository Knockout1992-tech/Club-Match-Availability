export function shouldSendParentPush(
  preferenceEnabled: boolean,
  sourceEligible: boolean,
  activeSubscriptionCount: number,
): boolean {
  return preferenceEnabled && sourceEligible && activeSubscriptionCount > 0;
}

export function getUndeliveredSubscriptionIds(
  subscriptionIds: number[],
  deliveredSubscriptionIds: Iterable<number>,
): number[] {
  const delivered = new Set(Array.from(deliveredSubscriptionIds, Number));
  return subscriptionIds.map(Number).filter((id) => !delivered.has(id));
}

export function addDeliveredSubscriptionId(
  deliveredSubscriptionIds: Iterable<number>,
  subscriptionId: number,
): number[] {
  return [...new Set([...Array.from(deliveredSubscriptionIds, Number), Number(subscriptionId)])];
}

export function shouldRetryParentPush(attemptNumber: number, maximumAttempts = 5): boolean {
  return Number.isInteger(attemptNumber) && attemptNumber > 0 && attemptNumber < maximumAttempts;
}

export function hasSuccessfulParentPushDelivery(deliveredSubscriptionIds: Iterable<number>): boolean {
  return Array.from(deliveredSubscriptionIds, Number).some((id) => Number.isInteger(id) && id > 0);
}
