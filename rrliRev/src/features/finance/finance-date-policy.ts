import { getDeliveryDateWindow } from "../deliveries/delivery-date-policy.ts";

export const FINANCE_WORKING_DAYS_BACK = 1;

export function getFinanceDateWindow(reference: Date = new Date()) {
  return getDeliveryDateWindow(reference, FINANCE_WORKING_DAYS_BACK);
}
